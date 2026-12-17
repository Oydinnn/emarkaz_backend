#!/bin/sh
# Har kuni baza va yuklangan fayllar zaxirasi. 14 kundan eskilari o'chiriladi.
set -e
BASE=/opt/educrm-770
DIR="$BASE/backups"
STAMP=$(date +%Y-%m-%d_%H%M)
mkdir -p "$DIR"
docker exec crm770_postgres pg_dump -U crm edu_crm | gzip > "$DIR/db_$STAMP.sql.gz"
tar -czf "$DIR/uploads_$STAMP.tar.gz" -C "$BASE" uploads
find "$DIR" -name 'db_*.sql.gz' -mtime +14 -delete
find "$DIR" -name 'uploads_*.tar.gz' -mtime +14 -delete
echo "Zaxira tayyor: $DIR/db_$STAMP.sql.gz ($(du -h "$DIR/db_$STAMP.sql.gz" | cut -f1))"
