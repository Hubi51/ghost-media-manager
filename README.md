# 🖼️ Ghost Media Manager

> A beautiful, self-hosted media library for [Ghost CMS](https://ghost.org) — because Ghost doesn't have one built in.

Ghost CMS has no media library. Every time you want to reuse an image, you have to upload it again. **Ghost Media Manager** fixes that: a password-protected web app that runs on your own server, giving you a full image library with categories, search, URL copying, drag & drop uploads — fully integrated with your Ghost content folder.

![Ghost Media Manager](screenshot.png)

---

## ✨ Features

- 📁 Browse all images from your Ghost content folder
- ⬆️ Upload via drag & drop or file picker
- 🗂️ Custom categories for organization
- 📋 One-click URL copying for Ghost posts
- 🔍 Search by filename or alt text
- ✏️ Edit alt text and category per image
- 🗑️ Delete images directly
- 👥 Multi-user support (username + password)
- 🌐 CORS enabled — images work directly on your Ghost blog
- 🔒 Security hardened (rate limiting, path traversal protection, SVG sanitization, helmet.js)
- 🌙 Dark mode UI

---

## 📋 Requirements

- Node.js 18+
- Ghost CMS (self-hosted)
- nginx (recommended for SSL)

---

## 🚀 Quick Install

```bash
# 1. Clone
git clone https://github.com/YOUR_USERNAME/ghost-media-manager.git
cd ghost-media-manager

# 2. Install dependencies
npm install

# 3. Configure
cp config.example.json config.json
nano config.json

# 4. Start
node server.js
```

---

## ⚙️ Configuration

Edit `config.json`:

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

| Field | Description |
|-------|-------------|
| `port` | Port to run on (default: 3100) |
| `siteName` | Title in the UI |
| `ghostContentPath` | Absolute path to Ghost images folder |
| `allowedExtensions` | Allowed upload types |
| `maxFileSizeMB` | Max upload size in MB |
| `categories` | Your custom category labels |
| `users` | Array of username/password pairs |

> ⚠️ **Never commit `config.json`** — it's in `.gitignore` for a reason!

---

## 🔧 Run as a systemd Service

```bash
# Create dedicated user
sudo useradd --system --no-create-home --shell /usr/sbin/nologin media-manager

# Set permissions
sudo chown -R media-manager:media-manager /opt/ghost-media-manager

# Install service
sudo cp ghost-media-manager.service.example /etc/systemd/system/ghost-media-manager.service
sudo nano /etc/systemd/system/ghost-media-manager.service
# → Set User=media-manager and WorkingDirectory

sudo systemctl daemon-reload
sudo systemctl enable ghost-media-manager
sudo systemctl start ghost-media-manager
```

---

## 🌐 nginx + SSL Setup

```bash
# Copy config
sudo cp nginx.conf.example /etc/nginx/sites-available/media.yourdomain.com
sudo nano /etc/nginx/sites-available/media.yourdomain.com
# → Replace media.yourdomain.com with your domain

# Enable
sudo ln -s /etc/nginx/sites-available/media.yourdomain.com /etc/nginx/sites-enabled/
sudo nginx -t && sudo nginx -s reload

# SSL
sudo certbot --nginx -d media.yourdomain.com
```

---

## 🖼️ Using Images in Ghost

After uploading an image:

1. Click the image → **📋 Copy URL**
2. In Ghost Editor → **HTML Card**
3. Use with `crossorigin="anonymous"` for cross-domain loading:

```html
<img crossorigin="anonymous" 
     src="https://media.yourdomain.com/content/images/2026/04/image.png" 
     alt="My image">
```

> The `crossorigin="anonymous"` attribute is required when embedding images from the Media Manager domain into your Ghost blog domain.

---

## 🛡️ Security Features

- **Rate limiting** — max 10 login attempts / 15 min
- **Path traversal protection** — files outside Ghost content folder are inaccessible
- **SVG sanitization** — malicious scripts stripped on upload
- **Symlink protection** — symlinks never followed
- **Secure sessions** — `httpOnly`, `sameSite: lax`
- **Security headers** — via [helmet.js](https://helmetjs.github.io/)
- **Localhost binding** — only accessible via nginx, not directly
- **Timing-safe passwords** — prevents timing attacks
- **MIME type validation** — checks both extension and MIME type

---

## 📁 Project Structure

```
ghost-media-manager/
├── server.js                          # Express server (all backend logic)
├── config.example.json                # Configuration template
├── package.json
├── .gitignore
├── nginx.conf.example                 # nginx reverse proxy template
├── ghost-media-manager.service.example # systemd service template
├── README.md
└── public/
    └── index.html                     # Frontend (single file, no build step)
```

---

## 🤝 Contributing

1. Fork the repo
2. Create a feature branch
3. Commit your changes
4. Open a Pull Request

---

## 📄 License

MIT — free for personal and commercial use.

---

*Built to solve the missing media library in Ghost CMS.*
*Inspired by [Ghost Forum discussions](https://forum.ghost.org/t/add-a-media-library/40043).*
