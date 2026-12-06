const fs = require('fs');
const path = require('path');

const src = path.join(__dirname, 'data', 'smolroll.db');
const backupDir = path.join(__dirname, 'backups');

function backup() {
  // При удалённой БД (Turso/libSQL) локального файла с данными нет — бэкапить нечего.
  if (process.env.DATABASE_URL || process.env.LIBSQL_URL) {
    console.log('[BACKUP] Remote database in use, skipping local backup');
    return;
  }
  if (!fs.existsSync(src)) {
    console.log('[BACKUP] Source DB not found, skipping');
    return;
  }
  if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(backupDir, `smolroll_${timestamp}.db`);
  try {
    fs.copyFileSync(src, dest);
    console.log('[BACKUP] Created:', dest);
  } catch (e) {
    console.error('[BACKUP] Error:', e.message);
  }
}

module.exports = { backup };

if (require.main === module) {
  backup();
}
