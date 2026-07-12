import path from "node:path";

const TOKEN_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bAKIA[A-Z0-9]{16}\b/g,
  /-----BEGIN [A-Z ]+ PRIVATE KEY-----[\s\S]*?-----END [A-Z ]+ PRIVATE KEY-----/g,
];

const SENSITIVE_NAMES = [
  /^\.env(?:\..+)?$/i,
  /^\.npmrc$/i,
  /^\.yarnrc\.yml$/i,
  /credentials/i,
  /secrets?/i,
  /id_rsa/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /\.jks$/i,
  /\.keystore$/i,
];

export function isSensitivePath(filePath: string): boolean {
  const normalized = filePath.replaceAll("\\", "/");
  return normalized
    .split("/")
    .some((part) => SENSITIVE_NAMES.some((pattern) => pattern.test(part)));
}

export function redactText(input: string, knownSecrets: readonly string[] = []): string {
  let output = input;
  for (const secret of knownSecrets) {
    if (secret.length >= 6) output = output.replaceAll(secret, "[REDACTED]");
  }
  for (const pattern of TOKEN_PATTERNS) output = output.replace(pattern, "[REDACTED]");
  output = output.replace(
    /\b((?:[A-Z][A-Z0-9]*_)*(?:TOKEN|SECRET|PASSWORD|API_KEY|PRIVATE_KEY|ACCESS_KEY))\s*=\s*([^\s]+)/gi,
    "$1=[REDACTED]",
  );
  return output;
}

export function assertWithinRoot(root: string, target: string): string {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(root, target);
  const relative = path.relative(resolvedRoot, resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`Path escapes repository root: ${target}`);
  }
  return resolved;
}
