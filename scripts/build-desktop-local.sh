#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "[build-desktop] 1/4 Checking WASM parity & building web..."
node "${ROOT_DIR}/rust/test-wasm-parity.mjs"
(
  cd "${ROOT_DIR}/web"
  npx tsc --noEmit
  npm run build
)

echo "[build-desktop] 2/4 Running desktop shell tests..."
cargo test --manifest-path "${ROOT_DIR}/desktop/src-tauri/Cargo.toml"

echo "[build-desktop] 3/4 Building cms-server (release)..."
cargo build --manifest-path "${ROOT_DIR}/rust/Cargo.toml" --release -p cms-server

echo "[build-desktop] 4/4 Building Tauri NSIS installer..."
cd "${ROOT_DIR}/desktop"
npx tauri build --bundles nsis

INSTALLER="$(ls -S "${ROOT_DIR}/desktop/src-tauri/target/release/bundle/nsis/"*.exe | sed -n '1p')"
echo "[build-desktop] Built installer: ${INSTALLER}"

if [[ -n "${CMS_SIGN_PFX:-}" && -f "${CMS_SIGN_PFX}" ]]; then
  echo "[build-desktop] Signing installer with ${CMS_SIGN_PFX}..."
  PFX_WIN="$(cygpath -w "${CMS_SIGN_PFX}")"
  INST_WIN="$(cygpath -w "${INSTALLER}")"
  SRV_WIN="$(cygpath -w "${ROOT_DIR}/rust/target/release/cms-server.exe")"
  powershell.exe -NoProfile -Command "
    \$cert = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2('${PFX_WIN}', '${CMS_SIGN_PASSWORD:-}');
    Set-AuthenticodeSignature -FilePath '${INST_WIN}' -Certificate \$cert -TimestampServer 'http://timestamp.digicert.com' | Out-Null;
    Set-AuthenticodeSignature -FilePath '${SRV_WIN}' -Certificate \$cert -TimestampServer 'http://timestamp.digicert.com' | Out-Null;
  "
  echo "[build-desktop] Authenticode signature applied."
fi
