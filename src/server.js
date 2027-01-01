require('dotenv').config();
const crypto = require('crypto');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const bcrypt = require('bcrypt');
const { query, withTransaction, initDb, closeDb } = require('./db');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const COOKIE_NAME = 'rk_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 dias

const ALLOWED_PRIORITIES = new Set(['baixa', 'media', 'alta']);
const ALLOWED_STATUSES = new Set(['open', 'in_progress', 'waiting_approval', 'done']);
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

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

async function requireAuth(req, res, next) {
  const cookies = parseCookies(req);
  const token = cookies[COOKIE_NAME];
  if (!token) return res.status(401).json({ error: 'Não autenticado.' });

  try {
    const { rows } = await query(
      `SELECT s.user_id, u.email
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = $1 AND s.expires_at > NOW()`,
      [token]
    );
    if (rows.length === 0) return res.status(401).json({ error: 'Sessão inválida ou expirada.' });
    req.user = { id: rows[0].user_id, email: rows[0].email };
    next();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao validar sessão.' });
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

  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    const token = crypto.randomBytes(32).toString('hex');

    const userId = await withTransaction(async (client) => {
      const created = await client.query(
        'INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id',
        [email, passwordHash]
      );
      const id = created.rows[0].id;

      // Seed inicial exclusivo do novo utilizador
      await client.query(
        `INSERT INTO tickets (id, user_id, title, priority, status)
         VALUES ('TKT-001', $1, 'Revisar logs de deploy da manhã', 'alta', 'open')`,
        [id]
      );
      await client.query(
        `INSERT INTO tickets (id, user_id, title, priority, status)
         VALUES ('TKT-002', $1, 'Ajustar consulta SQL do relatório', 'media', 'in_progress')`,
        [id]
      );
      await client.query(
        `INSERT INTO ticket_sequences (user_id, last_number)
         VALUES ($1, 2)
         ON CONFLICT (user_id) DO UPDATE
           SET last_number = GREATEST(ticket_sequences.last_number, 2)`,
        [id]
      );

      await client.query(
        'INSERT INTO sessions (token, user_id, expires_at) VALUES ($1, $2, $3)',
        [token, id, expiresAt]
      );

      return id;
    });

    setSessionCookie(res, token);
    res.status(201).json({ id: userId, email });
  } catch (err) {
    if (err && err.code === '23505') {
      return res.status(409).json({ error: 'E-mail já cadastrado.' });
    }
    console.error(err);
    res.status(500).json({ error: 'Erro ao cadastrar.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';

  try {
    const { rows } = await query(
      'SELECT id, email, password_hash FROM users WHERE email = $1',
      [email]
    );
    if (rows.length === 0) return res.status(401).json({ error: 'Credenciais inválidas.' });

    const user = rows[0];
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.status(401).json({ error: 'Credenciais inválidas.' });

    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    await query(
      'INSERT INTO sessions (token, user_id, expires_at) VALUES ($1, $2, $3)',
      [token, user.id, expiresAt]
    );

    setSessionCookie(res, token);
    res.json({ id: user.id, email: user.email });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao autenticar.' });
  }
});

app.post('/api/auth/logout', requireAuth, async (req, res) => {
  const token = parseCookies(req)[COOKIE_NAME];
  try {
    await query('DELETE FROM sessions WHERE token = $1', [token]);
    clearSessionCookie(res);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao encerrar sessão.' });
  }
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json(req.user);
});

async function allocateNextTicketId(client, userId) {
  const { rows } = await client.query(
    `INSERT INTO ticket_sequences (user_id, last_number)
     VALUES ($1, 1)
     ON CONFLICT (user_id) DO UPDATE
       SET last_number = ticket_sequences.last_number + 1
     RETURNING last_number`,
    [userId]
  );

  const nextNumber = rows[0]?.last_number ?? 1;
  return `TKT-${String(nextNumber).padStart(3, '0')}`;
}

async function loadTicketBundle(userId, ticketId) {
  const ticketsRes = await query(
    'SELECT * FROM tickets WHERE id = $1 AND user_id = $2',
    [ticketId, userId]
  );
  if (ticketsRes.rows.length === 0) return null;

  const checklistRes = await query(
    'SELECT * FROM ticket_checklist WHERE ticket_id = $1 AND user_id = $2 ORDER BY position ASC, id ASC',
    [ticketId, userId]
  );
  const notesRes = await query(
    'SELECT * FROM ticket_notes WHERE ticket_id = $1 AND user_id = $2 ORDER BY id DESC',
    [ticketId, userId]
  );

  return formatTicket(ticketsRes.rows[0], checklistRes.rows, notesRes.rows);
}

app.get('/api/tickets', requireAuth, async (req, res) => {
  const includeArchived = req.query.archived === '1';
  try {
    const ticketsRes = await query(
      `SELECT * FROM tickets
       WHERE user_id = $1 ${includeArchived ? '' : 'AND archived_at IS NULL'}
       ORDER BY created_at DESC, id DESC`,
      [req.user.id]
    );
    const checklistRes = await query(
      'SELECT * FROM ticket_checklist WHERE user_id = $1 ORDER BY position ASC, id ASC',
      [req.user.id]
    );
    const notesRes = await query(
      'SELECT * FROM ticket_notes WHERE user_id = $1 ORDER BY id DESC',
      [req.user.id]
    );

    const checklistByTicket = new Map();
    for (const item of checklistRes.rows) {
      if (!checklistByTicket.has(item.ticket_id)) checklistByTicket.set(item.ticket_id, []);
      checklistByTicket.get(item.ticket_id).push(item);
    }

    const notesByTicket = new Map();
    for (const row of notesRes.rows) {
      if (!notesByTicket.has(row.ticket_id)) notesByTicket.set(row.ticket_id, []);
      notesByTicket.get(row.ticket_id).push(row);
    }

    res.json(
      ticketsRes.rows.map((t) =>
        formatTicket(t, checklistByTicket.get(t.id) || [], notesByTicket.get(t.id) || [])
      )
    );
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao buscar tickets.' });
  }
});

app.get('/api/tickets/:id', requireAuth, async (req, res) => {
  try {
    const ticket = await loadTicketBundle(req.user.id, req.params.id);
    if (!ticket) return res.status(404).json({ error: 'Ticket não encontrado.' });
    res.json(ticket);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao carregar ticket.' });
  }
});

app.post('/api/tickets', requireAuth, async (req, res) => {
  const title = normalizeText(req.body.title, 160);
  const description = normalizeText(req.body.description, 4000);
  const requester = normalizeText(req.body.requester, 120);
  const priority = req.body.priority;
  const dueDate = normalizeDueDate(req.body.dueDate);
  const checklist = Array.isArray(req.body.checklist) ? req.body.checklist : [];

  if (!title) return res.status(400).json({ error: 'Título inválido (1 a 160 caracteres).' });
  if (!ALLOWED_PRIORITIES.has(priority)) return res.status(400).json({ error: 'Prioridade inválida.' });
  if (dueDate === undefined) return res.status(400).json({ error: 'Prazo inválido (use YYYY-MM-DD).' });

  try {
    const id = await withTransaction(async (client) => {
      const ticketId = await allocateNextTicketId(client, req.user.id);
      await client.query(
        `INSERT INTO tickets (id, user_id, title, description, requester, priority, status, due_date)
         VALUES ($1, $2, $3, $4, $5, $6, 'open', $7)`,
        [ticketId, req.user.id, title, description, requester, priority, dueDate]
      );

      const cleanChecklist = checklist
        .map((item) => normalizeText(item, 240))
        .filter(Boolean)
        .slice(0, 50);

      for (let i = 0; i < cleanChecklist.length; i++) {
        await client.query(
          `INSERT INTO ticket_checklist (user_id, ticket_id, text, done, position)
           VALUES ($1, $2, $3, 0, $4)`,
          [req.user.id, ticketId, cleanChecklist[i], i]
        );
      }

      await client.query(
        `INSERT INTO ticket_notes (user_id, ticket_id, kind, note)
         VALUES ($1, $2, 'system', 'Ticket criado.')`,
        [req.user.id, ticketId]
      );

      return ticketId;
    });

    const created = await loadTicketBundle(req.user.id, id);
    res.status(201).json(created);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao criar ticket.' });
  }
});

app.patch('/api/tickets/:id', requireAuth, async (req, res) => {
  const { id } = req.params;
  try {
    const currentRes = await query(
      'SELECT * FROM tickets WHERE id = $1 AND user_id = $2',
      [id, req.user.id]
    );
    if (currentRes.rows.length === 0) return res.status(404).json({ error: 'Ticket não encontrado.' });
    const current = currentRes.rows[0];

    const title = req.body.title !== undefined ? normalizeText(req.body.title, 160) : current.title;
    const description =
      req.body.description !== undefined ? normalizeText(req.body.description, 4000) : current.description;
    const requester =
      req.body.requester !== undefined ? normalizeText(req.body.requester, 120) : current.requester;
    const priority = req.body.priority !== undefined ? req.body.priority : current.priority;
    const status = req.body.status !== undefined ? req.body.status : current.status;
    const dueDate =
      req.body.dueDate !== undefined ? normalizeDueDate(req.body.dueDate) : current.due_date;

    if (!title) return res.status(400).json({ error: 'Título inválido.' });
    if (!ALLOWED_PRIORITIES.has(priority)) return res.status(400).json({ error: 'Prioridade inválida.' });
    if (!ALLOWED_STATUSES.has(status)) return res.status(400).json({ error: 'Status inválido.' });
    if (dueDate === undefined) return res.status(400).json({ error: 'Prazo inválido (use YYYY-MM-DD).' });

    await query(
      `UPDATE tickets
       SET title = $1, description = $2, requester = $3, priority = $4, status = $5, due_date = $6
       WHERE id = $7 AND user_id = $8`,
      [title, description, requester, priority, status, dueDate, id, req.user.id]
    );

    if (status !== current.status) {
      await query(
        `INSERT INTO ticket_notes (user_id, ticket_id, kind, note)
         VALUES ($1, $2, 'system', $3)`,
        [req.user.id, id, `Status alterado de ${current.status} para ${status}.`]
      );
    }

    const updated = await loadTicketBundle(req.user.id, id);
    res.json(updated);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao atualizar ticket.' });
  }
});

app.patch('/api/tickets/:id/status', requireAuth, async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;
  if (!ALLOWED_STATUSES.has(status)) return res.status(400).json({ error: 'Status inválido.' });

  try {
    const currentRes = await query(
      'SELECT status FROM tickets WHERE id = $1 AND user_id = $2',
      [id, req.user.id]
    );
    if (currentRes.rows.length === 0) return res.status(404).json({ error: 'Ticket não encontrado.' });

    const prevStatus = currentRes.rows[0].status;
    await query(
      'UPDATE tickets SET status = $1 WHERE id = $2 AND user_id = $3',
      [status, id, req.user.id]
    );

    if (prevStatus !== status) {
      await query(
        `INSERT INTO ticket_notes (user_id, ticket_id, kind, note)
         VALUES ($1, $2, 'system', $3)`,
        [req.user.id, id, `Status alterado de ${prevStatus} para ${status}.`]
      );
    }

    res.json({ id, status });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao atualizar status.' });
  }
});

app.post('/api/tickets/:id/archive', requireAuth, async (req, res) => {
  const { id } = req.params;
  try {
    const { rows } = await query(
      'SELECT archived_at FROM tickets WHERE id = $1 AND user_id = $2',
      [id, req.user.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Ticket não encontrado.' });

    const isArchived = Boolean(rows[0].archived_at);
    const nextArchivedAt = isArchived ? null : new Date().toISOString();

    await query(
      'UPDATE tickets SET archived_at = $1 WHERE id = $2 AND user_id = $3',
      [nextArchivedAt, id, req.user.id]
    );

    await query(
      `INSERT INTO ticket_notes (user_id, ticket_id, kind, note)
       VALUES ($1, $2, 'system', $3)`,
      [req.user.id, id, isArchived ? 'Ticket restaurado do arquivo.' : 'Ticket arquivado.']
    );

    const updated = await loadTicketBundle(req.user.id, id);
    res.json(updated);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao arquivar/restaurar ticket.' });
  }
});

app.delete('/api/tickets/:id', requireAuth, async (req, res) => {
  const { id } = req.params;
  try {
    const result = await query(
      'DELETE FROM tickets WHERE id = $1 AND user_id = $2',
      [id, req.user.id]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'Ticket não encontrado.' });
    res.json({ ok: true, id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao excluir ticket.' });
  }
});

app.post('/api/tickets/:id/checklist', requireAuth, async (req, res) => {
  const { id } = req.params;
  const text = normalizeText(req.body.text, 240);
  if (!text) return res.status(400).json({ error: 'Texto da subtarefa é obrigatório.' });

  try {
    const ticketsRes = await query(
      'SELECT id FROM tickets WHERE id = $1 AND user_id = $2',
      [id, req.user.id]
    );
    if (ticketsRes.rows.length === 0) return res.status(404).json({ error: 'Ticket não encontrado.' });

    const posRes = await query(
      'SELECT COALESCE(MAX(position), -1) + 1 AS next_pos FROM ticket_checklist WHERE ticket_id = $1 AND user_id = $2',
      [id, req.user.id]
    );
    const nextPos = posRes.rows[0]?.next_pos ?? 0;

    const created = await query(
      `INSERT INTO ticket_checklist (user_id, ticket_id, text, done, position)
       VALUES ($1, $2, $3, 0, $4)
       RETURNING id`,
      [req.user.id, id, text, nextPos]
    );

    res.status(201).json({ id: created.rows[0].id, text, done: false });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao adicionar subtarefa.' });
  }
});

app.patch('/api/tickets/:id/checklist/:itemId', requireAuth, async (req, res) => {
  const { id, itemId } = req.params;
  try {
    const { rows } = await query(
      'SELECT * FROM ticket_checklist WHERE id = $1 AND ticket_id = $2 AND user_id = $3',
      [itemId, id, req.user.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Item não encontrado.' });
    const current = rows[0];

    const text = req.body.text !== undefined ? normalizeText(req.body.text, 240) : current.text;
    if (!text) return res.status(400).json({ error: 'Texto da subtarefa inválido.' });
    const done = req.body.done !== undefined ? (req.body.done ? 1 : 0) : current.done;

    await query(
      'UPDATE ticket_checklist SET text = $1, done = $2 WHERE id = $3 AND ticket_id = $4 AND user_id = $5',
      [text, done, itemId, id, req.user.id]
    );

    res.json({ id: current.id, text, done: Boolean(done) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao atualizar subtarefa.' });
  }
});

app.delete('/api/tickets/:id/checklist/:itemId', requireAuth, async (req, res) => {
  const { id, itemId } = req.params;
  try {
    const result = await query(
      'DELETE FROM ticket_checklist WHERE id = $1 AND ticket_id = $2 AND user_id = $3',
      [itemId, id, req.user.id]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'Item não encontrado.' });
    res.json({ ok: true, id: Number(itemId) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao remover subtarefa.' });
  }
});

app.post('/api/tickets/:id/notes', requireAuth, async (req, res) => {
  const { id } = req.params;
  const note = normalizeText(req.body.note, 2000);
  if (!note) return res.status(400).json({ error: 'Comentário/ação é obrigatório.' });

  try {
    const ticketsRes = await query(
      'SELECT id FROM tickets WHERE id = $1 AND user_id = $2',
      [id, req.user.id]
    );
    if (ticketsRes.rows.length === 0) return res.status(404).json({ error: 'Ticket não encontrado.' });

    const created = await query(
      `INSERT INTO ticket_notes (user_id, ticket_id, kind, note)
       VALUES ($1, $2, 'comment', $3)
       RETURNING id, kind, note, created_at`,
      [req.user.id, id, note]
    );

    const row = created.rows[0];
    res.status(201).json({
      id: row.id,
      kind: row.kind,
      note: row.note,
      createdAt: row.created_at
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao registrar ação.' });
  }
});

function setupShutdown() {
  const shutdown = async (signal) => {
    console.log(`Recebido ${signal}, encerrando...`);
    try {
      await closeDb();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

setupShutdown();

initDb()
  .then(() => {
    app.listen(PORT, '0.0.0.0', () => console.log(`Servidor rodando em http://localhost:${PORT}`));
  })
  .catch((err) => {
    console.error('Falha ao inicializar banco:', err);
    process.exit(1);
  });