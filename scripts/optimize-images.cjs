const fs = require('fs');
const path = require('path');
const db = require('../db');
const sharp = require('sharp');

const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const UPLOADS_DIR = path.join(PUBLIC_DIR, 'uploads');
const FETCH_TIMEOUT_MS = 20_000;
const MAX_DOWNLOAD_BYTES = 15 * 1024 * 1024;
const WEBP_QUALITY = 80;

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function isRemoteUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function normalizeLocalName(value) {
  let name = clean(value).replace(/\\/g, '/').replace(/^\/+/, '');
  if (name.startsWith('public/')) name = name.slice('public/'.length);
  return name;
}

function resolveLocalPath(value) {
  const localName = normalizeLocalName(value);
  if (!localName) throw new Error('Пустой путь к локальному изображению');

  const absolutePath = path.resolve(PUBLIC_DIR, localName);
  const relativePath = path.relative(PUBLIC_DIR, absolutePath);
  if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
    throw new Error(`Локальный путь вне public: ${value}`);
  }
  return absolutePath;
}

async function fileExists(filePath) {
  try {
    return (await fs.promises.stat(filePath)).isFile();
  } catch {
    return false;
  }
}

async function downloadImage(url) {
  if (typeof fetch !== 'function') {
    throw new Error('Глобальный fetch недоступен; требуется Node.js 20+');
  }

  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        Accept: 'image/avif,image/webp,image/*,*/*;q=0.8',
        'User-Agent': 'SmolRollImageOptimizer/1.0'
      }
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
    }

    const contentLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(contentLength) && contentLength > MAX_DOWNLOAD_BYTES) {
      if (response.body) await response.body.cancel().catch(() => {});
      throw new Error(`Размер ответа превышает ${MAX_DOWNLOAD_BYTES} байт`);
    }
    if (!response.body) throw new Error('Удалённый сервер вернул пустой ответ');

    const reader = response.body.getReader();
    const chunks = [];
    let totalBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      totalBytes += value.byteLength;
      if (totalBytes > MAX_DOWNLOAD_BYTES) {
        await reader.cancel();
        throw new Error(`Скачиваемый файл превышает ${MAX_DOWNLOAD_BYTES} байт`);
      }
      chunks.push(Buffer.from(value));
    }

    if (totalBytes === 0) throw new Error('Скачан пустой файл');
    return Buffer.concat(chunks, totalBytes);
  } catch (error) {
    if (timedOut) {
      throw new Error(`Таймаут скачивания ${FETCH_TIMEOUT_MS} мс: ${url}`);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function readSource(item) {
  const imageLocal = clean(item.image_local);
  const imageUrl = clean(item.image_url);
  const remoteUrl = isRemoteUrl(imageUrl) ? imageUrl : null;

  if (imageLocal) {
    try {
      const localPath = resolveLocalPath(imageLocal);
      return await fs.promises.readFile(localPath);
    } catch (error) {
      if (!remoteUrl) {
        throw new Error(`Не удалось прочитать ${imageLocal}: ${error.message}`);
      }
      console.warn(`[WARN] id=${item.id}: ${error.message}; используется image_url`);
    }
  }

  if (remoteUrl) return downloadImage(remoteUrl);

  // Поддержка локального пути, сохранённого только в image_url.
  if (!imageLocal && imageUrl && !/^https?:\/\//i.test(imageUrl)) {
    try {
      return await fs.promises.readFile(resolveLocalPath(imageUrl));
    } catch (error) {
      throw new Error(`Не удалось прочитать ${imageUrl}: ${error.message}`);
    }
  }

  throw new Error('Нет поддерживаемого локального или http(s) изображения');
}

function ensureImageSrcsetColumn() {
  const columns = db.prepare('PRAGMA table_info(menu_items)').all();
  if (!columns.some(column => column.name === 'image_srcset')) {
    db.exec('ALTER TABLE menu_items ADD COLUMN image_srcset TEXT');
  }
}

async function processItem(item, updateStatement) {
  const mainName = `uploads/dish-${item.id}.webp`;
  const thumbName = `uploads/dish-${item.id}-480.webp`;
  const srcset = `${thumbName} 480w, ${mainName} 960w`;
  const mainPath = path.join(UPLOADS_DIR, `dish-${item.id}.webp`);
  const thumbPath = path.join(UPLOADS_DIR, `dish-${item.id}-480.webp`);

  const alreadyOptimized =
    normalizeLocalName(item.image_local) === mainName &&
    clean(item.image_srcset) === srcset &&
    await fileExists(mainPath) &&
    await fileExists(thumbPath);

  if (alreadyOptimized) return 'skipped';

  const input = await readSource(item);
  const [mainImage, thumbnail] = await Promise.all([
    sharp(input)
      .rotate()
      .resize({ width: 960, withoutEnlargement: true })
      .webp({ quality: WEBP_QUALITY })
      .toBuffer(),
    sharp(input)
      .rotate()
      .resize({ width: 480, withoutEnlargement: true })
      .webp({ quality: WEBP_QUALITY })
      .toBuffer()
  ]);

  await Promise.all([
    fs.promises.writeFile(mainPath, mainImage),
    fs.promises.writeFile(thumbPath, thumbnail)
  ]);

  updateStatement.run(mainName, srcset, item.id);
  return 'success';
}

async function main() {
  const stats = { success: 0, failed: 0, skipped: 0 };

  try {
    ensureImageSrcsetColumn();
    await fs.promises.mkdir(UPLOADS_DIR, { recursive: true });

    const items = db.prepare(`
      SELECT id, name, image_url, image_local, image_srcset
      FROM menu_items
      WHERE NULLIF(TRIM(image_url), '') IS NOT NULL
         OR NULLIF(TRIM(image_local), '') IS NOT NULL
      ORDER BY id
    `).all();
    const updateStatement = db.prepare(`
      UPDATE menu_items
      SET image_local = ?, image_srcset = ?
      WHERE id = ?
    `);

    for (const item of items) {
      try {
        const result = await processItem(item, updateStatement);
        stats[result] += 1;
        if (result === 'success') {
          console.log(`[OK] id=${item.id} ${item.name || ''}`.trimEnd());
        } else {
          console.log(`[SKIP] id=${item.id}: уже оптимизировано`);
        }
      } catch (error) {
        stats.failed += 1;
        console.error(`[FAIL] id=${item.id} ${item.name || ''}: ${error.message}`.trimEnd());
      }
    }

    console.log(`Итог: ${JSON.stringify(stats)}`);
    if (stats.failed > 0) process.exitCode = 1;
  } finally {
    db.close();
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(`Критическая ошибка: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
