#!/bin/sh
# Frontendni Docker ichidagi Node bilan build qiladi (serverga Node o'rnatish shart emas).
set -e
BASE=/opt/educrm-770
DOMAIN=$(grep '^CRM_DOMAIN=' "$BASE/.env" | cut -d= -f2)
[ -n "$DOMAIN" ] || { echo "XATO: .env da CRM_DOMAIN yo'q"; exit 1; }
docker run --rm -v "$BASE/frontend":/app -w /app \
  -e VITE_API_URL="https://$DOMAIN/api/v1" \
  node:22-alpine sh -c "npm ci --no-audit --no-fund && npm run build"
echo "Frontend tayyor: $BASE/frontend/dist (API: https://$DOMAIN/api/v1)"
