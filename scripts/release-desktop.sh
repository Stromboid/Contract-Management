#!/usr/bin/env bash
set -euo pipefail

VERSION="${1:-}"
if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Usage: $0 <X.Y.Z> (e.g. 1.5.0)"
  exit 1
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [[ -n "$(git status --short)" ]]; then
  echo "[release] Error: git working tree is not clean. Commit or stash changes first."
  exit 1
fi

echo "[release] 1/5 Running pre-release quality gate..."
node rust/test-wasm-parity.mjs
(
  cd web
  npx tsc --noEmit
  npm run build
)
cargo test --manifest-path rust/Cargo.toml --workspace
cargo test --manifest-path desktop/src-tauri/Cargo.toml

echo "[release] 2/5 Syncing version -> ${VERSION}..."
node -e "
const fs = require('fs');
const ver = '${VERSION}';
for (const p of ['desktop/src-tauri/tauri.conf.json', 'desktop/package.json', 'web/package.json']) {
  const j = JSON.parse(fs.readFileSync(p, 'utf8'));
  j.version = ver;
  fs.writeFileSync(p, JSON.stringify(j, null, 2) + '\n');
}
for (const p of ['desktop/src-tauri/Cargo.toml']) {
  let s = fs.readFileSync(p, 'utf8');
  s = s.replace(/^version = \"[^\"]+\"/m, 'version = \"' + ver + '\"');
  fs.writeFileSync(p, s);
}
"

echo "[release] 3/5 Updating CHANGELOG.md..."
PREV_TAG="$(git describe --tags --abbrev=0 --match 'v*' 2>/dev/null || true)"
RANGE="${PREV_TAG:+${PREV_TAG}..HEAD}"
NOTES="$(git log ${RANGE:-HEAD -n 20} --pretty=format:'- %s (%h)' --no-merges)"
DATE="$(date +%Y-%m-%d)"
TMP_CL="$(mktemp)"
{
  echo "## v${VERSION} (${DATE})"
  echo ""
  echo "${NOTES}"
  echo ""
  if [[ -f CHANGELOG.md ]]; then
    cat CHANGELOG.md
  fi
} > "${TMP_CL}"
mv "${TMP_CL}" CHANGELOG.md

echo "[release] 4/5 Committing release & tagging v${VERSION}..."
git add desktop/src-tauri/tauri.conf.json desktop/src-tauri/Cargo.toml desktop/package.json web/package.json CHANGELOG.md
git commit -m "chore(release): v${VERSION}"
git tag -a "v${VERSION}" -m "Release v${VERSION}"

echo "[release] 5/5 Pushing branch and tag v${VERSION} to origin..."
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
git push origin "${BRANCH}"
git push origin "v${VERSION}"
echo "[release] Done! GitHub Actions desktop-installer.yml will build & publish v${VERSION}."
