#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 ustauretim
#
# Üretim ortam dosyası (/etc/dora/dora.env) ve logrotate kurulumu.
# Kullanım:
#   sudo bash scripts/setup-prod-env.sh --url https://dora.alanadiniz.com

set -euo pipefail

PUBLIC_URL=""
TARGET="/opt/dora-ai-package"
FORCE=0

while [ $# -gt 0 ]; do
  case "$1" in
    --url) PUBLIC_URL="$2"; shift 2 ;;
    --dir) TARGET="$2"; shift 2 ;;
    --force) FORCE=1; shift ;;
    -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
    *) echo "bilinmeyen seçenek: $1"; exit 1 ;;
  esac
done

if [ "$(id -u)" -ne 0 ]; then
  echo "HATA: root olarak çalıştırın (sudo bash $0 --url https://...)" >&2
  exit 1
fi

if [ -z "$PUBLIC_URL" ]; then
  echo "HATA: --url zorunlu (ör. --url https://dora.alanadiniz.com)" >&2
  exit 1
fi

ENV_FILE="/etc/dora/dora.env"
if [ -f "$ENV_FILE" ] && [ "$FORCE" -ne 1 ]; then
  echo "HATA: $ENV_FILE zaten var (üzerine yazmak için --force kullanın; mevcut DORA_MASTER_KEY kaybolursa şifreli secrets.json çözülemez!)" >&2
  exit 1
fi

MASTER_KEY="$(openssl rand -hex 32)"
BACKUP_PASS="$(openssl rand -base64 32 | tr -d '\n')"

mkdir -p /etc/dora
umask 0027
cat >"$ENV_FILE" <<EOF
DORA_PUBLIC_URL=${PUBLIC_URL}
DORA_MASTER_KEY=${MASTER_KEY}
DORA_BACKUP_PASSPHRASE=${BACKUP_PASS}
DORA_AUDIT_STDOUT=1
DORA_AUDIT_MAX_BYTES=10485760
DORA_TRUST_PROXY=0
EOF

if id dora >/dev/null 2>&1; then
  chown root:dora "$ENV_FILE"
else
  chown root:root "$ENV_FILE"
fi
chmod 0640 "$ENV_FILE"

if [ -f "$TARGET/deploy/logrotate-dora.conf" ]; then
  sed "s#/opt/dora-ai-package#${TARGET}#g" "$TARGET/deploy/logrotate-dora.conf" >/etc/logrotate.d/dora-ai-package
  chmod 0644 /etc/logrotate.d/dora-ai-package
  echo "✔ logrotate kuruldu: /etc/logrotate.d/dora-ai-package"
fi

echo "✔ Üretim ortam dosyası oluşturuldu: $ENV_FILE (0640)"
echo "  ÖNEMLİ: DORA_MASTER_KEY ve DORA_BACKUP_PASSPHRASE değerlerini güvenli bir kasada/KMS'te yedekleyin."
echo "  Servisi yeniden başlatın: sudo systemctl restart dora-ai-package"
