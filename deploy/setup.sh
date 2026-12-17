#!/bin/bash
# Birinchi o'rnatish. Ishlatish:  cd /opt/educrm-770 && bash backend/deploy/setup.sh crm.uquvmarkaz770.uz
# Hech narsani o'chirmaydi. Qayta ishga tushirsa ham bo'ladi (.env bor bo'lsa, tegmaydi).
set -e
DOMAIN="$1"
BASE=/opt/educrm-770
KIT="$BASE/backend/deploy"
[ -n "$DOMAIN" ] || { echo "Ishlatish: bash backend/deploy/setup.sh <domen>"; exit 1; }
[ "$(pwd)" = "$BASE" ] || { echo "XATO: avval  cd $BASE"; exit 1; }
[ -d "$BASE/backend/.git" ] && [ -d "$BASE/frontend/.git" ] || { echo "XATO: backend va frontend reposi $BASE ichida bo'lishi kerak"; exit 1; }

echo "== 1. Fayllar"
cp "$KIT/docker-compose.yml" "$KIT/backup.sh" "$KIT/update.sh" "$KIT/build-frontend.sh" "$BASE/"
chmod +x "$BASE"/*.sh
mkdir -p "$BASE/uploads" "$BASE/backups"

echo "== 2. .env (maxfiy sozlamalar)"
if [ -f "$BASE/.env" ]; then
  echo ".env bor — tegilmadi"
else
  read -rp "Asosiy admin (SUPERADMIN) telefoni, masalan +998901234567: " ADMIN_PHONE
  while true; do
    read -rsp "Asosiy admin paroli (kamida 8 belgi; faqat harf, raqam va ! @ % _ . -): " ADMIN_PASS; echo
    if [[ ${#ADMIN_PASS} -ge 8 && "$ADMIN_PASS" =~ ^[A-Za-z0-9!@%_.-]+$ ]]; then break; fi
    echo "Parol mos emas, qaytadan kiriting."
  done
  read -rsp "Telegram bot tokeni (BotFather'dan; bo'lmasa Enter): " TG_TOKEN; echo
  umask 077
  cat > "$BASE/.env" <<ENV
CRM_DOMAIN=$DOMAIN
DB_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$(openssl rand -hex 48)
SEED_ADMIN_USERNAME=superadmin
SEED_ADMIN_PHONE=$ADMIN_PHONE
SEED_ADMIN_PASSWORD=$ADMIN_PASS
TELEGRAM_BOT_TOKEN=$TG_TOKEN
LOGIN_URL=https://$DOMAIN/login
ENV
  chmod 600 "$BASE/.env"
  echo ".env yaratildi (faqat root o'qiy oladi)"
fi

echo "== 3. Frontend build"
sh "$BASE/build-frontend.sh"

echo "== 4. Backend, baza, redis"
docker compose up -d --build
echo "Backend ishga tushishini kutyapman..."
for i in $(seq 1 40); do
  if curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3010/swagger | grep -q 200; then echo "Backend ishlayapti"; break; fi
  sleep 3
done
docker logs --tail 5 crm770_backend

echo "== 5. Nginx"
sed "s/__DOMAIN__/$DOMAIN/g" "$KIT/nginx-crm770.conf" > /etc/nginx/sites-available/crm770
ln -sf /etc/nginx/sites-available/crm770 /etc/nginx/sites-enabled/crm770
nginx -t && systemctl reload nginx

echo "== 6. Kunlik zaxira (Toshkent 03:00)"
( crontab -l 2>/dev/null | grep -v 'educrm-770/backup.sh'; echo "0 22 * * * /opt/educrm-770/backup.sh >> /opt/educrm-770/backups/backup.log 2>&1" ) | crontab -

echo
echo "TAYYOR. Keyingi qadam (DNS $DOMAIN -> shu server IP ga ulangan bo'lsa):"
echo "  certbot --nginx -d $DOMAIN"
