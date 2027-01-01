require('dotenv').config();
const { Pool } = require('pg');

const DATABASE_URL = process.env.DATABASE_URL;

if (!DATABASE_URL) {
  throw new Error('DATABASE_URL não configurada no ambiente.');
}

function shouldUseSsl() {
  const flag = String(process.env.DATABASE_SSL || '').toLowerCase();
  if (flag === 'true' || flag === '1' || flag === 'require') return true;
  if (flag === 'false' || flag === '0') return false;
  return process.env.NODE_ENV === 'production';
}

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: shouldUseSsl() ? { rejectUnauthorized: false } : false,
});

function query(sql, params = []) {
  return pool.query(sql, params);
}

async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      // ignora erro secundário de rollback
    }
    throw err;
  } finally {
    client.release();
  }
}

async function initDb() {
  await query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL
    )
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS tickets (
      id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      requester TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL CHECK (priority IN ('baixa', 'media', 'alta')),
      status TEXT NOT NULL CHECK (status IN ('open', 'in_progress', 'waiting_approval', 'done')),
      due_date TEXT,
      archived_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  // Migrações incrementais seguras caso o schema já exista
  await query(`ALTER TABLE tickets ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT ''`);
  await query(`ALTER TABLE tickets ADD COLUMN IF NOT EXISTS requester TEXT NOT NULL DEFAULT ''`);
  await query(`ALTER TABLE tickets ADD COLUMN IF NOT EXISTS due_date TEXT`);
  await query(`ALTER TABLE tickets ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ`);

  await query(`
    CREATE TABLE IF NOT EXISTS ticket_sequences (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      last_number INTEGER NOT NULL DEFAULT 0
    )
  `);

  await query(`
    INSERT INTO ticket_sequences (user_id, last_number)
    SELECT
      user_id,
      COALESCE(MAX(SUBSTRING(id FROM 5)::INTEGER), 0)
    FROM tickets
    WHERE id ~ '^TKT-[0-9]+$'
    GROUP BY user_id
    ON CONFLICT (user_id) DO NOTHING
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS ticket_checklist (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL,
      ticket_id TEXT NOT NULL,
      text TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      FOREIGN KEY (user_id, ticket_id) REFERENCES tickets(user_id, id) ON DELETE CASCADE
    )
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS ticket_notes (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL,
      ticket_id TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'comment',
      note TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      FOREIGN KEY (user_id, ticket_id) REFERENCES tickets(user_id, id) ON DELETE CASCADE
    )
  `);

  await query(`ALTER TABLE ticket_checklist ADD COLUMN IF NOT EXISTS position INTEGER NOT NULL DEFAULT 0`);
  await query(`ALTER TABLE ticket_checklist ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`);
  await query(`ALTER TABLE ticket_notes ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'comment'`);

  await query(`
    CREATE INDEX IF NOT EXISTS idx_tickets_user_archived
      ON tickets(user_id, archived_at)
  `);

  await query(`
    CREATE INDEX IF NOT EXISTS idx_checklist_ticket
      ON ticket_checklist(user_id, ticket_id)
  `);

  await query(`
    CREATE INDEX IF NOT EXISTS idx_notes_ticket
      ON ticket_notes(user_id, ticket_id)
  `);
}

async function closeDb() {
  await pool.end();
}

module.exports = {
  pool,
  query,
  withTransaction,
  initDb,
  closeDb,
};