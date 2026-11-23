#!/usr/bin/env bash
# Spike installer: private Node 24 runtime + npm deps under ~/.escritorio-ia (idempotent).
# Touches nothing outside ~/.escritorio-ia.
set -euo pipefail

BASE="$HOME/.escritorio-ia"
RUNTIME="$BASE/runtime"
SPIKE="$BASE/spike"
TMP="$BASE/tmp"
DIST="https://nodejs.org/dist/latest-v24.x"

mkdir -p "$RUNTIME" "$TMP"

line="$(curl -fsSL "$DIST/SHASUMS256.txt" | grep -E ' node-v24\.[0-9]+\.[0-9]+-linux-x64\.tar\.xz$')"
file="${line##* }"
version="${file#node-}"
version="${version%-linux-x64.tar.xz}"

current=""
if [ -x "$RUNTIME/node/bin/node" ]; then
  current="$("$RUNTIME/node/bin/node" -v)"
fi

if [ "$current" != "$version" ]; then
  echo "installing node $version (current: ${current:-none})"
  curl -fsSL -o "$TMP/$file" "$DIST/$file"
  (cd "$TMP" && printf '%s\n' "$line" | sha256sum -c -)
  rm -rf "$TMP/extract"
  mkdir -p "$TMP/extract"
  tar -xJf "$TMP/$file" -C "$TMP/extract"
  rm -rf "$RUNTIME/node.old"
  if [ -d "$RUNTIME/node" ]; then mv "$RUNTIME/node" "$RUNTIME/node.old"; fi
  mv "$TMP/extract/node-$version-linux-x64" "$RUNTIME/node"
  rm -rf "$RUNTIME/node.old" "$TMP/extract" "$TMP/$file"
else
  echo "node $version already installed"
fi

export PATH="$RUNTIME/node/bin:$PATH"
cd "$SPIKE"
npm install --omit=dev --no-audit --no-fund --loglevel=error

echo "node: $(node -v)"
echo "sdk: $(node -p "require('./node_modules/@anthropic-ai/claude-agent-sdk/package.json').version")"
bin="$(find node_modules/@anthropic-ai -maxdepth 3 -type f -name 'claude*' -perm -u+x | head -1)"
echo "claude binary: ${bin:-not found}"
if [ -n "$bin" ]; then
  echo "claude version: $("$bin" --version 2>&1 | head -1)"
fi
