
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const DB_FILE = path.join(ROOT, 'data', 'rotina-kanban.sqlite');
const BACKUP_FILE = path.join(ROOT, 'data', 'rotina-kanban.sqlite.bak-test');
const PORT = 3199;
const BASE_URL = `http://127.0.0.1:${PORT}`;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForServer(timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE_URL}/api/auth/me`);
      if (res.status === 401 || res.status === 200) return;
    } catch {
      // ainda subindo
    }
    await sleep(150);
  }
  throw new Error('Servidor de teste não respondeu a tempo.');
}

function createClient() {
  let cookie = '';
  return {
    async request(method, route, body) {
      const headers = {};
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (cookie) headers.Cookie = cookie;

      const res = await fetch(`${BASE_URL}${route}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined
      });

      const setCookie = res.headers.get('set-cookie');
      if (setCookie) {
        const firstPart = setCookie.split(';')[0];
        if (firstPart.includes('Max-Age=0')) {
          cookie = '';
        } else {
          cookie = firstPart;
        }
      }

      const data = await res.json().catch(() => ({}));
      return { status: res.status, data };
    }
  };
}

async function main() {
  const hadDb = fs.existsSync(DB_FILE);
  if (hadDb) {
    fs.copyFileSync(DB_FILE, BACKUP_FILE);
    fs.unlinkSync(DB_FILE);
  }

  const server = spawn(process.execPath, ['src/server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let stderr = '';
  server.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });

  try {
    await waitForServer();

    // 1. Rotas protegidas exigem sessão (401)
    const anon = createClient();
    const unauth = await anon.request('GET', '/api/tickets');
    assert.equal(unauth.status, 401);

    // 2. Cadastro + sessão do usuário A
    const userA = createClient();
    const stamp = Date.now();
    const emailA = `gerente.a.${stamp}@empresa.local`;
    const regA = await userA.request('POST', '/api/auth/register', {
      email: emailA,
      password: 'Password123!'
    });
    assert.equal(regA.status, 201);

    const meA = await userA.request('GET', '/api/auth/me');
    assert.equal(meA.status, 200);
    assert.equal(meA.data.email, emailA);

    // 3. Criação concorrente sem duplicar TKT-xxx
    const parallel = await Promise.all([
      userA.request('POST', '/api/tickets', { title: 'Paralelo 1', priority: 'alta' }),
      userA.request('POST', '/api/tickets', { title: 'Paralelo 2', priority: 'media' }),
      userA.request('POST', '/api/tickets', { title: 'Paralelo 3', priority: 'baixa' })
    ]);
    for (const r of parallel) assert.equal(r.status, 201);
    const ids = parallel.map((r) => r.data.id);
    assert.equal(new Set(ids).size, 3, 'IDs paralelos devem ser distintos');

    // 4. Checklist, nota, arquivo (?archived=1) e exclusão
    const targetId = ids[0];
    const addCheck = await userA.request('POST', `/api/tickets/${targetId}/checklist`, {
      text: 'Validar backup'
    });
    assert.equal(addCheck.status, 201);

    const addNote = await userA.request('POST', `/api/tickets/${targetId}/notes`, {
      note: 'Executado em teste'
    });
    assert.equal(addNote.status, 201);

    const archiveRes = await userA.request('POST', `/api/tickets/${targetId}/archive`);
    assert.equal(archiveRes.status, 200);
    assert.ok(archiveRes.data.archivedAt);

    const activeList = await userA.request('GET', '/api/tickets');
    assert.equal(activeList.status, 200);
    assert.ok(!activeList.data.some((t) => t.id === targetId));

    const archivedList = await userA.request('GET', '/api/tickets?archived=1');
    assert.equal(archivedList.status, 200);
    assert.ok(archivedList.data.some((t) => t.id === targetId));

    // 5. Isolamento entre usuários (usuário B não acessa ticket de A)
    const userB = createClient();
    const regB = await userB.request('POST', '/api/auth/register', {
      email: `gerente.b.${stamp}@empresa.local`,
      password: 'Password123!'
    });
    assert.equal(regB.status, 201);

    const leakGet = await userB.request('GET', `/api/tickets/${targetId}`);
    assert.equal(leakGet.status, 404);

    const leakDelete = await userB.request('DELETE', `/api/tickets/${targetId}`);
    assert.equal(leakDelete.status, 404);

    // 6. Exclusão definitiva pelo dono + logout
    const delA = await userA.request('DELETE', `/api/tickets/${targetId}`);
    assert.equal(delA.status, 200);

    const logoutA = await userA.request('POST', '/api/auth/logout');
    assert.equal(logoutA.status, 200);

    const afterLogout = await userA.request('GET', '/api/tickets');
    assert.equal(afterLogout.status, 401);

    console.log('Todos os testes de API passaram.');
  } finally {
    server.kill('SIGTERM');
    await sleep(300);

    if (hadDb) {
      if (fs.existsSync(DB_FILE)) fs.unlinkSync(DB_FILE);
      fs.copyFileSync(BACKUP_FILE, DB_FILE);
      fs.unlinkSync(BACKUP_FILE);
    }
    if (stderr.trim()) {
      console.error('stderr do servidor:', stderr.trim());
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});