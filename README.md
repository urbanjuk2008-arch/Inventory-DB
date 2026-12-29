# Система учета и контроля оборудования (Inventory & Asset Management)

Веб-приложение с единой базой данных **SQLite (`database.db`)** на сервере, адаптированное для компьютеров, планшетов и мобильных телефонов.

## Быстрый запуск на сервере или локальном ПК

Внешние библиотеки и установка пакетов не требуются — используется стандартная библиотека Python 3 (`http.server` + `sqlite3`).

```bash
python3 server.py
```

По умолчанию сервер запускается на `0.0.0.0:8000` и создает файл базы данных `database.db` в папке проекта:
- Локально: `http://localhost:8000`
- В локальной сети / с телефона (по Wi-Fi): `http://<IP-адрес-сервера>:8000`

На macOS также можно запускать двойным кликом файл `open_app.command`.

### Переменные окружения
- `HOST` — адрес прослушивания (по умолчанию `0.0.0.0`)
- `PORT` — порт веб-сервера (по умолчанию `8000`)
- `DB_PATH` — путь к файлу базы SQLite (по умолчанию `./database.db`)

## Размещение на веб-сервере (Linux VPS / systemd)

1. Скопируйте папку проекта на сервер (например, в `/opt/inventory`).
2. Создайте systemd-сервис `/etc/systemd/system/inventory.service`:

```ini
[Unit]
Description=Inventory Management Web Server
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/inventory
Environment=HOST=127.0.0.1
Environment=PORT=8000
Environment=DB_PATH=/opt/inventory/database.db
ExecStart=/usr/bin/python3 /opt/inventory/server.py
Restart=always

[Install]
WantedBy=multi-user.target
```

3. Включите и запустите сервис:
```bash
sudo systemctl daemon-reload
sudo systemctl enable --now inventory
```
4. При необходимости настройте Nginx / Caddy как обратный прокси на `http://127.0.0.1:8000` с HTTPS (Let's Encrypt).

## Запуск в Docker

```bash
docker build -t inventory-app .
docker run -d --name inventory -p 8000:8000 -v inventory_data:/data inventory-app
```
