const crypto = require('crypto');
const db = require('../db');

const STATUS_TEXTS = {
  new: 'получен и ожидает подтверждения',
  confirmed: 'подтверждён',
  preparing: 'готовится',
  delivering: 'передан в доставку',
  completed: 'завершён. Приятного аппетита',
  cancelled: 'отменён'
};

function emptyReport() {
  return { sms: 'skipped', telegram: 'skipped', vk: 'skipped' };
}

function loadSettings() {
  const settings = {};
  const rows = db.prepare('SELECT key, value FROM settings').all();
  for (const row of rows) {
    settings[row.key] = row.value === null || row.value === undefined ? '' : String(row.value).trim();
  }
  return settings;
}

function isOptedIn(value) {
  return Number(value) === 1;
}

function hasValue(value) {
  return value !== null && value !== undefined && String(value).trim() !== '';
}

function buildStatusText(order, status) {
  return `SmolRoll. Заказ ${order.order_number}: ${STATUS_TEXTS[status]}. Сумма заказа: ${order.total_amount} ₽.`;
}

async function requestJson(url, options) {
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(15000)
  });
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const message = data.description
      || data.status_text
      || (data.error && data.error.error_msg)
      || `HTTP ${response.status}`;
    throw new Error(message);
  }

  return data;
}

function isSmsSuccess(result) {
  if (!result || result.status !== 'OK') return false;
  return result.status_code === undefined || Number(result.status_code) === 100;
}

async function sendSms(order, user, settings, text) {
  const phone = String(user.phone || order.customer_phone || '').trim();
  if (!isOptedIn(user.notify_sms) || !settings.sms_ru_api_id || !phone) return 'skipped';

  const params = new URLSearchParams({
    api_id: settings.sms_ru_api_id,
    to: phone,
    msg: text,
    json: '1'
  });
  if (settings.sms_sender) params.set('from', settings.sms_sender);

  const data = await requestJson('https://sms.ru/sms/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: params
  });

  if (!isSmsSuccess(data)) {
    throw new Error(data.status_text || `SMS.ru отклонил сообщение (код ${data.status_code || 'unknown'})`);
  }

  const deliveries = data.sms && typeof data.sms === 'object' ? Object.values(data.sms) : [];
  for (const delivery of deliveries) {
    if (!isSmsSuccess(delivery)) {
      throw new Error((delivery && delivery.status_text) || 'SMS.ru не принял сообщение для указанного номера');
    }
  }

  return 'sent';
}

async function sendTelegram(user, settings, text) {
  if (!isOptedIn(user.notify_telegram) || !settings.telegram_bot_token || !hasValue(user.telegram_chat_id)) {
    return 'skipped';
  }

  const data = await requestJson(`https://api.telegram.org/bot${settings.telegram_bot_token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: String(user.telegram_chat_id),
      text
    })
  });

  if (!data || data.ok !== true) {
    throw new Error((data && data.description) || 'Telegram не подтвердил отправку сообщения');
  }

  return 'sent';
}

async function sendVk(user, settings, text) {
  if (
    !isOptedIn(user.notify_vk)
    || !settings.vk_access_token
    || !settings.vk_group_id
    || !hasValue(user.vk_user_id)
  ) {
    return 'skipped';
  }

  const params = new URLSearchParams({
    access_token: settings.vk_access_token,
    group_id: String(settings.vk_group_id),
    user_id: String(user.vk_user_id),
    message: text,
    random_id: String(crypto.randomInt(0, 2147483647)),
    v: '5.199'
  });

  const data = await requestJson('https://api.vk.com/method/messages.send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: params
  });

  if (!data || data.error || data.response === undefined || data.response === null) {
    throw new Error((data && data.error && data.error.error_msg) || 'VK не подтвердил отправку сообщения');
  }

  return 'sent';
}

async function runChannel(channel, orderId, operation) {
  try {
    return await operation();
  } catch (error) {
    console.error(`[notifications] ${channel}, order ${orderId}: ${error.message}`);
    return 'failed';
  }
}

async function notifyOrderStatus(orderId, status) {
  const report = emptyReport();

  try {
    if (!Object.prototype.hasOwnProperty.call(STATUS_TEXTS, status)) {
      console.warn(`[notifications] Unknown order status: ${status}`);
      return report;
    }

    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!order) {
      console.warn(`[notifications] Order not found: ${orderId}`);
      return report;
    }

    const user = order.user_id === null || order.user_id === undefined
      ? null
      : db.prepare('SELECT * FROM users WHERE id = ?').get(order.user_id);
    if (!user) {
      console.warn(`[notifications] Order ${orderId} has no linked user`);
      return report;
    }

    const settings = loadSettings();
    const text = buildStatusText(order, status);
    const [sms, telegram, vk] = await Promise.all([
      runChannel('sms', orderId, () => sendSms(order, user, settings, text)),
      runChannel('telegram', orderId, () => sendTelegram(user, settings, text)),
      runChannel('vk', orderId, () => sendVk(user, settings, text))
    ]);

    return { sms, telegram, vk };
  } catch (error) {
    console.error(`[notifications] order ${orderId}: ${error.message}`);
    return { sms: 'failed', telegram: 'failed', vk: 'failed' };
  }
}

function notifyNewOrder(orderId) {
  return notifyOrderStatus(orderId, 'new');
}

function getNotificationLinks(userId) {
  const links = { telegram: null, vk: null };
  if (userId === null || userId === undefined) return links;

  const settings = loadSettings();
  if (settings.telegram_bot_username) {
    const username = settings.telegram_bot_username.replace(/^@/, '');
    if (username) {
      const start = encodeURIComponent(`user_${userId}`);
      links.telegram = `https://t.me/${encodeURIComponent(username)}?start=${start}`;
    }
  }
  if (settings.vk_group_url) links.vk = settings.vk_group_url;

  return links;
}

module.exports = {
  notifyOrderStatus,
  notifyNewOrder,
  getNotificationLinks
};
