// Хранилище сессий в той же БД, что и остальные данные.
// Нужно, чтобы вход админа/кухни/курьера не слетал при перезапуске или засыпании инстанса
// (стандартный MemoryStore живёт только в памяти процесса).
const session = require('express-session');

class DatabaseSessionStore extends session.Store {
  constructor(db) {
    super();
    this.db = db;
    this.ensureTable();
  }

  ensureTable() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        sid TEXT PRIMARY KEY,
        sess TEXT NOT NULL,
        expires INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires);
    `);
  }

  get(sid, callback) {
    try {
      const row = this.db.prepare('SELECT sess, expires FROM sessions WHERE sid = ?').get(sid);
      if (!row) return callback(null, null);
      if (row.expires && row.expires < Date.now()) {
        this.destroy(sid, () => callback(null, null));
        return;
      }
      callback(null, JSON.parse(row.sess));
    } catch (err) {
      callback(err);
    }
  }

  set(sid, sess, callback) {
    try {
      const expires = sess && sess.cookie && sess.cookie.expires
        ? new Date(sess.cookie.expires).getTime()
        : Date.now() + 24 * 60 * 60 * 1000;
      this.db.prepare(
        'INSERT OR REPLACE INTO sessions (sid, sess, expires) VALUES (?, ?, ?)'
      ).run(sid, JSON.stringify(sess), expires);
      if (callback) callback(null);
    } catch (err) {
      if (callback) callback(err);
    }
  }

  touch(sid, sess, callback) {
    this.set(sid, sess, callback);
  }

  destroy(sid, callback) {
    try {
      this.db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
      if (callback) callback(null);
    } catch (err) {
      if (callback) callback(err);
    }
  }

  // Периодически чистим протухшие сессии
  cleanup() {
    try {
      this.db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
    } catch (err) {
      console.error('[sessions] cleanup error:', err.message);
    }
  }
}

module.exports = DatabaseSessionStore;
