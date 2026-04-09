# 🖼️ Ghost Media Manager

> A self-hosted media library for [Ghost CMS](https://ghost.org) — because Ghost doesn't have one built in.

Ghost CMS has no media library. Every time you want to reuse an image, you have to upload it again. **Ghost Media Manager** fixes that: a beautiful, password-protected web app that runs on your own server, giving you a full image library with categories, search, URL copying and drag & drop uploads — all integrated with your Ghost content folder.

![Ghost Media Manager Screenshot](screenshot.png)

---

## ✨ Features

- 📁 Browse all images from your Ghost content folder
- ⬆️ Upload images via drag & drop or file picker
- 🗂️ Organize images into custom categories
- 📋 One-click URL copying for use in Ghost posts
- 🔍 Search images by filename or alt text
- ✏️ Edit alt text and category per image
- 🗑️ Delete images directly
- 👥 Multi-user support with username + password
- 🔒 Password protected with rate limiting
- 🌙 Dark mode UI
- 🛡️ Security hardened (helmet, path traversal protection, SVG sanitization)

---

## 📋 Requirements

- Node.js 18+
- A running Ghost CMS installation (self-hosted)
- nginx (recommended, for SSL termination)

---

## 🚀 Installation

### 1. Clone the repository

```bash
git clone https://github.com/YOUR_USERNAME/ghost-media-manager.git
cd ghost-media-manager
```

### 2. Install dependencies

```bash
npm install
```

### 3. Create your config file

```bash
cp config.example.json config.json
```

Then edit `config.json` with your values:

```bash
nano config.json
```

### 4. Configure your settings

```json
{
  "port": 3100,
  "siteName": "My Media Manager",
  "ghostContentPath": "/var/www/ghost/content/images",
  "allowedExtensions": ["jpg", "jpeg", "png", "gif", "webp", "svg"],
  "maxFileSizeMB": 10,
  "categories": ["General", "Blog", "Logos", "Cover"],
  "users": [
    {
      "username": "YOUR_USERNAME",
      "password": "YOUR_SECURE_PASSWORD"
    }
  ]
}
```

| Field | Description | Example |
|-------|-------------|---------|
| `port` | Port to run the server on | `3100` |
| `siteName` | Title shown in the UI | `"My Media Manager"` |
| `ghostContentPath` | Absolute path to Ghost's images folder | `"/var/www/ghost/content/images"` |
| `allowedExtensions` | Allowed file types for upload | `["jpg", "png", "webp"]` |
| `maxFileSizeMB` | Maximum upload size in MB | `10` |
| `categories` | Your custom category labels | `["Blog", "Logos"]` |
| `users` | Array of username/password pairs | See below |

> ⚠️ **Important:** Use a strong password! The app is exposed to the internet.
> 
> ⚠️ **Never commit `config.json` to Git** — it contains your credentials. It is already in `.gitignore`.

### 5. Set correct file permissions

The app needs write access to the Ghost content folder:

```bash
chown -R YOUR_GHOST_USER:YOUR_GHOST_USER /var/www/ghost/content/images
chmod -R 775 /var/www/ghost/content/images
```

### 6. Start the server

```bash
NODE_ENV=production node server.js
```

---

## 🔧 Running as a Service (systemd)

Create `/etc/systemd/system/ghost-media-manager.service`:

```ini
[Unit]
Description=Ghost Media Manager
After=network.target

[Service]
Type=simple
User=YOUR_GHOST_USER
WorkingDirectory=/opt/ghost-media-manager
ExecStart=/usr/bin/node server.js
Restart=on-failure
RestartSec=5
Environment=NODE_ENV=production
StandardOutput=append:/var/log/ghost-media-manager.log
StandardError=append:/var/log/ghost-media-manager.log

[Install]
WantedBy=multi-user.target
```

Enable and start:

```bash
sudo systemctl daemon-reload
sudo systemctl enable ghost-media-manager
sudo systemctl start ghost-media-manager
sudo systemctl status ghost-media-manager
```

---

## 🌐 nginx Reverse Proxy + SSL

Create `/etc/nginx/sites-available/media.yourdomain.com`:

```nginx
server {
    listen 80;
    server_name media.yourdomain.com;

    location / {
        proxy_pass http://127.0.0.1:3100;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
        client_max_body_size 50M;
    }
}
```

Enable and get SSL:

```bash
sudo ln -s /etc/nginx/sites-available/media.yourdomain.com /etc/nginx/sites-enabled/
sudo nginx -t && sudo nginx -s reload
sudo certbot --nginx -d media.yourdomain.com
```

---

## 👥 Multi-User Setup

You can add multiple users in `config.json`:

```json
{
  "users": [
    {
      "username": "admin",
      "password": "super_secure_password_1"
    },
    {
      "username": "editor",
      "password": "super_secure_password_2"
    }
  ]
}
```

Restart the service after changes:

```bash
sudo systemctl restart ghost-media-manager
```

---

## 🛡️ Security Features

- **Rate limiting** — max 10 login attempts per 15 minutes
- **Path traversal protection** — users cannot access files outside the Ghost content folder
- **SVG sanitization** — malicious scripts are stripped from uploaded SVG files
- **Symlink protection** — symlinks are never followed
- **Secure session cookies** — `httpOnly`, `sameSite: lax`
- **Security headers** — via [helmet.js](https://helmetjs.github.io/)
- **Localhost binding** — server only listens on `127.0.0.1`, nginx handles external access
- **Input validation** — all user inputs are validated and sanitized
- **Timing-safe password comparison** — prevents timing attacks

---

## 🔗 Using Image URLs in Ghost

After uploading an image:

1. Click the image in Ghost Media Manager
2. Click **📋 URL kopieren** (Copy URL)
3. In Ghost Editor, add an **HTML Card**
4. Use the URL in an `<img>` tag:

```html
<img src="https://media.yourdomain.com/content/images/2026/04/my-image.jpg" alt="My image">
```

Or use it as a Feature Image URL in the Ghost post settings.

---

## 📁 Project Structure

```
ghost-media-manager/
├── server.js              # Main server (Express + security)
├── config.example.json    # Configuration template
├── package.json
├── .gitignore
├── nginx.conf.example     # nginx config template
├── README.md
└── public/
    └── index.html         # Frontend (single file, no build step)
```

---

## 🤝 Contributing

Contributions welcome! Please open an issue first to discuss what you'd like to change.

1. Fork the repo
2. Create a feature branch (`git checkout -b feature/my-feature`)
3. Commit your changes
4. Push and open a Pull Request

---

## 📄 License

MIT — free for personal and commercial use.

---

## 🙏 Credits

Built to solve the missing media library in Ghost CMS.
Inspired by the Ghost community discussions on [Ghost Forum](https://forum.ghost.org/t/add-a-media-library/40043).
# ghost-media-manager
