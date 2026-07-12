#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
uid="$(id -u)"
gid="$(id -g)"

run_fixture() {
  local manager="$1"
  local command="$2"
  docker run --rm --init \
    --user "${uid}:${gid}" \
    --cap-drop=ALL \
    --security-opt=no-new-privileges \
    --pids-limit 256 \
    --cpus 2 \
    --memory 2g \
    --read-only \
    --tmpfs /tmp:rw,noexec,nosuid,size=256m \
    --network bridge \
    --mount "type=bind,source=${root}/examples/package-managers/${manager},target=/workspace" \
    --workdir /workspace \
    aegis-sandbox:node24 /bin/sh -lc "${command}"
}

run_fixture npm "npm ci --ignore-scripts"
run_fixture pnpm "corepack pnpm install --frozen-lockfile --ignore-scripts"
run_fixture pnpm-workspace "corepack pnpm install --frozen-lockfile --ignore-scripts"
run_fixture yarn "corepack yarn install --immutable --mode=skip-build"

docker run --rm --init --network none --cap-drop=ALL --security-opt=no-new-privileges \
  --pids-limit 64 --cpus 1 --memory 256m --read-only \
  --tmpfs /tmp:rw,noexec,nosuid,size=64m aegis-sandbox:node24 \
  /bin/sh /usr/local/bin/aegis-verify-runtime
