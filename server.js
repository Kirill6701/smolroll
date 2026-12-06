require('dotenv').config();
const express = require('express');
const session = require('express-session');
const path = require('path');
const db = require('./db');
const DatabaseSessionStore = require('./session-store');
const { backup } = require('./backup');

const app = express();
const PORT = process.env.PORT || 3000;
if (process.env.NODE_ENV === 'production' && !process.env.SESSION_SECRET) {
  throw new Error('SESSION_SECRET is required in production');
}

// Хранилище сессий в БД: вход не слетает при перезапуске/засыпании инстанса
const sessionStore = new DatabaseSessionStore(db);
setInterval(() => sessionStore.cleanup(), 60 * 60 * 1000).unref();

// Middleware
if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(session({
  secret: process.env.SESSION_SECRET || 'smolroll-secret-key-change-in-production',
  store: sessionStore,
  resave: false,
  saveUninitialized: false,
  cookie: {
    maxAge: 24 * 60 * 60 * 1000, // 24 часа
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax'
  }
}));

// Статика
app.use(express.static(path.join(__dirname, 'public')));
app.use('/assets', express.static(path.join(__dirname, 'assets')));

// API routes
app.use('/api/menu', require('./routes/menu'));
app.use('/api/orders', require('./routes/orders'));
app.use('/api/addresses', require('./routes/addresses'));
app.use('/api/delivery-zones', require('./routes/delivery-zones'));
app.use('/api/kitchen', require('./routes/kitchen'));
app.use('/api/courier', require('./routes/courier'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/payments', require('./routes/payments').router);
app.use('/api/reviews', require('./routes/reviews'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/settings', require('./routes/public-settings'));
app.use('/api/admin', require('./routes/admin-extensions'));
app.use('/api/admin', require('./routes/reviews'));
app.use('/auth', require('./routes/auth'));

// Админка
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'admin', 'index.html'));
});
app.get('/admin/*', (req, res) => {
  res.sendFile(path.join(__dirname, 'admin', 'index.html'));
});

// Главная
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Кухня
app.get('/kitchen', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'kitchen.html'));
});

// Доставка (курьер)
app.get('/courier', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'courier.html'));
});

// API health check
app.get('/api/health', (req, res) => {
  const storage = (process.env.DATABASE_URL || process.env.LIBSQL_URL) ? 'libsql' : 'sqlite';
  res.json({ ok: true, db: storage, time: new Date().toISOString() });
});

// Error handler
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: err.message });
});

app.listen(PORT, () => {
  console.log(`SmolRoll server running on http://localhost:${PORT}`);
  console.log(`Admin panel: http://localhost:${PORT}/admin`);
  console.log(`Kitchen: http://localhost:${PORT}/kitchen`);

  // Авто-бэкап базы при старте и каждые 24 часа
  backup();
  setInterval(backup, 24 * 60 * 60 * 1000);
});
