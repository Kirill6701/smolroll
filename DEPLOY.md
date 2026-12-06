# Развёртывание Smolroll на https://smolroll67.ru

Варианты развёртывания:
- **Render** (рекомендуется, есть `render.yaml`) — проще, нет нужды настраивать сервер
- **VPS** (любой сервер с Ubuntu/Debian) — полный контроль, платите за сервер

---

## Вариант 1: Render (Blueprint)

Render автоматически поднимет сайт с базой SQLite на постоянном диске.

### Шаги

1. Залейте код в Git-репозиторий (GitHub/GitLab), исключив `.env`, `node_modules/`, `data/*.db`
2. В Render создайте **New → Blueprint** и подключите репозиторий
3. При создании задайте переменные окружения:
   - `BASE_URL` = `https://smolroll67.ru`
   - `SESSION_SECRET` = длинная случайная строка (минимум 32 символа)
   - `ADMIN_PASSWORD` = пароль администратора (смените после первого входа)
   - `YOOKASSA_SHOP_ID` и `YOOKASSA_SECRET_KEY` — если будете подключать онлайн-оплату
   - `YOOKASSA_API_URL` = `https://api.yookassa.ru/v3`
4. После деплоя Render выдаст домен вида `https://smolroll.onrender.com`
5. **Привяжите свой домен** `smolroll67.ru` в настройках Render (Custom Domains)
6. Render автоматически выдаст SSL-сертификат (HTTPS) через Let's Encrypt
7. Войдите в `/admin` под `admin` / ваш `ADMIN_PASSWORD`, смените пароль
8. В кабинете ЮKassa настройте вебхук на `https://smolroll67.ru/api/payments/callback`

---

## Вариант 2: VPS (собственный сервер)

Если у вас уже есть сервер с Ubuntu 22.04+.

### 1. Подготовка сервера

```bash
# Обновление и установка Node.js 22
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs

# Установка PM2 (менеджер процессов)
sudo npm install -g pm2

# Установка Nginx (прокси и SSL)
sudo apt-get install -y nginx
```

### 2. Клонирование кода

```bash
cd /opt
sudo git clone <your-repo-url> smolroll
cd smolroll
npm ci
```

### 3. Создание .env

```bash
sudo nano .env
```

Вставьте:

```
PORT=3000
BASE_URL=https://smolroll67.ru
SESSION_SECRET=ваш-длинный-секретный-ключ
ADMIN_PASSWORD=ваш-пароль-администратора
PAYMENT_PROVIDER=yookassa
PAYMENTS_ENABLED=1
YOOKASSA_API_URL=https://api.yookassa.ru/v3
YOOKASSA_SHOP_ID=ваш-shop-id
YOOKASSA_SECRET_KEY=ваш-секретный-ключ
YOOKASSA_VAT_CODE=1
```

### 4. Запуск через PM2

```bash
pm2 start npm --name smolroll -- start
pm2 save
pm2 startup
```

### 5. Настройка Nginx

```bash
sudo nano /etc/nginx/sites-available/smolroll
```

```nginx
server {
    listen 80;
    server_name smolroll67.ru www.smolroll67.ru;
    return 301 https://$server_name$request_uri;
}

server {
    listen 443 ssl http2;
    server_name smolroll67.ru www.smolroll67.ru;

    ssl_certificate /etc/letsencrypt/live/smolroll67.ru/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/smolroll67.ru/privkey.pem;

    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_cache_bypass $http_upgrade;
    }

    location /api/ {
        proxy_pass http://localhost:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/smolroll /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

### 6. SSL-сертификат (Let's Encrypt)

```bash
sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d smolroll67.ru -d www.smolroll67.ru
```

Сертификат обновится автоматически.

### 7. Проверка

Откройте `https://smolroll67.ru` — должен открыться сайт.  
Админка: `https://smolroll67.ru/admin`  
Кухня: `https://smolroll67.ru/kitchen`

---

## Перед первым запуском продаж

1. **Смените пароль администратора** в админ-панели (`/admin → Настройки → Смена пароля`)
2. **Заполните реквизиты** в `/admin → Настройки` (юридическое лицо, ИНН, адрес, контакты поддержки) — они нужны для юридических страниц
3. **Проверьте страницы**: `/privacy.html`, `/offer.html`, `/returns.html`
4. **Протестируйте заказ** — добавьте блюдо в корзину, оформите заказ
5. **Проверьте админку** — меню, заказы, кухня, промокоды
6. **Настройте резервные копии** базы `data/smolroll.db`

---

## Полезные команды

```bash
# Посмотреть логи сервера
pm2 logs smolroll

# Перезапустить после изменений
pm2 restart smolroll

# Посмотреть статус
pm2 status

# Бэкап базы данных
cp data/smolroll.db backups/smolroll_$(date +%Y%m%d).db
```

---

## Структура важных файлов

| Файл | Назначение |
|------|------------|
| `.env` | Секретные настройки (не коммитится в Git) |
| `.env.example` | Пример файла настроек |
| `render.yaml` | Конфигурация для Render |
| `server.js` | Точка входа Express-сервера |
| `db.js` | SQLite база и схема |
| `data/smolroll.db` | База данных (регулярно бэкапьте) |
| `admin/index.html` | Админ-панель |
| `public/kitchen.html` | Панель кухни |
| `public/index.html` | Главный сайт |
