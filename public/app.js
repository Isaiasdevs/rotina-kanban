
const COLUMNS = [
  { id: 'open', label: 'Aberto' },
  { id: 'in_progress', label: 'Em atendimento' },
  { id: 'waiting_approval', label: 'Aguardando aprovação' },
  { id: 'done', label: 'Concluído' }
];

const PRIORITY_LABELS = {
  alta: { text: 'Alta', className: 'tag--high' },
  media: { text: 'Média', className: 'tag--medium' },
  baixa: { text: 'Baixa', className: 'tag--low' }
};

let tickets = [];
let draggedTicketId = null;
let isRegisterMode = false;

const boardWrapper = document.querySelector('.board-wrapper');
const boardEl = document.querySelector('.board');
const searchInput = document.getElementById('searchInput');
const priorityFilter = document.getElementById('priorityFilter');

const userEmailLabel = document.getElementById('userEmailLabel');
const logoutBtn = document.getElementById('logoutBtn');

const authDialog = document.getElementById('authDialog');
const authForm = document.getElementById('authForm');
const authTitle = document.getElementById('authTitle');
const authEmail = document.getElementById('authEmail');
const authPassword = document.getElementById('authPassword');
const authError = document.getElementById('authError');
const toggleAuthModeBtn = document.getElementById('toggleAuthModeBtn');
const authSubmitBtn = document.getElementById('authSubmitBtn');

const createDialog = document.getElementById('createTicketDialog');
const openCreateModalBtn = document.getElementById('openCreateModalBtn');
const closeCreateModalBtn = document.getElementById('closeCreateModalBtn');
const createForm = createDialog.querySelector('.dialog__form');

function showAuthError(msg) {
  authError.textContent = msg;
  authError.hidden = false;
}

function clearAuthError() {
  authError.textContent = '';
  authError.hidden = true;
}

function setAuthMode(register) {
  isRegisterMode = register;
  clearAuthError();
  authTitle.textContent = register ? 'Criar conta' : 'Entrar';
  authSubmitBtn.textContent = register ? 'Cadastrar' : 'Entrar';
  toggleAuthModeBtn.textContent = register ? 'Já tenho conta' : 'Criar conta';
  authPassword.autocomplete = register ? 'new-password' : 'current-password';
}

function setAuthenticatedUi(user) {
  if (user) {
    userEmailLabel.textContent = user.email;
    userEmailLabel.hidden = false;
    logoutBtn.hidden = false;
    openCreateModalBtn.hidden = false;
    boardWrapper.hidden = false;
    if (authDialog.open) authDialog.close();
  } else {
    tickets = [];
    boardEl.innerHTML = '';
    userEmailLabel.textContent = '';
    userEmailLabel.hidden = true;
    logoutBtn.hidden = true;
    openCreateModalBtn.hidden = true;
    boardWrapper.hidden = true;
    setAuthMode(false);
    if (!authDialog.open) authDialog.showModal();
  }
}

async function checkSession() {
  const res = await fetch('/api/auth/me');
  if (!res.ok) {
    setAuthenticatedUi(null);
    return false;
  }
  const user = await res.json();
  setAuthenticatedUi(user);
  return true;
}

async function fetchTickets() {
  const res = await fetch('/api/tickets');
  if (res.status === 401) {
    setAuthenticatedUi(null);
    return;
  }
  if (!res.ok) throw new Error('Falha ao carregar tickets');
  tickets = await res.json();
  renderBoard();
}

async function createTicketApi(payload) {
  const res = await fetch('/api/tickets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Erro ao criar ticket');
  }

  return res.json();
}

async function updateTicketStatusApi(id, status) {
  const res = await fetch(`/api/tickets/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status })
  });

  if (!res.ok) throw new Error('Erro ao mover ticket');
}

function matchesFilters(ticket) {
  const query = searchInput.value.trim().toLowerCase();
  const priority = priorityFilter.value;

  const matchesPriority = priority === 'all' || ticket.priority === priority;
  const matchesQuery =
    !query ||
    ticket.id.toLowerCase().includes(query) ||
    ticket.title.toLowerCase().includes(query);

  return matchesPriority && matchesQuery;
}

function createCardElement(ticket) {
  const card = document.createElement('div');
  card.className = 'card';
  card.tabIndex = 0;
  card.draggable = true;
  card.dataset.ticketId = ticket.id;

  const top = document.createElement('div');
  top.className = 'card__top';

  const code = document.createElement('span');
  code.className = 'card__code';
  code.textContent = ticket.id;

  const prioMeta = PRIORITY_LABELS[ticket.priority] || PRIORITY_LABELS.media;
  const tag = document.createElement('span');
  tag.className = `tag ${prioMeta.className}`;
  tag.textContent = prioMeta.text;

  top.append(code, tag);

  const title = document.createElement('h3');
  title.className = 'card__title';
  title.textContent = ticket.title;

  const meta = document.createElement('div');
  meta.className = 'card__meta';

  const checklist = Array.isArray(ticket.checklist) ? ticket.checklist : [];
  const notes = Array.isArray(ticket.notes) ? ticket.notes : [];

  const doneCount = checklist.filter((item) => item.done).length;
  const checklistEl = document.createElement('span');
  checklistEl.className = 'card__checklist';
  checklistEl.textContent = `☑ ${doneCount}/${checklist.length}`;

  const notesEl = document.createElement('span');
  notesEl.className = 'card__worklog';
  notesEl.textContent = `${notes.length} notas`;

  meta.append(checklistEl, notesEl);
  card.append(top, title, meta);

  card.addEventListener('dragstart', () => {
    draggedTicketId = ticket.id;
    card.classList.add('is-dragging');
  });

  card.addEventListener('dragend', () => {
    draggedTicketId = null;
    card.classList.remove('is-dragging');
  });

  return card;
}

function renderBoard() {
  boardEl.innerHTML = '';

  for (const col of COLUMNS) {
    const colTickets = tickets.filter(
      (t) => t.status === col.id && matchesFilters(t)
    );

    const columnEl = document.createElement('article');
    columnEl.className = 'column';
    columnEl.dataset.status = col.id;

    const header = document.createElement('header');
    header.className = 'column__header';

    const h2 = document.createElement('h2');
    h2.className = 'column__title';
    h2.textContent = col.label;

    const count = document.createElement('span');
    count.className = 'column__count';
    count.dataset.count = '';
    count.textContent = String(colTickets.length);

    header.append(h2, count);

    const cardsContainer = document.createElement('div');
    cardsContainer.className = 'column__cards';

    columnEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      columnEl.classList.add('is-drop-target');
    });

    columnEl.addEventListener('dragleave', () => {
      columnEl.classList.remove('is-drop-target');
    });

    columnEl.addEventListener('drop', (e) => {
      e.preventDefault();
      columnEl.classList.remove('is-drop-target');
      if (!draggedTicketId) return;

      const target = tickets.find((t) => t.id === draggedTicketId);
      if (!target || target.status === col.id) return;

      const previousStatus = target.status;
      target.status = col.id;
      renderBoard();

      updateTicketStatusApi(target.id, col.id).catch(() => {
        target.status = previousStatus;
        renderBoard();
      });
    });

    for (const ticket of colTickets) {
      cardsContainer.appendChild(createCardElement(ticket));
    }

    columnEl.append(header, cardsContainer);
    boardEl.appendChild(columnEl);
  }
}

toggleAuthModeBtn.addEventListener('click', () => {
  setAuthMode(!isRegisterMode);
});

authForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearAuthError();

  const endpoint = isRegisterMode ? '/api/auth/register' : '/api/auth/login';
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: authEmail.value.trim(),
      password: authPassword.value
    })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    showAuthError(data.error || 'Falha na autenticação.');
    return;
  }

  authForm.reset();
  setAuthenticatedUi(data);
  await fetchTickets();
});

logoutBtn.addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  setAuthenticatedUi(null);
});

openCreateModalBtn.addEventListener('click', () => {
  createDialog.showModal();
});

closeCreateModalBtn.addEventListener('click', () => {
  createDialog.close();
});

createForm.addEventListener('submit', async (e) => {
  e.preventDefault();

  const titleInput = createForm.querySelector('input[type="text"]');
  const prioritySelect = createForm.querySelector('select');
  const checklistTextarea = createForm.querySelector('textarea');

  const title = titleInput.value.trim();
  if (!title) return;

  const checklistLines = checklistTextarea.value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  try {
    const created = await createTicketApi({
      title,
      priority: prioritySelect.value,
      checklist: checklistLines
    });

    tickets.unshift(created);
    renderBoard();

    createForm.reset();
    createDialog.close();
  } catch (err) {
    alert(err.message);
  }
});

searchInput.addEventListener('input', renderBoard);
priorityFilter.addEventListener('change', renderBoard);

(async () => {
  const ok = await checkSession();
  if (ok) {
    await fetchTickets();
  }
})().catch((err) => {
  console.error(err);
  alert('Não foi possível iniciar o aplicativo.');
});