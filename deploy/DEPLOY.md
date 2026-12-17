# EduCRM'ni serverga o'rnatish (markaz uchun)

Server: Hetzner, Ubuntu, IP `167.233.105.191`. Papka: `/opt/educrm-770`.
Eski (rezyume) EduCRM (`/root/edu-crm-backend`, port 3000) va boshqa loyihalarga **tegilmaydi**.

| | Qiymat |
|---|---|
| Konteynerlar | `crm770_backend`, `crm770_postgres`, `crm770_redis` |
| Backend porti | `127.0.0.1:3010` (faqat server ichida) |
| Sayt | Nginx: `/etc/nginx/sites-available/crm770` |
| Maxfiy sozlamalar | `/opt/educrm-770/.env` (faqat root o'qiydi, gitga tushmaydi) |
| Zaxira | `/opt/educrm-770/backups`, har kuni 03:00 (Toshkent), 14 kun saqlanadi |

## 0. Oldindan
- DNS: domen panelida `A` yozuv: subdomen -> `167.233.105.191`.
  Tekshirish (Mac): `dig +short <domen>` -> IP chiqishi kerak.
- Telegram: BotFather'dagi token tayyor tursin (o'rnatishda so'raladi, ekranda ko'rinmaydi).

## 1. Kodni olish (serverda)
```
mkdir -p /opt/educrm-770 && cd /opt/educrm-770
git clone https://github.com/Oydinnn/emarkaz_backend.git backend
git clone https://github.com/Oydinnn/emarkaz-frontend.git frontend
```
Repo yopiq (private) bo'lsa, git login so'raydi: parol o'rniga GitHub token kerak bo'ladi.

## 2. O'rnatish
```
cd /opt/educrm-770
bash backend/deploy/setup.sh <domen>
```
Skript so'raydi: asosiy admin telefoni, paroli, Telegram token.
Keyin o'zi: frontend build, Docker (baza+redis+backend), Nginx, kunlik zaxira.

## 3. HTTPS
DNS ishlayotgan bo'lsa:
```
certbot --nginx -d <domen>
```
"Redirect" so'rasa — ha (http -> https).

## 4. Birinchi kirish
`https://<domen>` -> login: `superadmin` va 2-qadamdagi parol.
Boshqarish -> Filiallar: filial yaratish va unga admin qo'shish.

## Yangilash (keyinchalik har safar)
```
/opt/educrm-770/update.sh
```
Zaxira oladi -> git pull -> frontend build -> backend qayta quriladi (`prisma migrate deploy` o'zi ishlaydi, `reset` emas).

## Foydali buyruqlar
```
docker logs --tail 50 crm770_backend      # backend logi (eslatmalar: ReminderScheduler)
/opt/educrm-770/backup.sh                 # qo'lda zaxira
ls -lh /opt/educrm-770/backups            # zaxiralar
docker compose -f /opt/educrm-770/docker-compose.yml ps
```

## Muhim
- Telegram bot faqat **bitta** joyda tinglashi mumkin. Server ishga tushgach, kompyuterdagi
  backend `.env` iga qo'shing:  `TELEGRAM_POLLING=false` va `TELEGRAM_REMINDERS=false`
  (aks holda bot xato beradi va test bazadan haqiqiy ota-onalarga xabar ketishi mumkin).
- Hech qachon: `prisma migrate reset`, `migrate dev`, `docker compose down -v` (bazani o'chiradi).
- Zaxiradan tiklash faqat kerak bo'lganda, avval maslahatlashib.
