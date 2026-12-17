#!/bin/sh
# Yangilash: zaxira -> kodni olish -> frontend build -> backend qayta qurish (migrate deploy o'zi ishlaydi).
set -e
BASE=/opt/educrm-770
cd "$BASE"
echo "1/4 Zaxira..."; sh "$BASE/backup.sh"
echo "2/4 Kod..."; git -C backend pull --ff-only; git -C frontend pull --ff-only
echo "3/4 Frontend..."; sh "$BASE/build-frontend.sh"
echo "4/4 Backend..."; docker compose up -d --build backend
sleep 15
docker logs --tail 5 crm770_backend
echo "Tayyor."
