
require('dotenv').config();
const crypto = require('crypto');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const bcrypt = require('bcrypt');
const { openDb, runAsync, allAsync, initDb } = require('./db');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const COOKIE_NAME = 'rk_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 dias

const ALLOWED_PRIORITIES = new Set(['baixa', 'media', 'alta']);
const ALLOWED_STATUSES = new Set(['open', 'in_progress', 'waiting_approval', 'done']);

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function normalizeText(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function normalizeDueDate(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !DATE_REGEX.test(value.trim())) return undefined;
  return value.trim();
}

function formatTicket(ticket, checklistRows = [], noteRows = []) {
  return {
    id: ticket.id,
    title: ticket.title,
    description: ticket.description || '',
    requester: ticket.requester || '',
    priority: ticket.priority,
    status: ticket.status,
    dueDate: ticket.due_date || null,
    archivedAt: ticket.archived_at || null,
    createdAt: ticket.created_at,
    checklist: checklistRows.map((item) => ({
      id: item.id,
      text: item.text,
      done: Boolean(item.done)
    })),
    notes: noteRows.map((row) => ({
      id: row.id,
      kind: row.kind || 'comment',
      note: row.note,
      createdAt: row.created_at
    }))
  };
}

app.use(helmet());
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

function parseCookies(req) {
  const header = req.headers.cookie || '';
  return header.split(';').reduce((acc, part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return acc;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    acc[key] = val;
    return acc;
  }, {});
}

function setSessionCookie(res, token) {
  const isProd = process.env.NODE_ENV === 'production';
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
  ];
  if (isProd) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

async function requireAuth(req, res, next) {
  const cookies = parseCookies(req);
  const token = cookies[COOKIE_NAME];
  if (!token) return res.status(401).json({ error: 'Não autenticado.' });

  const db = openDb();
  try {
    const rows = await allAsync(
      db,
      `SELECT s.user_id, u.email
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND datetime(s.expires_at) > datetime('now')`,
      [token]
    );
    if (rows.length === 0) return res.status(401).json({ error: 'Sessão inválida ou expirada.' });
    req.user = { id: rows[0].user_id, email: rows[0].email };
    next();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao validar sessão.' });
  } finally {
    db.close();
  }
}

app.post('/api/auth/register', async (req, res) => {
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';

  if (!email.includes('@') || email.length > 120) {
    return res.status(400).json({ error: 'E-mail inválido.' });
  }
  if (password.length < 8 || password.length > 128) {
    return res.status(400).json({ error: 'Senha deve ter entre 8 e 128 caracteres.' });
  }

  const db = openDb();
  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const created = await runAsync(
      db,
      'INSERT INTO users (email, password_hash) VALUES (?, ?)',
      [email, passwordHash]
    );

    const userId = created.lastID;
    // Seed inicial exclusivo do novo utilizador
    await runAsync(
      db,
      `INSERT INTO tickets (id, user_id, title, priority, status)
       VALUES ('TKT-001', ?, 'Revisar logs de deploy da manhã', 'alta', 'open')`,
      [userId]
    );
    await runAsync(
      db,
      `INSERT INTO tickets (id, user_id, title, priority, status)
       VALUES ('TKT-002', ?, 'Ajustar consulta SQL do relatório', 'media', 'in_progress')`,
      [userId]
    );

    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    await runAsync(
      db,
      'INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)',
      [token, userId, expiresAt]
    );

    setSessionCookie(res, token);
    res.status(201).json({ id: userId, email });
  } catch (err) {
    if (err && err.code === 'SQLITE_CONSTRAINT') {
      return res.status(409).json({ error: 'E-mail já cadastrado.' });
    }
    console.error(err);
    res.status(500).json({ error: 'Erro ao cadastrar.' });
  } finally {
    db.close();
  }
});

app.post('/api/auth/login', async (req, res) => {
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';

  const db = openDb();
  try {
    const rows = await allAsync(db, 'SELECT id, email, password_hash FROM users WHERE email = ?', [email]);
    if (rows.length === 0) return res.status(401).json({ error: 'Credenciais inválidas.' });

    const user = rows[0];
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.status(401).json({ error: 'Credenciais inválidas.' });

    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    await runAsync(
      db,
      'INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)',
      [token, user.id, expiresAt]
    );

    setSessionCookie(res, token);
    res.json({ id: user.id, email: user.email });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao autenticar.' });
  } finally {
    db.close();
  }
});

app.post('/api/auth/logout', requireAuth, async (req, res) => {
  const token = parseCookies(req)[COOKIE_NAME];
  const db = openDb();
  try {
    await runAsync(db, 'DELETE FROM sessions WHERE token = ?', [token]);
    clearSessionCookie(res);
    res.json({ ok: true });
  } finally {
    db.close();
  }
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json(req.user);
});

async function getNextTicketId(db, userId) {
  const rows = await allAsync(db, 'SELECT id FROM tickets WHERE user_id = ?', [userId]);
  const maxNum = rows.reduce((acc, row) => {
    const match = /^TKT-(\d+)$/.exec(row.id);
    return match ? Math.max(acc, Number(match[1])) : acc;
  }, 0);
  return `TKT-${String(maxNum + 1).padStart(3, '0')}`;
}

app.get('/api/tickets', requireAuth, async (req, res) => {
  const db = openDb();
  try {
    const tickets = await allAsync(
      db,
      'SELECT * FROM tickets WHERE user_id = ? ORDER BY created_at DESC, id DESC',
      [req.user.id]
    );
    const checklistRows = await allAsync(
      db,
      'SELECT * FROM ticket_checklist WHERE user_id = ? ORDER BY id ASC',
      [req.user.id]
    );
    const noteRows = await allAsync(
      db,
      'SELECT * FROM ticket_notes WHERE user_id = ? ORDER BY id ASC',
      [req.user.id]
    );

    const checklistByTicket = new Map();
    for (const item of checklistRows) {
      if (!checklistByTicket.has(item.ticket_id)) checklistByTicket.set(item.ticket_id, []);
      checklistByTicket.get(item.ticket_id).push({ id: item.id, text: item.text, done: Boolean(item.done) });
    }

    const notesByTicket = new Map();
    for (const row of noteRows) {
      if (!notesByTicket.has(row.ticket_id)) notesByTicket.set(row.ticket_id, []);
      notesByTicket.get(row.ticket_id).push(row.note);
    }

    res.json(
      tickets.map((t) => ({
        id: t.id,
        title: t.title,
        priority: t.priority,
        status: t.status,
        createdAt: t.created_at,
        checklist: checklistByTicket.get(t.id) || [],
        notes: notesByTicket.get(t.id) || []
      }))
    );
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao buscar tickets.' });
  } finally {
    db.close();
  }
});

app.post('/api/tickets', requireAuth, async (req, res) => {
  const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
  const priority = req.body.priority;
  const checklist = Array.isArray(req.body.checklist) ? req.body.checklist : [];

  if (!title || title.length > 160) {
    return res.status(400).json({ error: 'Título inválido (1 a 160 caracteres).' });
  }
  if (!ALLOWED_PRIORITIES.has(priority)) {
    return res.status(400).json({ error: 'Prioridade inválida.' });
  }

  const db = openDb();
  try {
    const id = await getNextTicketId(db, req.user.id);
    await runAsync(
      db,
      'INSERT INTO tickets (id, user_id, title, priority, status) VALUES (?, ?, ?, ?, ?)',
      [id, req.user.id, title, priority, 'open']
    );

    const cleanChecklist = checklist
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean)
      .slice(0, 50);

    for (const text of cleanChecklist) {
      await runAsync(
        db,
        'INSERT INTO ticket_checklist (user_id, ticket_id, text, done) VALUES (?, ?, ?, 0)',
        [req.user.id, id, text]
      );
    }

    await runAsync(
      db,
      'INSERT INTO ticket_notes (user_id, ticket_id, note) VALUES (?, ?, ?)',
      [req.user.id, id, 'Ticket criado.']
    );

    res.status(201).json({
      id,
      title,
      priority,
      status: 'open',
      checklist: cleanChecklist.map((text) => ({ text, done: false })),
      notes: ['Ticket criado.']
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao criar ticket.' });
  } finally {
    db.close();
  }
});

app.patch('/api/tickets/:id/status', requireAuth, async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;
  if (!ALLOWED_STATUSES.has(status)) return res.status(400).json({ error: 'Status inválido.' });

  const db = openDb();
  try {
    const result = await runAsync(
      db,
      'UPDATE tickets SET status = ? WHERE id = ? AND user_id = ?',
      [status, id, req.user.id]
    );
    if (result.changes === 0) return res.status(404).json({ error: 'Ticket não encontrado.' });
    res.json({ id, status });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao atualizar status.' });
  } finally {
    db.close();
  }
});

initDb()
  .then(() => {
    app.listen(PORT, () => console.log(`Servidor rodando em http://localhost:${PORT}`));
  })
  .catch((err) => {
    console.error('Falha ao inicializar banco:', err);
    process.exit(1);
  });