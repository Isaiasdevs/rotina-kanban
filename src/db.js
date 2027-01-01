const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();

const DB_PATH = path.join(__dirname, '..', 'data', 'rotina-kanban.sqlite');

function openDb() {
  return new sqlite3.Database(DB_PATH);
}

function runAsync(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function onRun(err) {
      if (err) return reject(err);
      resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

function allAsync(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) return reject(err);
      resolve(rows);
    });
  });
}

async function ensureColumn(db, table, column, definition) {
  const cols = await allAsync(db, `PRAGMA table_info(${table})`);
  const exists = cols.some((c) => c.name === column);
  if (!exists) {
    await runAsync(db, `ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

async function initDb() {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const db = openDb();

  await runAsync(db, 'PRAGMA foreign_keys = ON;');

  await runAsync(
    db,
    `CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`
  );

  await runAsync(
    db,
    `CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`
  );

  await runAsync(
    db,
    `CREATE TABLE IF NOT EXISTS tickets (
      id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      requester TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL CHECK (priority IN ('baixa', 'media', 'alta')),
      status TEXT NOT NULL CHECK (status IN ('open', 'in_progress', 'waiting_approval', 'done')),
      due_date TEXT,
      archived_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`
  );

  // Migração segura para bancos SQLite já existentes
  await ensureColumn(db, 'tickets', 'description', "TEXT NOT NULL DEFAULT ''");
  await ensureColumn(db, 'tickets', 'requester', "TEXT NOT NULL DEFAULT ''");
  await ensureColumn(db, 'tickets', 'due_date', 'TEXT');
  await ensureColumn(db, 'tickets', 'archived_at', 'TEXT');

  await runAsync(
    db,
    `CREATE TABLE IF NOT EXISTS ticket_sequences (
      user_id INTEGER NOT NULL,
      last_number INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`
  );

  await runAsync(
    db,
    `INSERT OR IGNORE INTO ticket_sequences (user_id, last_number)
     SELECT
       user_id,
       COALESCE(MAX(CAST(SUBSTR(id, 5) AS INTEGER)), 0)
     FROM tickets
     WHERE id GLOB 'TKT-[0-9]*'
     GROUP BY user_id`
  );

  await runAsync(
    db,
    `CREATE TABLE IF NOT EXISTS ticket_checklist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      ticket_id TEXT NOT NULL,
      text TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id, ticket_id) REFERENCES tickets(user_id, id) ON DELETE CASCADE
    )`
  );

  await runAsync(
    db,
    `CREATE TABLE IF NOT EXISTS ticket_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      ticket_id TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'comment',
      note TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id, ticket_id) REFERENCES tickets(user_id, id) ON DELETE CASCADE
    )`
  );

  // Migração segura para ticket_checklist e ticket_notes já existentes
  await ensureColumn(db, 'ticket_checklist', 'position', 'INTEGER NOT NULL DEFAULT 0');
  await ensureColumn(db, 'ticket_checklist', 'created_at', 'TEXT');
  await ensureColumn(db, 'ticket_notes', 'kind', "TEXT NOT NULL DEFAULT 'comment'");

  await runAsync(
    db,
    `CREATE INDEX IF NOT EXISTS idx_tickets_user_archived
      ON tickets(user_id, archived_at)`
  );

  await runAsync(
    db,
    `CREATE INDEX IF NOT EXISTS idx_checklist_ticket
      ON ticket_checklist(user_id, ticket_id)`
  );

  await runAsync(
    db,
    `CREATE INDEX IF NOT EXISTS idx_notes_ticket
      ON ticket_notes(user_id, ticket_id)`
  );

  db.close();
}

module.exports = { openDb, runAsync, allAsync, initDb };