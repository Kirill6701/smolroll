const db = require('../db');

const PERMISSION_KEYS = [
  'menu_view', 'menu_edit', 'orders_view', 'orders_edit', 'kitchen',
  'delivery', 'zones_edit', 'stats_view', 'promo_edit', 'reviews_moderate',
  'settings_edit', 'staff_manage', 'logs_view', 'kkt_manage'
];

const ROLE_DEFAULTS = {
  owner: Object.fromEntries(PERMISSION_KEYS.map(k => [k, true])),
  admin: Object.fromEntries(PERMISSION_KEYS.map(k => [k, true])),
  manager: {
    menu_view: true, menu_edit: false, orders_view: true, orders_edit: true,
    kitchen: true, delivery: true, zones_edit: true, stats_view: true,
    promo_edit: true, reviews_moderate: true, settings_edit: false,
    staff_manage: false, logs_view: true, kkt_manage: false
  },
  cook: {
    menu_view: true, menu_edit: false, orders_view: true, orders_edit: false,
    kitchen: true, delivery: false, zones_edit: false, stats_view: false,
    promo_edit: false, reviews_moderate: false, settings_edit: false,
    staff_manage: false, logs_view: false, kkt_manage: false
  },
  courier: {
    menu_view: false, menu_edit: false, orders_view: false, orders_edit: false,
    kitchen: false, delivery: true, zones_edit: false, stats_view: false,
    promo_edit: false, reviews_moderate: false, settings_edit: false,
    staff_manage: false, logs_view: false, kkt_manage: false
  }
};

function parsePermissions(raw) {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) { return {}; }
}

function effectivePermissions(admin) {
  const base = ROLE_DEFAULTS[admin && admin.role] || ROLE_DEFAULTS.courier;
  const custom = parsePermissions(admin && admin.permissions);
  const out = {};
  for (const key of PERMISSION_KEYS) {
    out[key] = Object.prototype.hasOwnProperty.call(custom, key) ? !!custom[key] : !!base[key];
  }
  // Владелец и администратор всегда имеют полный доступ
  if (admin && ['owner', 'admin'].includes(admin.role)) {
    for (const key of PERMISSION_KEYS) out[key] = true;
  }
  return out;
}

function currentAdmin(req) {
  if (!req.session || !req.session.adminId) return null;
  const admin = db.prepare('SELECT id, username, role, is_active, permissions FROM admin_users WHERE id = ? AND is_active = 1').get(req.session.adminId);
  if (admin) {
    req.admin = admin;
    req.adminPerms = effectivePermissions(admin);
  }
  return admin || null;
}

function requireAdmin(req, res, next) {
  const admin = currentAdmin(req);
  if (!admin || !['owner', 'admin', 'manager'].includes(admin.role)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

function requireOwner(req, res, next) {
  const admin = currentAdmin(req);
  if (!admin || !['owner', 'admin'].includes(admin.role)) {
    return res.status(403).json({ error: 'Доступно только владельцу' });
  }
  next();
}

// Проверка конкретного права (роль + разрешение)
function requirePerm(key) {
  return function (req, res, next) {
    const admin = currentAdmin(req);
    if (!admin || !req.adminPerms[key]) {
      return res.status(403).json({ error: 'Недостаточно прав: ' + key });
    }
    next();
  };
}

function requireKitchen(req, res, next) {
  const admin = currentAdmin(req);
  if (!admin || !req.adminPerms.kitchen) {
    return res.status(401).json({ error: 'Требуется доступ к кухне' });
  }
  next();
}

// Повар и выше могут просматривать меню, но менять его — только по праву menu_edit
function requireMenuViewer(req, res, next) {
  const admin = currentAdmin(req);
  if (!admin || !req.adminPerms.menu_view) {
    return res.status(401).json({ error: 'Нет доступа к меню' });
  }
  next();
}

function requireCourier(req, res, next) {
  const admin = currentAdmin(req);
  if (!admin || !req.adminPerms.delivery) {
    return res.status(401).json({ error: 'Требуется доступ к доставке' });
  }
  next();
}

function requireUser(req, res, next) {
  if (!req.session || !req.session.userId) {
    return res.status(401).json({ error: 'Требуется вход. Зарегистрируйтесь или войдите, чтобы оформить заказ.' });
  }
  next();
}

function requireAdminOrUser(req, res, next) {
  const admin = currentAdmin(req);
  if (!admin && (!req.session || !req.session.userId)) {
    return res.status(401).json({ error: 'Требуется вход администратора или клиента' });
  }
  next();
}

module.exports = {
  requireAdmin, requireOwner, requirePerm, requireKitchen,
  requireMenuViewer, requireCourier, requireUser, requireAdminOrUser,
  currentAdmin, effectivePermissions, PERMISSION_KEYS, ROLE_DEFAULTS
};
