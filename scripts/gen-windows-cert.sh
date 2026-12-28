#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${ROOT_DIR}/desktop/certs"
PASSWORD="${1:-cms-test-cert}"
mkdir -p "${OUT_DIR}"

PFX_WIN="$(cygpath -w "${OUT_DIR}/cms-desktop-test.pfx")"
CER_WIN="$(cygpath -w "${OUT_DIR}/cms-desktop-test.cer")"

powershell.exe -NoProfile -Command "
  \$cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject 'CN=CMS Desktop Internal Test' -CertStoreLocation 'Cert:\CurrentUser\My' -NotAfter (Get-Date).AddYears(3);
  \$pwd = ConvertTo-SecureString -String '${PASSWORD}' -Force -AsPlainText;
  Export-PfxCertificate -Cert \$cert -FilePath '${PFX_WIN}' -Password \$pwd | Out-Null;
  Export-Certificate -Cert \$cert -FilePath '${CER_WIN}' | Out-Null;
  Remove-Item -Path \$cert.PSPath;
"

echo "[gen-windows-cert] Generated self-signed test certificate:"
echo "  PFX: ${OUT_DIR}/cms-desktop-test.pfx (password: ${PASSWORD})"
echo "  CER: ${OUT_DIR}/cms-desktop-test.cer"
echo ""
echo "Usage:"
echo "  1) On internal test machines, double-click .cer and install to 'Trusted Root Certification Authorities'."
echo "  2) Local signed build:"
echo "     CMS_SIGN_PFX=\"${OUT_DIR}/cms-desktop-test.pfx\" CMS_SIGN_PASSWORD=\"${PASSWORD}\" ./scripts/build-desktop-local.sh"
