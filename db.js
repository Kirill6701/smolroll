const path = require('path');
const fs = require('fs');

const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

// Хранилище данных:
//  - если задан DATABASE_URL (libsql://...) — используется удалённая постоянная БД
//    (Turso/libSQL), которая переживает перезапуск и засыпание инстанса;
//  - иначе — локальный файл SQLite (для разработки).
const remoteUrl = process.env.DATABASE_URL || process.env.LIBSQL_URL || '';
const remoteToken = process.env.DATABASE_AUTH_TOKEN || process.env.LIBSQL_AUTH_TOKEN || '';

let db;
if (remoteUrl) {
  const libsql = require('libsql');
  const RemoteDatabase = libsql.Database || libsql;
  db = new RemoteDatabase(remoteUrl, remoteToken ? { authToken: remoteToken } : {});
  console.log('[DB] Using remote database:', remoteUrl.replace(/\/\/.*@/, '//***@'));

  // libsql добавляет служебное поле _metadata в каждую строку — убираем его,
  // чтобы ответы API выглядели ровно так же, как с better-sqlite3.
  const stripMetadata = value => {
    if (!value || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(stripMetadata);
    if (Object.prototype.hasOwnProperty.call(value, '_metadata')) {
      const { _metadata, ...rest } = value;
      return rest;
    }
    return value;
  };
  const originalPrepare = db.prepare.bind(db);
  db.prepare = sql => {
    const statement = originalPrepare(sql);
    const originalGet = statement.get.bind(statement);
    const originalAll = statement.all.bind(statement);
    statement.get = (...args) => stripMetadata(originalGet(...args));
    statement.all = (...args) => stripMetadata(originalAll(...args));
    return statement;
  };
} else {
  const Database = require('better-sqlite3');
  db = new Database(path.join(dataDir, 'smolroll.db'));
  // Включаем внешние ключи и WAL для надёжности
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
}

// Создаём таблицы
db.exec(`
  CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    sort_order INTEGER DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS menu_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category_slug TEXT NOT NULL,
    price INTEGER NOT NULL DEFAULT 0,
    old_price INTEGER,
    description TEXT DEFAULT '',
    composition TEXT DEFAULT '',
    weight TEXT DEFAULT '',
    image_url TEXT,
    image_local TEXT,
    source_url TEXT,
    is_free INTEGER DEFAULT 0,
    is_active INTEGER DEFAULT 1,
    sort_order INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (category_slug) REFERENCES categories(slug)
  );

  CREATE TABLE IF NOT EXISTS delivery_zones (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    price INTEGER DEFAULT 0,
    free_from INTEGER DEFAULT 0,
    is_active INTEGER DEFAULT 1,
    sort_order INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_number TEXT UNIQUE NOT NULL,
    customer_name TEXT DEFAULT '',
    customer_phone TEXT DEFAULT '',
    delivery_address TEXT DEFAULT '',
    delivery_zone_id INTEGER,
    user_id INTEGER,
    comment TEXT DEFAULT '',
    total_amount INTEGER NOT NULL DEFAULT 0,
    delivery_price INTEGER DEFAULT 0,
    status TEXT DEFAULT 'new',
    payment_method TEXT DEFAULT 'cash',
    payment_status TEXT DEFAULT 'pending',
    payment_id TEXT,
    payment_url TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (delivery_zone_id) REFERENCES delivery_zones(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    menu_item_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1,
    price_at_order INTEGER NOT NULL,
    name_snapshot TEXT NOT NULL,
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
    FOREIGN KEY (menu_item_id) REFERENCES menu_items(id)
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS admin_users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT DEFAULT 'admin',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    phone TEXT UNIQUE NOT NULL,
    name TEXT DEFAULT '',
    password_hash TEXT NOT NULL,
    role TEXT DEFAULT 'customer',
    is_verified INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone);

  CREATE TABLE IF NOT EXISTS customer_addresses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL,
    zone_id INTEGER,
    is_default INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (zone_id) REFERENCES delivery_zones(id)
  );
  CREATE INDEX IF NOT EXISTS idx_customer_addresses_user ON customer_addresses(user_id);

  CREATE INDEX IF NOT EXISTS idx_menu_category ON menu_items(category_slug);
  CREATE INDEX IF NOT EXISTS idx_menu_active ON menu_items(is_active);
  CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
  CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
  CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);

  CREATE TABLE IF NOT EXISTS admin_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    admin_id INTEGER,
    action TEXT NOT NULL,
    entity TEXT,
    entity_id INTEGER,
    details TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (admin_id) REFERENCES admin_users(id)
  );
  CREATE INDEX IF NOT EXISTS idx_admin_logs_created ON admin_logs(created_at);

  CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    menu_item_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    rating INTEGER NOT NULL DEFAULT 5,
    text TEXT DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (menu_item_id) REFERENCES menu_items(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_reviews_menu_item ON reviews(menu_item_id);

  CREATE TABLE IF NOT EXISTS promo_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE NOT NULL,
    discount_type TEXT NOT NULL DEFAULT 'percent',
    discount_value INTEGER NOT NULL DEFAULT 0,
    min_order INTEGER DEFAULT 0,
    max_discount INTEGER,
    active_from DATETIME DEFAULT CURRENT_TIMESTAMP,
    active_until DATETIME,
    is_active INTEGER DEFAULT 1,
    uses_limit INTEGER,
    uses_count INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_promo_codes_code ON promo_codes(code);

  CREATE TABLE IF NOT EXISTS kkt_devices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    serial_number TEXT UNIQUE NOT NULL,
    fn_number TEXT,
    inn TEXT,
    point TEXT NOT NULL,
    provider TEXT DEFAULT 'yookassa',
    api_url TEXT,
    api_key TEXT,
    api_secret TEXT,
    vat_code TEXT DEFAULT '1',
    is_active INTEGER DEFAULT 1,
    status TEXT DEFAULT 'active',
    last_check DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_kkt_point ON kkt_devices(point);
  CREATE INDEX IF NOT EXISTS idx_kkt_active ON kkt_devices(is_active);
`);

// Список колонок таблицы — одинаково работает для better-sqlite3 и libsql.
function tableColumns(table) {
  return db.prepare(`SELECT name FROM pragma_table_info('${String(table).replace(/'/g, '')}')`).all().map(row => row.name);
}

// Дополнительные поля для существующих баз
const menuColumns = tableColumns('menu_items');
if (!menuColumns.some(column => column === 'composition')) {
  db.exec("ALTER TABLE menu_items ADD COLUMN composition TEXT DEFAULT ''");
}
const orderColumns = tableColumns('orders');
if (!orderColumns.some(column => column === 'user_id')) {
  db.exec('ALTER TABLE orders ADD COLUMN user_id INTEGER');
}
if (!orderColumns.some(column => column === 'payment_id')) {
  db.exec('ALTER TABLE orders ADD COLUMN payment_id TEXT');
}
if (!orderColumns.some(column => column === 'payment_url')) {
  db.exec('ALTER TABLE orders ADD COLUMN payment_url TEXT');
}
if (!orderColumns.some(column => column === 'promo_code')) {
  db.exec('ALTER TABLE orders ADD COLUMN promo_code TEXT');
}
if (!orderColumns.some(column => column === 'discount_amount')) {
  db.exec('ALTER TABLE orders ADD COLUMN discount_amount INTEGER DEFAULT 0');
}

// Идемпотентные миграции для расширенных функций магазина.
function ensureColumn(table, column, definition) {
  const columns = tableColumns(table);
  if (!columns.some(item => item === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    return true;
  }
  return false;
}

const menuMigrations = [
  ['in_stock', 'INTEGER DEFAULT 1'],
  ['is_spicy', 'INTEGER DEFAULT 0'],
  ['is_vegetarian', 'INTEGER DEFAULT 0'],
  ['is_hit', 'INTEGER DEFAULT 0'],
  ['is_new', 'INTEGER DEFAULT 0'],
  ['image_srcset', "TEXT DEFAULT ''"]
];
for (const [column, definition] of menuMigrations) ensureColumn('menu_items', column, definition);

const orderMigrations = [
  ['delivery_type', "TEXT DEFAULT 'delivery'"],
  ['apartment', "TEXT DEFAULT ''"],
  ['entrance', "TEXT DEFAULT ''"],
  ['floor', "TEXT DEFAULT ''"],
  ['intercom', "TEXT DEFAULT ''"],
  ['courier_comment', "TEXT DEFAULT ''"],
  ['requested_delivery_at', 'DATETIME'],
  ['estimated_min_minutes', 'INTEGER DEFAULT 45'],
  ['estimated_max_minutes', 'INTEGER DEFAULT 75']
];
for (const [column, definition] of orderMigrations) ensureColumn('orders', column, definition);

const userMigrations = [
  ['telegram_chat_id', 'TEXT'],
  ['vk_user_id', 'TEXT'],
  ['notify_sms', 'INTEGER DEFAULT 1'],
  ['notify_telegram', 'INTEGER DEFAULT 1'],
  ['notify_vk', 'INTEGER DEFAULT 1']
];
for (const [column, definition] of userMigrations) ensureColumn('users', column, definition);
ensureColumn('admin_users', 'is_active', 'INTEGER DEFAULT 1');
ensureColumn('admin_users', 'permissions', "TEXT DEFAULT ''");
// updated_at: SQLite doesn't allow ALTER TABLE ADD COLUMN with DEFAULT CURRENT_TIMESTAMP
// Add column without default, then backfill existing rows
const adminCols = tableColumns('admin_users');
if (!adminCols.some(item => item === 'updated_at')) {
  db.exec('ALTER TABLE admin_users ADD COLUMN updated_at DATETIME');
  db.exec('UPDATE admin_users SET updated_at = CURRENT_TIMESTAMP WHERE updated_at IS NULL');
}
ensureColumn('promo_codes', 'per_user_limit', 'INTEGER');
ensureColumn('promo_codes', 'menu_item_id', 'INTEGER');
ensureColumn('promo_codes', 'description', "TEXT DEFAULT ''");
ensureColumn('promo_codes', 'image_url', "TEXT DEFAULT ''");
const reviewsApprovalAdded = ensureColumn('reviews', 'is_approved', 'INTEGER DEFAULT 0');
ensureColumn('reviews', 'is_verified_purchase', 'INTEGER DEFAULT 0');
ensureColumn('reviews', 'moderated_at', 'DATETIME');
if (reviewsApprovalAdded) db.prepare('UPDATE reviews SET is_approved = 1').run();

db.prepare("UPDATE admin_users SET role = 'owner' WHERE role IS NULL OR role = '' OR role = 'admin'").run();

db.exec(`
  CREATE TABLE IF NOT EXISTS order_status_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    status TEXT NOT NULL,
    comment TEXT DEFAULT '',
    actor_type TEXT DEFAULT 'system',
    actor_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_order_status_history_order ON order_status_history(order_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_orders_user_status ON orders(user_id, status);
  CREATE INDEX IF NOT EXISTS idx_menu_stock ON menu_items(in_stock, is_active);
  CREATE INDEX IF NOT EXISTS idx_reviews_approved ON reviews(is_approved, menu_item_id);
`);

// Заполняем категории из VK если пусто
const categoryCount = db.prepare('SELECT COUNT(*) as c FROM categories').get().c;
if (categoryCount === 0) {
  const cats = [
    ['sets', 'Сеты', 1],
    ['pizza', 'Пицца', 2],
    ['holodnie', 'Холодные роллы', 3],
    ['maki', 'Маки', 4],
    ['zapech', 'Роллы запеченные', 5],
    ['fried', 'Роллы жаренные', 6],
    ['sushi', 'Суши', 7],
    ['gunkan', 'Гунканы', 8],
    ['poke', 'Поке', 9],
    ['wok', 'Вок', 10],
    ['soup', 'Суп', 11],
    ['snacks', 'Закуски', 12],
    ['sauces', 'Соусы', 13],
    ['other', 'Уточнить', 14],
    ['free', 'Бесплатно', 99]
  ];
  const insert = db.prepare('INSERT INTO categories (slug, name, sort_order) VALUES (?, ?, ?)');
  for (const [slug, name, sort] of cats) insert.run(slug, name, sort);
}

// Зоны доставки по умолчанию: без них клиент не может оформить доставку.
const zoneCount = db.prepare('SELECT COUNT(*) as c FROM delivery_zones').get().c;
if (zoneCount === 0) {
  const zones = [
    ['Ленинский район', 'Центральный район города, включая исторический центр', 100, 1500, 1],
    ['Заднепровский район', 'Левобережная часть города за рекой Днепр', 150, 2000, 2],
    ['Промышленный район', 'Промышленная зона и прилегающие кварталы', 200, 2500, 3]
  ];
  const insertZone = db.prepare('INSERT INTO delivery_zones (name, description, price, free_from, is_active, sort_order) VALUES (?, ?, ?, ?, ?, ?)');
  for (const [name, description, price, freeFrom, sort] of zones) {
    insertZone.run(name, description, price, freeFrom, 1, sort);
  }
}

// Промокод по умолчанию, чтобы скидка работала сразу после развёртывания.
const promoCount = db.prepare('SELECT COUNT(*) as c FROM promo_codes').get().c;
if (promoCount === 0) {
  db.prepare(`
    INSERT INTO promo_codes (code, discount_type, discount_value, min_order, max_discount, is_active, uses_limit, description)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?)
  `).run('SMOLROLL2026', 'percent', 10, 500, 300, 2026, 'Скидка 10% на заказ от 500 ₽');
}

// Настройки по умолчанию; существующие значения не перезаписываются
const defaults = [
  ['shop_name', 'SmolRoll'],
  ['shop_phone', '+7 (4812) 56-55-35'],
  ['shop_phone_secondary', '54-30-30'],
  ['shop_address_1', 'ул. Витебская, 27, д. Новые-Батеки, Смоленск'],
  ['shop_address_2', 'ул. Рыленкова, 77Б, Смоленск'],
  ['delivery_hours', 'ежедневно 11:00–22:00'],
  ['pickup_hours', 'ежедневно 11:00–22:00'],
  ['vk_url', 'https://vk.ru/smolroll'],
  ['telegram_bot', 'https://t.me/smolroll_bot'],
  ['telegram_bot_token', ''],
  ['telegram_chat_id', ''],
  ['max_bot', 'https://max.ru/id671403022994_bot'],
  ['online_kassa_provider', 'none'],
  ['online_kassa_api_url', ''],
  ['online_kassa_api_key', ''],
  ['online_kassa_api_secret', ''],
  ['online_kassa_enabled', '0'],
  ['online_kassa_vat_code', '1'],
  ['legal_name', ''],
  ['legal_inn', ''],
  ['legal_ogrn', ''],
  ['legal_address', ''],
  ['support_email', ''],
  ['support_phone', '+7 (4812) 56-55-35'],
  ['sms_ru_api_id', ''],
  ['sms_sender', ''],
  ['telegram_bot_username', ''],
  ['telegram_webhook_secret', ''],
  ['vk_access_token', ''],
  ['vk_group_id', ''],
  ['vk_group_url', 'https://vk.ru/smolroll'],
  ['vk_confirmation_token', ''],
  ['vk_secret', ''],
  ['delivery_eta_min', '45'],
  ['delivery_eta_max', '75'],
  ['pickup_eta_min', '25'],
  ['pickup_eta_max', '40']
];
const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
for (const [key, value] of defaults) insertSetting.run(key, value);

// Локальный пароль по умолчанию нужно сменить; в production задаётся ADMIN_PASSWORD.
const adminCount = db.prepare('SELECT COUNT(*) as c FROM admin_users').get().c;
if (adminCount === 0) {
  const bcrypt = require('bcryptjs');
  const initialPassword = process.env.ADMIN_PASSWORD || 'smolroll2026';
  const hash = bcrypt.hashSync(initialPassword, 10);
  db.prepare('INSERT INTO admin_users (username, password_hash, role) VALUES (?, ?, ?)').run('admin', hash, 'admin');
}

// Миграция menu.json в БД если пусто
const menuCount = db.prepare('SELECT COUNT(*) as c FROM menu_items').get().c;
if (menuCount === 0) {
  const menuJsonPath = path.join(__dirname, 'menu.json');
  if (fs.existsSync(menuJsonPath)) {
    try {
      const menuData = JSON.parse(fs.readFileSync(menuJsonPath, 'utf8'));
      const insert = db.prepare(`
        INSERT INTO menu_items (name, category_slug, price, old_price, description, composition, weight, image_url, source_url, is_free, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const item of (menuData.items || [])) {
        const catSlug = item.category || item.catKey || 'other';
        // Проверяем что категория существует
        const cat = db.prepare('SELECT slug FROM categories WHERE slug = ?').get(catSlug);
        const finalCat = cat ? catSlug : 'other';
        insert.run(
          item.name,
          finalCat,
          item.price || 0,
          item.oldPrice || item.old_price || null,
          item.description || '',
          item.composition || '',
          item.weight || '',
          item.photo || item.image_url || '',
          item.source || item.source_url || '',
          item.free ? 1 : 0,
          0
        );
      }
      console.log('Migrated', menuData.items.length, 'menu items from menu.json');
    } catch (e) {
      console.error('Menu migration error:', e.message);
    }
  }
}

module.exports = db;
