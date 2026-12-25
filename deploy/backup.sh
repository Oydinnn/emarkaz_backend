#!/bin/sh
# Zaxira: baza — har kuni (14 kun saqlanadi);
# yuklangan fayllar (rasmlar, uy vazifa fayllari) — faqat yakshanba (4 hafta saqlanadi).
# FORCE_UPLOADS=1 /opt/educrm-770/backup.sh — fayllarni istalgan kuni ham zaxiralash.
set -e
BASE=/opt/educrm-770
DIR="$BASE/backups"
STAMP=$(date +%Y-%m-%d_%H%M)
mkdir -p "$DIR"

docker exec crm770_postgres pg_dump -U crm edu_crm | gzip > "$DIR/db_$STAMP.sql.gz"
find "$DIR" -name 'db_*.sql.gz' -mtime +14 -delete
echo "Baza zaxirasi: $DIR/db_$STAMP.sql.gz ($(du -h "$DIR/db_$STAMP.sql.gz" | cut -f1))"

# 7 = yakshanba
if [ "$(TZ=Asia/Tashkent date +%u)" = "7" ] || [ "${FORCE_UPLOADS:-0}" = "1" ]; then
  tar -czf "$DIR/uploads_$STAMP.tar.gz" -C "$BASE" uploads
  find "$DIR" -name 'uploads_*.tar.gz' -mtime +28 -delete
  echo "Fayllar zaxirasi: $DIR/uploads_$STAMP.tar.gz ($(du -h "$DIR/uploads_$STAMP.tar.gz" | cut -f1))"
fi
