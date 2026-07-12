import { createHash } from "node:crypto";
import { lstat, readFile, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import { execa } from "execa";
import { minimatch } from "minimatch";
import ts from "typescript";
import { assertWithinRoot, isSensitivePath, redactText } from "./redaction.js";
import type { AegisConfig, CheckResult, ContextFile } from "./types.js";

const SOURCE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"];
const IGNORE_DIRECTORIES = new Set(["node_modules", ".git", "dist", "coverage", ".aegis"]);

interface Graph {
  forward: Map<string, Set<string>>;
  reverse: Map<string, Set<string>>;
  files: Set<string>;
  contents: Map<string, string>;
}

function truncateUtf8(value: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  const encoded = Buffer.from(value, "utf8");
  if (encoded.byteLength <= maxBytes) return value;
  let decoded = encoded.subarray(0, maxBytes).toString("utf8");
  while (Buffer.byteLength(decoded) > maxBytes) decoded = decoded.slice(0, -1);
  return decoded;
}

function compilerOptions(repoPath: string): ts.CompilerOptions {
  const configPath = ts.findConfigFile(
    repoPath,
    (fileName) => ts.sys.fileExists(fileName),
    "tsconfig.json",
  );
  if (!configPath) {
    return {
      allowJs: true,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
    };
  }
  const read = ts.readConfigFile(configPath, (fileName) => ts.sys.readFile(fileName));
  if (read.error) return {};
  return ts.parseJsonConfigFileContent(read.config, ts.sys, path.dirname(configPath)).options;
}

function normalizeRelative(root: string, filePath: string): string {
  const absolute = path.isAbsolute(filePath) ? filePath : path.resolve(root, filePath);
  return path.relative(root, absolute).replaceAll("\\", "/");
}

async function listSourceFiles(
  root: string,
  current = root,
  output: string[] = [],
  sensitiveGlobs: string[] = [],
): Promise<string[]> {
  if (output.length >= 5_000) return output;
  let entries;
  try {
    entries = await readdir(current, { withFileTypes: true });
  } catch {
    return output;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const absolute = path.join(current, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORE_DIRECTORIES.has(entry.name))
        await listSourceFiles(root, absolute, output, sensitiveGlobs);
    } else if (SOURCE_EXTENSIONS.includes(path.extname(entry.name))) {
      const relative = normalizeRelative(root, absolute);
      if (!isSensitiveForContext(relative, sensitiveGlobs)) output.push(relative);
    }
  }
  return output;
}

function resolveRelativeImport(
  from: string,
  specifier: string,
  files: Set<string>,
): string | undefined {
  if (!specifier.startsWith(".")) return undefined;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier));
  const sourceBase = /\.(?:mjs|cjs|js|jsx)$/.test(base)
    ? base.replace(/\.(?:mjs|cjs|js|jsx)$/, "")
    : base;
  const candidates = [
    base,
    ...SOURCE_EXTENSIONS.map((extension) => `${base}${extension}`),
    ...SOURCE_EXTENSIONS.map((extension) => `${base}/index${extension}`),
    ...SOURCE_EXTENSIONS.map((extension) => `${sourceBase}${extension}`),
    ...SOURCE_EXTENSIONS.map((extension) => `${sourceBase}/index${extension}`),
  ];
  return candidates.find((candidate) => files.has(candidate));
}

export async function buildImportGraph(
  repoPath: string,
  sensitiveGlobs: string[] = [],
): Promise<Graph> {
  const fileList = await listSourceFiles(repoPath, repoPath, [], sensitiveGlobs);
  const files = new Set(fileList);
  const options = compilerOptions(repoPath);
  const forward = new Map<string, Set<string>>();
  const reverse = new Map<string, Set<string>>();
  const contents = new Map<string, string>();

  for (const file of fileList) {
    const content = await readFile(path.join(repoPath, file), "utf8").catch(() => "");
    contents.set(file, content);
    const info = ts.preProcessFile(content, true, true);
    const imports = new Set<string>();
    for (const imported of info.importedFiles) {
      const resolvedByTypeScript = ts.resolveModuleName(
        imported.fileName,
        path.join(repoPath, file),
        options,
        ts.sys,
      ).resolvedModule?.resolvedFileName;
      const resolvedRelative = resolvedByTypeScript
        ? normalizeRelative(repoPath, resolvedByTypeScript).replace(/\.d\.[cm]?ts$/, ".ts")
        : undefined;
      const resolved =
        (resolvedRelative && files.has(resolvedRelative) ? resolvedRelative : undefined) ??
        resolveRelativeImport(file, imported.fileName, files);
      if (!resolved) continue;
      imports.add(resolved);
      const consumers = reverse.get(resolved) ?? new Set<string>();
      consumers.add(file);
      reverse.set(resolved, consumers);
    }
    forward.set(file, imports);
  }
  return { forward, reverse, files, contents };
}

function importedSymbols(content: string): Set<string> {
  const symbols = new Set<string>();
  const source = ts.createSourceFile("context.ts", content, ts.ScriptTarget.Latest, true);
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !statement.importClause) continue;
    const { name, namedBindings } = statement.importClause;
    if (name) symbols.add(name.text);
    if (namedBindings && ts.isNamedImports(namedBindings)) {
      for (const element of namedBindings.elements) {
        symbols.add((element.propertyName ?? element.name).text);
      }
    }
  }
  return symbols;
}

function definitionLines(content: string, symbols: Set<string>): number[] {
  if (symbols.size === 0) return [];
  const source = ts.createSourceFile("context.ts", content, ts.ScriptTarget.Latest, true);
  const lines = new Set<number>();
  const visit = (node: ts.Node): void => {
    let name: ts.Identifier | undefined;
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isClassDeclaration(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node) ||
      ts.isEnumDeclaration(node) ||
      ts.isVariableDeclaration(node)
    ) {
      if (node.name && ts.isIdentifier(node.name)) name = node.name;
    }
    if (name && symbols.has(name.text)) {
      lines.add(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...lines].sort((a, b) => a - b);
}

export async function gitChangedFiles(repoPath: string): Promise<Set<string>> {
  try {
    const result = await execa("git", ["diff", "--name-only", "HEAD~1", "HEAD", "--"], {
      cwd: repoPath,
      reject: false,
    });
    return new Set(
      result.stdout
        .split(/\r?\n/)
        .map((value) => value.trim().replaceAll("\\", "/"))
        .filter(Boolean),
    );
  } catch {
    return new Set();
  }
}

function traverse(
  starts: Iterable<string>,
  edges: Map<string, Set<string>>,
  depth: number,
): Map<string, number> {
  const distances = new Map<string, number>();
  let frontier = new Set(starts);
  for (let currentDepth = 0; currentDepth <= depth; currentDepth += 1) {
    const next = new Set<string>();
    for (const file of frontier) {
      const previous = distances.get(file);
      if (previous === undefined || currentDepth < previous) distances.set(file, currentDepth);
      for (const neighbor of edges.get(file) ?? []) {
        if (!distances.has(neighbor)) next.add(neighbor);
      }
    }
    frontier = next;
  }
  return distances;
}

function excerpt(
  content: string,
  lines: number[],
  radius: number,
): { content: string; truncated: boolean } {
  if (lines.length === 0) return { content, truncated: false };
  const split = content.split(/\r?\n/);
  const selected = new Set<number>();
  for (const line of lines) {
    const center = Math.max(0, line - 1);
    for (
      let index = Math.max(0, center - radius);
      index <= Math.min(split.length - 1, center + radius);
      index += 1
    ) {
      selected.add(index);
    }
  }
  const ordered = [...selected].sort((a, b) => a - b);
  const rendered: string[] = [];
  let previous = -2;
  for (const index of ordered) {
    if (index > previous + 1) rendered.push("…");
    rendered.push(`${String(index + 1).padStart(5, " ")} | ${split[index] ?? ""}`);
    previous = index;
  }
  return { content: rendered.join("\n"), truncated: true };
}

function isSensitiveForContext(relative: string, sensitiveGlobs: string[]): boolean {
  return (
    isSensitivePath(relative) ||
    sensitiveGlobs.some((pattern) => minimatch(relative, pattern, { dot: true, nocase: false }))
  );
}

async function safeRead(
  repoPath: string,
  relative: string,
  sensitiveGlobs: string[] = [],
): Promise<string | undefined> {
  if (isSensitiveForContext(relative, sensitiveGlobs)) return undefined;
  try {
    const absolute = assertWithinRoot(repoPath, relative);
    const stats = await lstat(absolute);
    if (!stats.isFile() || stats.isSymbolicLink() || stats.size > 1_000_000) return undefined;
    const rootReal = await realpath(repoPath);
    const fileReal = await realpath(absolute);
    const relation = path.relative(rootReal, fileReal);
    if (relation.startsWith("..") || path.isAbsolute(relation)) return undefined;
    return redactText(await readFile(fileReal, "utf8"));
  } catch {
    return undefined;
  }
}

export async function selectContext(
  repoPath: string,
  checks: CheckResult[],
  config: AegisConfig["context"],
  changedFileSeeds: Iterable<string> = [],
): Promise<ContextFile[]> {
  const graph = await buildImportGraph(repoPath, config.sensitiveGlobs);
  const locations = checks.flatMap((check) => check.locations);
  const seedPaths = new Set(
    locations
      .map((location) => normalizeRelative(repoPath, location.path))
      .filter((file) => graph.files.has(file)),
  );
  const modified = await gitChangedFiles(repoPath);
  for (const file of changedFileSeeds) modified.add(file.replaceAll("\\", "/"));
  for (const file of modified) if (graph.files.has(file)) seedPaths.add(file);

  const forward = traverse(seedPaths, graph.forward, config.forwardDepth);
  const reverse = traverse(seedPaths, graph.reverse, config.reverseDepth);
  const referencedSymbols = new Set(
    locations.flatMap((location) => (location.symbol ? [location.symbol] : [])),
  );
  for (const file of forward.keys()) {
    for (const symbol of importedSymbols(graph.contents.get(file) ?? "")) {
      if (referencedSymbols.size >= 200) break;
      referencedSymbols.add(symbol);
    }
  }
  const symbolLines = new Map<string, number[]>();
  for (const [file, content] of graph.contents) {
    const lines = definitionLines(content, referencedSymbols);
    if (lines.length > 0) symbolLines.set(file, lines);
  }
  const ranks = new Map<string, { rank: number; reason: string }>();
  for (const file of graph.files) {
    let rank = 0;
    const reasons: string[] = [];
    if (seedPaths.has(file)) {
      rank += 1_000;
      reasons.push("direct diagnostic, stack frame, or changed file");
    }
    const forwardDistance = forward.get(file);
    if (forwardDistance !== undefined) {
      rank += 400 - forwardDistance * 100;
      reasons.push(`forward import distance ${forwardDistance}`);
    }
    const reverseDistance = reverse.get(file);
    if (reverseDistance !== undefined) {
      rank += 250 - reverseDistance * 75;
      reasons.push(`reverse import distance ${reverseDistance}`);
    }
    if (modified.has(file)) {
      rank += 300;
      reasons.push("changed in failing commit");
    }
    if (symbolLines.has(file)) {
      rank += 600;
      reasons.push("defines a referenced imported symbol");
    }
    for (const location of locations) {
      if (
        location.symbol &&
        path.basename(file).toLowerCase().includes(location.symbol.toLowerCase())
      ) {
        rank += 50;
        reasons.push("name similarity to failing symbol");
      }
      const failingStem = path.basename(location.path).split(".")[0]?.toLowerCase();
      if (
        failingStem &&
        failingStem.length >= 3 &&
        path.basename(file).toLowerCase().includes(failingStem)
      ) {
        rank += 35;
        reasons.push("name similarity to failing file");
      }
    }
    if (rank > 0) ranks.set(file, { rank, reason: reasons.join("; ") });
  }

  const selected: ContextFile[] = [];
  let totalBytes = 0;
  const ordered = [...ranks.entries()].sort((a, b) => b[1].rank - a[1].rank);
  for (const [file, metadata] of ordered) {
    if (selected.length >= config.maxFiles || totalBytes >= config.maxBytes) break;
    const content = await safeRead(repoPath, file, config.sensitiveGlobs);
    if (content === undefined) continue;
    const relevantLines = locations
      .filter((location) => normalizeRelative(repoPath, location.path) === file)
      .flatMap((location) => (location.line === undefined ? [] : [location.line]));
    relevantLines.push(...(symbolLines.get(file) ?? []));
    const rendered =
      Buffer.byteLength(content) <= config.fullFileMaxBytes
        ? { content, truncated: false }
        : excerpt(content, relevantLines, config.excerptLines);
    const remaining = config.maxBytes - totalBytes;
    const finalContent =
      Buffer.byteLength(rendered.content) <= remaining
        ? rendered.content
        : truncateUtf8(rendered.content, remaining);
    if (!finalContent) break;
    totalBytes += Buffer.byteLength(finalContent);
    selected.push({
      path: file,
      content: finalContent,
      reason: metadata.reason,
      rank: metadata.rank,
      contentHash: createHash("sha256").update(content).digest("hex"),
      truncated: rendered.truncated || finalContent.length !== rendered.content.length,
    });
  }
  return selected;
}

export async function expandContext(
  repoPath: string,
  existing: ContextFile[],
  paths: string[],
  symbols: string[],
  maxFiles: number,
  maxBytes: number,
  sensitiveGlobs: string[] = [],
): Promise<ContextFile[]> {
  const result = [...existing];
  const known = new Set(existing.map((file) => file.path));
  let bytes = existing.reduce((total, file) => total + Buffer.byteLength(file.content), 0);
  const requestedPaths = new Set(paths);
  if (symbols.length > 0) {
    const candidates = await listSourceFiles(repoPath, repoPath, [], sensitiveGlobs);
    for (const candidate of candidates) {
      const content = await safeRead(repoPath, candidate, sensitiveGlobs);
      if (content === undefined) continue;
      if (
        symbols.some((symbol) => {
          const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          return new RegExp(
            `\\b(?:function|class|interface|type|const|let|var)\\s+${escaped}\\b`,
          ).test(content);
        })
      ) {
        requestedPaths.add(candidate);
      }
      if (requestedPaths.size >= maxFiles) break;
    }
  }
  for (const requested of requestedPaths) {
    const normalized = normalizeRelative(repoPath, requested);
    if (known.has(normalized) || result.length >= maxFiles || bytes >= maxBytes) continue;
    const content = await safeRead(repoPath, normalized, sensitiveGlobs);
    if (content === undefined) continue;
    const remaining = maxBytes - bytes;
    const limited = truncateUtf8(content, remaining);
    bytes += Buffer.byteLength(limited);
    known.add(normalized);
    result.push({
      path: normalized,
      content: limited,
      reason: "provider-requested context expansion",
      rank: 1,
      contentHash: createHash("sha256").update(content).digest("hex"),
      truncated: limited.length !== content.length,
    });
  }
  return result;
}
