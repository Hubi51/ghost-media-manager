const express = require('express');
const multer = require('multer');
const session = require('express-session');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const archiver = require('archiver');
const sharp = require('sharp');

const RESIZED_RE = /_(?:o|\d+)\.[^.]+$/;
const IMAGE_EXTENSIONS = new Set(['jpg','jpeg','png','gif','webp','svg']);

// ─── CONFIG ────────────────────────────────────────────────────────────────
const config = JSON.parse(fs.readFileSync('./config.json', 'utf8'));
if (!Array.isArray(config.categories)) config.categories = [];
if (!config.categories.includes('General')) config.categories.unshift('General');
const CONTENT_PATH = path.resolve(config.ghostContentPath);

if (!fs.existsSync(CONTENT_PATH)) {
  console.error(`ERROR: ghostContentPath does not exist: ${CONTENT_PATH}`);
  process.exit(1);
}

const app = express();

// ─── SECURITY HEADERS ──────────────────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:", "blob:"],
      connectSrc: ["'self'"],
    }
  },
  crossOriginEmbedderPolicy: false,
}));

// ─── RATE LIMITING ─────────────────────────────────────────────────────────
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { error: 'Too many login attempts. Try again in 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const apiLimiter = rateLimit({ windowMs: 60 * 1000, max: 200 });
app.use('/api/', apiLimiter);

// ─── SESSION ───────────────────────────────────────────────────────────────
const SESSION_SECRET = config.sessionSecret || crypto.randomBytes(32).toString('hex');

app.use(session({
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  name: 'gmm.sid',
  cookie: {
    maxAge: 24 * 60 * 60 * 1000,
    httpOnly: true,
    secure: false, // nginx handles SSL termination
    sameSite: 'lax',
  }
}));

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(express.static('public'));

// ─── AUTH ──────────────────────────────────────────────────────────────────
const auth = (req, res, next) => {
  if (req.session.authenticated) return next();
  res.status(401).json({ error: 'Unauthorized' });
};

// ─── PATH SAFETY ───────────────────────────────────────────────────────────
const isSafePath = (userPath) => {
  try {
    const resolved = path.resolve(CONTENT_PATH, '.' + userPath);
    return resolved.startsWith(CONTENT_PATH + path.sep) || resolved === CONTENT_PATH;
  } catch { return false; }
};

const resolveSafe = (userPath) => {
  const resolved = path.resolve(CONTENT_PATH, '.' + userPath);
  if (!isSafePath(userPath)) throw new Error('Path traversal detected');
  return resolved;
};

// ─── SVG SANITIZATION ──────────────────────────────────────────────────────
const sanitizeSvg = (filePath) => {
  try {
    if (path.extname(filePath).toLowerCase() !== '.svg') return;
    let content = fs.readFileSync(filePath, 'utf8');
    content = content.replace(/<script[\s\S]*?<\/script>/gi, '');
    content = content.replace(/\son\w+="[^"]*"/gi, '');
    content = content.replace(/\son\w+='[^']*'/gi, '');
    content = content.replace(/javascript:/gi, '');
    fs.writeFileSync(filePath, content, 'utf8');
  } catch (e) {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    throw new Error('SVG sanitization failed');
  }
};

// ─── MULTER STORAGE ────────────────────────────────────────────────────────
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const year = new Date().getFullYear();
    const month = String(new Date().getMonth() + 1).padStart(2, '0');
    const dir = path.join(CONTENT_PATH, year.toString(), month);
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const name = path.basename(file.originalname, ext)
      .toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-').substring(0, 60);
    cb(null, `${name}-${Date.now()}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: config.maxFileSizeMB * 1024 * 1024, files: 20 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace('.', '');
    if (!config.allowedExtensions.includes(ext)) return cb(new Error('File type not allowed'));
    const allowedMimes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml'];
    if (!allowedMimes.includes(file.mimetype)) return cb(new Error('MIME type not allowed'));
    cb(null, true);
  }
});

// ─── METADATA ──────────────────────────────────────────────────────────────
const metaPath = './metadata.json';
const getMeta = () => {
  if (!fs.existsSync(metaPath)) return {};
  try { return JSON.parse(fs.readFileSync(metaPath, 'utf8')); } catch { return {}; }
};
const saveMeta = (meta) => fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));
const saveConfig = () => {
  try {
    fs.writeFileSync('./config.json', JSON.stringify(config, null, 2), 'utf8');
  } catch (e) {
    throw new Error('Config file is not writable. Check file permissions.');
  }
};

// ─── IMAGE SCANNER ─────────────────────────────────────────────────────────
const getAllImages = (dir, baseDir) => {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const item of fs.readdirSync(dir)) {
    if (item.startsWith('.')) continue;
    const fullPath = path.join(dir, item);
    const stat = fs.lstatSync(fullPath);
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
      results.push(...getAllImages(fullPath, baseDir));
    } else {
      const ext = path.extname(item).toLowerCase().replace('.', '');
      if (!ext) continue;
      results.push({
        path: fullPath.replace(baseDir, '').replace(/\\/g, '/'),
        name: item, size: stat.size, modified: stat.mtime,
        isResized: RESIZED_RE.test(item),
        isImage: IMAGE_EXTENSIONS.has(ext)
      });
    }
  }
  return results;
};

// ─── VALIDATION ────────────────────────────────────────────────────────────
const validateCategory = (cat) => {
  if (!cat) return 'General';
  const safe = String(cat).substring(0, 50);
  return config.categories.includes(safe) ? safe : 'General';
};
const validateCategoryName = (name) => {
  if (!name || typeof name !== 'string') throw new Error('Name erforderlich');
  const trimmed = name.trim();
  if (!/^[a-zA-Z0-9\u00C0-\u024F _-]{1,40}$/.test(trimmed))
    throw new Error('Name: 1-40 Zeichen, keine Sonderzeichen');
  return trimmed;
};
const validateAlt = (alt) => String(alt || '').replace(/[<>]/g, '').substring(0, 200);
const validateImagePath = (p) => {
  if (!p || typeof p !== 'string') throw new Error('Invalid path');
  if (!isSafePath(p)) throw new Error('Path traversal detected');
  return p;
};
const validateTags = (tags) => {
  if (!Array.isArray(tags)) return [];
  return tags
    .map(t => String(t).trim().substring(0, 30))
    .filter(t => /^[a-zA-Z0-9\u00C0-\u024F _-]+$/.test(t))
    .slice(0, 20);
};

// ─── GHOST JWT HELPER ──────────────────────────────────────────────────────
const makeGhostJwt = (apiKey) => {
  const [id, secret] = apiKey.split(':');
  const secretBuf = Buffer.from(secret, 'hex');
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT', kid: id })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ iat: now, exp: now + 300, aud: '/admin/' })).toString('base64url');
  const sig = crypto.createHmac('sha256', secretBuf).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
};

// ─── ROUTES ────────────────────────────────────────────────────────────────

// Login
app.post('/api/login', loginLimiter, (req, res) => {
  const { username, password } = req.body;
  let match = false;

  if (config.users && config.users.length > 0) {
    const user = config.users.find(u => u.username === username);
    if (user) {
      const provided = Buffer.alloc(64); provided.write(String(password || ''));
      const expected = Buffer.alloc(64); expected.write(String(user.password));
      match = crypto.timingSafeEqual(provided, expected) && password === user.password;
    }
  } else {
    // Legacy single-password mode
    const provided = Buffer.alloc(64); provided.write(String(password || ''));
    const expected = Buffer.alloc(64); expected.write(String(config.password || ''));
    match = crypto.timingSafeEqual(provided, expected) && password === config.password;
  }

  if (match) {
    req.session.regenerate((err) => {
      if (err) return res.status(500).json({ error: 'Session error' });
      req.session.authenticated = true;
      req.session.save((err2) => {
        if (err2) return res.status(500).json({ error: 'Session save error' });
        res.json({ success: true });
      });
    });
  } else {
    res.status(401).json({ error: 'Wrong username or password' });
  }
});

app.post('/api/logout', (req, res) => { req.session.destroy(); res.json({ success: true }); });
app.get('/api/auth', (req, res) => res.json({ authenticated: !!req.session.authenticated }));

app.get('/api/config', auth, (req, res) => res.json({
  siteName: config.siteName,
  categories: config.categories,
  allowedExtensions: config.allowedExtensions,
  maxFileSizeMB: config.maxFileSizeMB,
  ghostUsagesConfigured: !!(config.ghostAdminApiUrl && config.ghostAdminApiKey),
  convertToWebp: !!config.convertToWebp,
}));

// ─── CATEGORY MANAGEMENT ───────────────────────────────────────────────────
app.post('/api/categories', auth, (req, res) => {
  try {
    const name = validateCategoryName(req.body.name);
    if (config.categories.includes(name)) return res.status(409).json({ error: 'Kategorie existiert bereits' });
    config.categories.push(name);
    saveConfig();
    res.json({ success: true, categories: config.categories });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

app.put('/api/categories/order', auth, (req, res) => {
  try {
    const { categories: newOrder } = req.body;
    if (!Array.isArray(newOrder)) return res.status(400).json({ error: 'Ungültige Liste' });
    if (!newOrder.includes('General')) return res.status(400).json({ error: 'General muss enthalten sein' });
    const cur = new Set(config.categories);
    const inc = new Set(newOrder);
    if (cur.size !== inc.size || [...cur].some(c => !inc.has(c)))
      return res.status(400).json({ error: 'Kategorien stimmen nicht überein' });
    config.categories = newOrder;
    saveConfig();
    res.json({ success: true, categories: config.categories });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

app.put('/api/categories/:name', auth, (req, res) => {
  try {
    const oldName = decodeURIComponent(req.params.name);
    const newName = validateCategoryName(req.body.name);
    if (oldName === 'General') return res.status(403).json({ error: 'General kann nicht umbenannt werden' });
    if (!config.categories.includes(oldName)) return res.status(404).json({ error: 'Kategorie nicht gefunden' });
    if (config.categories.includes(newName)) return res.status(409).json({ error: 'Kategorie existiert bereits' });
    config.categories[config.categories.indexOf(oldName)] = newName;
    saveConfig();
    const meta = getMeta();
    let changed = 0;
    for (const key of Object.keys(meta)) {
      if (meta[key].category === oldName) { meta[key].category = newName; changed++; }
    }
    if (changed > 0) saveMeta(meta);
    res.json({ success: true, categories: config.categories });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

app.delete('/api/categories/:name', auth, (req, res) => {
  try {
    const name = decodeURIComponent(req.params.name);
    if (name === 'General') return res.status(403).json({ error: 'General kann nicht gelöscht werden' });
    if (!config.categories.includes(name)) return res.status(404).json({ error: 'Kategorie nicht gefunden' });
    config.categories = config.categories.filter(c => c !== name);
    saveConfig();
    const meta = getMeta();
    let changed = 0;
    for (const key of Object.keys(meta)) {
      if (meta[key].category === name) { meta[key].category = 'General'; changed++; }
    }
    if (changed > 0) saveMeta(meta);
    res.json({ success: true, categories: config.categories });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

app.get('/api/images', auth, (req, res) => {
  try {
    const images = getAllImages(CONTENT_PATH, CONTENT_PATH);
    const meta = getMeta();
    res.json(images.map(img => ({
      ...img,
      category: meta[img.path]?.category || 'General',
      alt: meta[img.path]?.alt || '',
      tags: meta[img.path]?.tags || [],
      url: `/content/images${img.path}`
    })));
  } catch { res.status(500).json({ error: 'Failed to list images' }); }
});

app.post('/api/upload', auth, (req, res, next) => {
  upload.array('files')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    next();
  });
}, async (req, res) => {
  try {
    if (!req.files?.length) return res.status(400).json({ error: 'No files uploaded' });
    const meta = getMeta();
    const category = validateCategory(req.body.category);
    const doWebp = req.body.convertToWebp === 'true' || config.convertToWebp;
    const uploaded = [];
    for (const file of req.files) {
      sanitizeSvg(file.path);
      let filePath = file.path;
      let fileName = file.filename;
      if (doWebp && ['image/jpeg', 'image/png', 'image/gif'].includes(file.mimetype)) {
        const webpPath = filePath.replace(/\.[^.]+$/, '.webp');
        try {
          await sharp(filePath).webp({ quality: 85 }).toFile(webpPath);
          fs.unlinkSync(filePath);
          filePath = webpPath;
          fileName = fileName.replace(/\.[^.]+$/, '.webp');
        } catch (e) { console.error('WebP conversion failed:', e.message); }
      }
      const relativePath = filePath.replace(CONTENT_PATH, '').replace(/\\/g, '/');
      meta[relativePath] = { category, alt: '', tags: [] };
      uploaded.push({ name: fileName, path: relativePath, url: `/content/images${relativePath}`, category });
    }
    saveMeta(meta);
    res.json({ success: true, files: uploaded });
  } catch { res.status(500).json({ error: 'Upload failed' }); }
});

app.put('/api/images/meta', auth, (req, res) => {
  try {
    const imagePath = validateImagePath(req.body.imagePath);
    const meta = getMeta();
    meta[imagePath] = {
      category: validateCategory(req.body.category),
      alt: validateAlt(req.body.alt),
      tags: validateTags(req.body.tags)
    };
    saveMeta(meta);
    res.json({ success: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

app.delete('/api/images', auth, (req, res) => {
  try {
    const imagePath = validateImagePath(req.body.imagePath);
    const fullPath = resolveSafe(imagePath);
    const stat = fs.lstatSync(fullPath);
    if (stat.isSymbolicLink() || stat.isDirectory()) return res.status(403).json({ error: 'Not allowed' });
    fs.unlinkSync(fullPath);
    const meta = getMeta();
    delete meta[imagePath];
    saveMeta(meta);
    res.json({ success: true });
  } catch (e) {
    if (e.code === 'ENOENT') return res.status(404).json({ error: 'File not found' });
    res.status(400).json({ error: e.message });
  }
});

// ─── BULK ACTIONS ──────────────────────────────────────────────────────────
app.delete('/api/images/bulk', auth, (req, res) => {
  try {
    const paths = req.body.imagePaths;
    if (!Array.isArray(paths) || paths.length > 500)
      return res.status(400).json({ error: 'Ungültige Liste' });
    const meta = getMeta();
    let deleted = 0;
    const errors = [];
    for (const p of paths) {
      try {
        const imgPath = validateImagePath(p);
        const abs = resolveSafe(imgPath);
        const stat = fs.lstatSync(abs);
        if (stat.isSymbolicLink() || stat.isDirectory()) continue;
        fs.unlinkSync(abs);
        delete meta[imgPath];
        deleted++;
      } catch (e) { if (e.code !== 'ENOENT') errors.push(p); }
    }
    saveMeta(meta);
    res.json({ success: true, deleted, errors });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

app.put('/api/images/bulk-meta', auth, (req, res) => {
  try {
    const paths = req.body.imagePaths;
    if (!Array.isArray(paths)) return res.status(400).json({ error: 'Ungültige Liste' });
    const category = validateCategory(req.body.category);
    const meta = getMeta();
    let updated = 0;
    for (const p of paths) {
      try {
        const imgPath = validateImagePath(p);
        meta[imgPath] = { ...meta[imgPath], category };
        updated++;
      } catch {}
    }
    saveMeta(meta);
    res.json({ success: true, updated });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// ─── EXPORT ZIP ────────────────────────────────────────────────────────────
app.get('/api/export/zip', auth, (req, res) => {
  try {
    const includeResized = req.query.all === 'true';
    const allFiles = getAllImages(CONTENT_PATH, CONTENT_PATH);
    const toZip = allFiles.filter(f => f.isImage && (includeResized || !f.isResized));
    const date = new Date().toISOString().split('T')[0];
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="ghost-media-backup-${date}.zip"`);
    const archive = archiver('zip', { zlib: { level: 6 } });
    archive.on('error', err => { console.error(err); if (!res.headersSent) res.status(500).end(); });
    archive.pipe(res);
    for (const file of toZip) {
      try {
        const abs = resolveSafe(file.path);
        archive.file(abs, { name: file.path.replace(/^\//, '') });
      } catch { /* skip inaccessible files */ }
    }
    archive.finalize();
  } catch (e) { res.status(500).json({ error: 'Export fehlgeschlagen' }); }
});

// ─── VERWENDUNGSNACHWEIS (Ghost Admin API) ─────────────────────────────────
app.get('/api/images/usages', auth, async (req, res) => {
  if (!config.ghostAdminApiUrl || !config.ghostAdminApiKey)
    return res.json({ configured: false, usages: [] });
  try {
    const imgPath = validateImagePath(req.query.path);
    const imageUrl = `/content/images${imgPath}`;
    const token = makeGhostJwt(config.ghostAdminApiKey);
    const headers = { Authorization: `Ghost ${token}` };
    const base = `${config.ghostAdminApiUrl}/ghost/api/admin`;
    const [postsResp, pagesResp] = await Promise.all([
      fetch(`${base}/posts/?limit=all&fields=id,title,url,html&formats=html`, { headers }),
      fetch(`${base}/pages/?limit=all&fields=id,title,url,html&formats=html`, { headers }),
    ]);
    if (!postsResp.ok && !pagesResp.ok)
      return res.status(502).json({ error: 'Ghost API error', status: postsResp.status });
    const [postsData, pagesData] = await Promise.all([
      postsResp.ok ? postsResp.json() : { posts: [] },
      pagesResp.ok ? pagesResp.json() : { pages: [] },
    ]);
    const all = [...(postsData.posts || []), ...(pagesData.pages || [])];
    const usages = all
      .filter(p => p.html && p.html.includes(imageUrl))
      .map(p => ({ id: p.id, title: p.title, url: p.url }));
    // Debug: log search details to server console
    const serien = all.find(p => p.title && p.title.toLowerCase().includes('serien'));
    if (serien) console.log('[usages debug] Serien page html snippet:', serien.html?.substring(0, 500));
    console.log('[usages debug] searching for:', imageUrl, '| total pages+posts:', all.length, '| found:', usages.length);
    res.json({ configured: true, usages, _debug: { searched: imageUrl, total: all.length } });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Public image serving with CORS (so images can be used on your Ghost blog)
app.use('/content/images', (req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET');
  try { validateImagePath(req.path); next(); }
  catch { res.status(403).json({ error: 'Forbidden' }); }
}, express.static(CONTENT_PATH, { dotfiles: 'deny', index: false }));

// Error handler
app.use((err, req, res, next) => {
  console.error(err.message);
  res.status(500).json({ error: 'Internal server error' });
});

// Bind to localhost only — nginx handles external access + SSL
app.listen(config.port, '127.0.0.1', () => {
  console.log(`Ghost Media Manager running on http://127.0.0.1:${config.port}`);
  console.log(`Content path: ${CONTENT_PATH}`);
});
