const COLUMNS = [
  { id: 'open', title: 'Aberto' },
  { id: 'in_progress', title: 'Em atendimento' },
  { id: 'waiting_approval', title: 'Aguardando aprovação' },
  { id: 'done', title: 'Concluído' }
];

const PRIORITY_META = {
  alta: { label: 'Alta', className: 'tag--high' },
  media: { label: 'Média', className: 'tag--medium' },
  baixa: { label: 'Baixa', className: 'tag--low' }
};

const STATUS_LABELS = {
  open: 'Aberto',
  in_progress: 'Em atendimento',
  waiting_approval: 'Aguardando aprovação',
  done: 'Concluído'
};

const state = {
  user: null,
  tickets: [],
  search: '',
  priority: 'all',
  includeArchived: false,
  draggedId: null,
  suppressClickUntil: 0,
  authMode: 'login',
  activeTicket: null
};

// Elementos principais
const boardWrapper = document.querySelector('.board-wrapper');
const boardEl = document.querySelector('.board');
const searchInput = document.getElementById('searchInput');
const priorityFilter = document.getElementById('priorityFilter');
const archivedToggleWrap = document.getElementById('archivedToggleWrap');
const toggleArchived = document.getElementById('toggleArchived');
const openCreateModalBtn = document.getElementById('openCreateModalBtn');
const userEmailLabel = document.getElementById('userEmailLabel');
const logoutBtn = document.getElementById('logoutBtn');

// Dialog de criação
const createDialog = document.getElementById('createTicketDialog');
const createForm = createDialog.querySelector('.dialog__form');
const closeCreateModalBtn = document.getElementById('closeCreateModalBtn');
const createTitleInput = document.getElementById('createTitleInput');
const createRequesterInput = document.getElementById('createRequesterInput');
const createDueDateInput = document.getElementById('createDueDateInput');
const createPrioritySelect = document.getElementById('createPrioritySelect');
const createDescriptionInput = document.getElementById('createDescriptionInput');
const createChecklistInput = document.getElementById('createChecklistInput');

// Dialog de autenticação
const authDialog = document.getElementById('authDialog');
const authForm = document.getElementById('authForm');
const authTitle = document.getElementById('authTitle');
const authEmail = document.getElementById('authEmail');
const authPassword = document.getElementById('authPassword');
const authError = document.getElementById('authError');
const toggleAuthModeBtn = document.getElementById('toggleAuthModeBtn');
const authSubmitBtn = document.getElementById('authSubmitBtn');

// Modal de detalhes
const detailDialog = document.getElementById('ticketDetailDialog');
const modalTicketCode = document.getElementById('modalTicketCode');
const modalArchivedBadge = document.getElementById('modalArchivedBadge');
const btnArchiveTicket = document.getElementById('btnArchiveTicket');
const btnDeleteTicket = document.getElementById('btnDeleteTicket');
const btnCloseDetailModal = document.getElementById('btnCloseDetailModal');
const ticketDetailForm = document.getElementById('ticketDetailForm');
const detailTitle = document.getElementById('detailTitle');
const detailRequester = document.getElementById('detailRequester');
const detailCreatedAt = document.getElementById('detailCreatedAt');
const detailDueDate = document.getElementById('detailDueDate');
const detailPriority = document.getElementById('detailPriority');
const detailStatus = document.getElementById('detailStatus');
const detailDescription = document.getElementById('detailDescription');
const detailFeedback = document.getElementById('detailFeedback');
const checklistForm = document.getElementById('checklistForm');
const checklistInput = document.getElementById('checklistInput');
const checklistProgress = document.getElementById('checklistProgress');
const checklistList = document.getElementById('checklistList');
const noteForm = document.getElementById('noteForm');
const noteInput = document.getElementById('noteInput');
const notesList = document.getElementById('notesList');

// Dialog de confirmação de exclusão
const confirmDeleteDialog = document.getElementById('confirmDeleteDialog');
const btnCancelDelete = document.getElementById('btnCancelDelete');
const btnConfirmDelete = document.getElementById('btnConfirmDelete');

async function apiRequest(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    ...options
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || 'Erro na requisição.');
    error.status = response.status;
    throw error;
  }
  return data;
}

function formatDateTime(value) {
  if (!value) return '—';
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short'
  });
}

function formatDateOnly(value) {
  if (!value) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value;
}

function setFeedback(message, isError = false) {
  detailFeedback.textContent = message;
  detailFeedback.classList.toggle('is-error', isError);
}

function setAuthMode(mode) {
  state.authMode = mode;
  const isRegister = mode === 'register';
  authTitle.textContent = isRegister ? 'Criar conta' : 'Entrar';
  authSubmitBtn.textContent = isRegister ? 'Cadastrar' : 'Entrar';
  toggleAuthModeBtn.textContent = isRegister ? 'Já tenho conta' : 'Criar conta';
  authPassword.autocomplete = isRegister ? 'new-password' : 'current-password';
  authError.hidden = true;
  authError.textContent = '';
}

function syncSessionUi() {
  const authenticated = Boolean(state.user);
  boardWrapper.hidden = !authenticated;
  openCreateModalBtn.hidden = !authenticated;
  archivedToggleWrap.hidden = !authenticated;
  logoutBtn.hidden = !authenticated;
  userEmailLabel.hidden = !authenticated;

  if (authenticated) {
    userEmailLabel.textContent = state.user.email;
    if (authDialog.open) authDialog.close();
  } else {
    userEmailLabel.textContent = '';
    state.tickets = [];
    state.activeTicket = null;
    boardEl.innerHTML = '';
    if (!authDialog.open) authDialog.showModal();
  }
}

function getFilteredTickets() {
  const term = state.search.trim().toLowerCase();
  return state.tickets.filter((ticket) => {
    const matchesPriority = state.priority === 'all' || ticket.priority === state.priority;
    const matchesTerm =
      !term ||
      ticket.id.toLowerCase().includes(term) ||
      ticket.title.toLowerCase().includes(term) ||
      (ticket.requester || '').toLowerCase().includes(term);
    return matchesPriority && matchesTerm;
  });
}

function createCardElement(ticket) {
  const card = document.createElement('article');
  card.className = 'card';
  if (ticket.archivedAt) card.classList.add('is-archived');
  card.draggable = true;
  card.tabIndex = 0;
  card.dataset.id = ticket.id;

  const prio = PRIORITY_META[ticket.priority] || PRIORITY_META.media;
  const checklist = Array.isArray(ticket.checklist) ? ticket.checklist : [];
  const notes = Array.isArray(ticket.notes) ? ticket.notes : [];
  const doneCount = checklist.filter((item) => item.done).length;

  const top = document.createElement('div');
  top.className = 'card__top';

  const code = document.createElement('span');
  code.className = 'card__code';
  code.textContent = ticket.id;

  const tag = document.createElement('span');
  tag.className = `tag ${prio.className}`;
  tag.textContent = prio.label;

  top.append(code, tag);

  const title = document.createElement('h3');
  title.className = 'card__title';
  title.textContent = ticket.title;

  const meta = document.createElement('div');
  meta.className = 'card__meta';

  const checksSpan = document.createElement('span');
  checksSpan.textContent = `☑ ${doneCount}/${checklist.length}`;

  const notesSpan = document.createElement('span');
  notesSpan.textContent = `${notes.length} notas`;

  meta.append(checksSpan, notesSpan);

  if (ticket.dueDate) {
    const dueSpan = document.createElement('span');
    dueSpan.textContent = `Prazo ${formatDateOnly(ticket.dueDate)}`;
    meta.appendChild(dueSpan);
  }

  if (ticket.archivedAt) {
    const archSpan = document.createElement('span');
    archSpan.textContent = 'Arquivado';
    meta.appendChild(archSpan);
  }

  card.append(top, title, meta);

  card.addEventListener('dragstart', () => {
    state.draggedId = ticket.id;
    state.suppressClickUntil = Date.now() + 250;
    card.classList.add('is-dragging');
  });

  card.addEventListener('dragend', () => {
    state.draggedId = null;
    state.suppressClickUntil = Date.now() + 250;
    card.classList.remove('is-dragging');
  });

  card.addEventListener('click', () => {
    if (Date.now() < state.suppressClickUntil) return;
    openTicketDetail(ticket.id);
  });

  card.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openTicketDetail(ticket.id);
    }
  });

  return card;
}

function renderBoard() {
  const filtered = getFilteredTickets();
  boardEl.innerHTML = '';

  for (const col of COLUMNS) {
    const colTickets = filtered.filter((t) => t.status === col.id);

    const column = document.createElement('section');
    column.className = 'column';
    column.dataset.status = col.id;

    const header = document.createElement('header');
    header.className = 'column__header';

    const title = document.createElement('h2');
    title.className = 'column__title';
    title.textContent = col.title;

    const count = document.createElement('span');
    count.className = 'column__count';
    count.textContent = String(colTickets.length);

    header.append(title, count);

    const cardsWrap = document.createElement('div');
    cardsWrap.className = 'column__cards';

    for (const ticket of colTickets) {
      cardsWrap.appendChild(createCardElement(ticket));
    }

    column.addEventListener('dragover', (event) => {
      event.preventDefault();
      column.classList.add('is-drop-target');
    });

    column.addEventListener('dragleave', (event) => {
      if (!column.contains(event.relatedTarget)) {
        column.classList.remove('is-drop-target');
      }
    });

    column.addEventListener('drop', async (event) => {
      event.preventDefault();
      column.classList.remove('is-drop-target');
      const ticketId = state.draggedId;
      if (!ticketId) return;
      await moveTicket(ticketId, col.id);
    });

    column.append(header, cardsWrap);
    boardEl.appendChild(column);
  }
}

async function loadTickets() {
  const query = state.includeArchived ? '?archived=1' : '';
  state.tickets = await apiRequest(`/api/tickets${query}`);
  renderBoard();
}

function upsertTicketInState(ticket) {
  const idx = state.tickets.findIndex((t) => t.id === ticket.id);
  if (!state.includeArchived && ticket.archivedAt) {
    if (idx !== -1) state.tickets.splice(idx, 1);
  } else if (idx === -1) {
    state.tickets.unshift(ticket);
  } else {
    state.tickets[idx] = ticket;
  }
  renderBoard();
}

async function moveTicket(ticketId, nextStatus) {
  const ticket = state.tickets.find((t) => t.id === ticketId);
  if (!ticket || ticket.status === nextStatus) return;

  const previousStatus = ticket.status;
  ticket.status = nextStatus;
  renderBoard();

  try {
    await apiRequest(`/api/tickets/${encodeURIComponent(ticketId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: nextStatus })
    });
    if (state.activeTicket && state.activeTicket.id === ticketId) {
      await openTicketDetail(ticketId, false);
    }
  } catch (err) {
    ticket.status = previousStatus;
    renderBoard();
    alert(err.message || 'Não foi possível mover o ticket.');
  }
}

function renderChecklist(ticket) {
  const items = Array.isArray(ticket.checklist) ? ticket.checklist : [];
  const doneCount = items.filter((item) => item.done).length;
  checklistProgress.textContent = `${doneCount}/${items.length}`;
  checklistList.innerHTML = '';

  if (items.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'note-entry note-entry--system';
    empty.textContent = 'Nenhuma subtarefa cadastrada.';
    checklistList.appendChild(empty);
    return;
  }

  for (const item of items) {
    const li = document.createElement('li');
    li.className = 'checklist-item';
    if (item.done) li.classList.add('is-done');

    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = Boolean(item.done);

    const span = document.createElement('span');
    span.textContent = item.text;

    checkbox.addEventListener('change', async () => {
      try {
        await apiRequest(
          `/api/tickets/${encodeURIComponent(ticket.id)}/checklist/${encodeURIComponent(item.id)}`,
          {
            method: 'PATCH',
            body: JSON.stringify({ done: checkbox.checked })
          }
        );
        await openTicketDetail(ticket.id, false);
        await loadTickets();
      } catch (err) {
        checkbox.checked = !checkbox.checked;
        setFeedback(err.message || 'Erro ao atualizar subtarefa.', true);
      }
    });

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'checklist-item__remove';
    removeBtn.setAttribute('aria-label', `Remover subtarefa ${item.text}`);
    removeBtn.textContent = '✕';

    removeBtn.addEventListener('click', async () => {
      try {
        await apiRequest(
          `/api/tickets/${encodeURIComponent(ticket.id)}/checklist/${encodeURIComponent(item.id)}`,
          { method: 'DELETE' }
        );
        await openTicketDetail(ticket.id, false);
        await loadTickets();
      } catch (err) {
        setFeedback(err.message || 'Erro ao remover subtarefa.', true);
      }
    });

    label.append(checkbox, span);
    li.append(label, removeBtn);
    checklistList.appendChild(li);
  }
}

function renderNotes(ticket) {
  const notes = Array.isArray(ticket.notes) ? ticket.notes : [];
  notesList.innerHTML = '';

  if (notes.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'note-entry note-entry--system';
    empty.textContent = 'Nenhuma ação ou comentário registrado ainda.';
    notesList.appendChild(empty);
    return;
  }

  for (const row of notes) {
    const entry = typeof row === 'string' ? { kind: 'comment', note: row, createdAt: '' } : row;
    const li = document.createElement('li');
    li.className = 'note-entry';
    if (entry.kind === 'system') li.classList.add('note-entry--system');

    const meta = document.createElement('div');
    meta.className = 'note-entry__meta';
    const label = entry.kind === 'system' ? 'Sistema' : 'Ação / Comentário';
    meta.textContent = entry.createdAt ? `${label} • ${formatDateTime(entry.createdAt)}` : label;

    const text = document.createElement('p');
    text.className = 'note-entry__text';
    text.textContent = entry.note;

    li.append(meta, text);
    notesList.appendChild(li);
  }
}

function fillDetailModal(ticket) {
  state.activeTicket = ticket;
  modalTicketCode.textContent = ticket.id;
  modalArchivedBadge.hidden = !ticket.archivedAt;
  btnArchiveTicket.textContent = ticket.archivedAt ? 'Restaurar' : 'Arquivar';

  detailTitle.value = ticket.title || '';
  detailRequester.value = ticket.requester || '';
  detailCreatedAt.value = formatDateTime(ticket.createdAt);
  detailDueDate.value = ticket.dueDate || '';
  detailPriority.value = ticket.priority || 'media';
  detailStatus.value = ticket.status || 'open';
  detailDescription.value = ticket.description || '';

  renderChecklist(ticket);
  renderNotes(ticket);
}

async function openTicketDetail(ticketId, showDialog = true) {
  try {
    const ticket = await apiRequest(`/api/tickets/${encodeURIComponent(ticketId)}`);
    setFeedback('');
    fillDetailModal(ticket);
    if (showDialog && !detailDialog.open) {
      detailDialog.showModal();
    }
  } catch (err) {
    alert(err.message || 'Não foi possível carregar os detalhes do ticket.');
  }
}

// Eventos de autenticação
toggleAuthModeBtn.addEventListener('click', () => {
  setAuthMode(state.authMode === 'login' ? 'register' : 'login');
});

authForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  authError.hidden = true;

  const endpoint = state.authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
  try {
    const user = await apiRequest(endpoint, {
      method: 'POST',
      body: JSON.stringify({
        email: authEmail.value.trim(),
        password: authPassword.value
      })
    });
    state.user = user;
    authForm.reset();
    syncSessionUi();
    await loadTickets();
  } catch (err) {
    authError.textContent = err.message || 'Falha na autenticação.';
    authError.hidden = false;
  }
});

logoutBtn.addEventListener('click', async () => {
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
  } finally {
    state.user = null;
    if (detailDialog.open) detailDialog.close();
    syncSessionUi();
  }
});

// Eventos do quadro e filtros
searchInput.addEventListener('input', (event) => {
  state.search = event.target.value;
  renderBoard();
});

priorityFilter.addEventListener('change', (event) => {
  state.priority = event.target.value;
  renderBoard();
});

toggleArchived.addEventListener('change', async (event) => {
  state.includeArchived = event.target.checked;
  await loadTickets();
});

// Criação de ticket
openCreateModalBtn.addEventListener('click', () => {
  createDialog.showModal();
});

closeCreateModalBtn.addEventListener('click', () => {
  createDialog.close();
});

createForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const title = createTitleInput.value.trim();
  if (!title) return;

  const checklist = createChecklistInput.value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  try {
    const created = await apiRequest('/api/tickets', {
      method: 'POST',
      body: JSON.stringify({
        title,
        requester: createRequesterInput.value.trim(),
        dueDate: createDueDateInput.value || null,
        priority: createPrioritySelect.value,
        description: createDescriptionInput.value.trim(),
        checklist
      })
    });
    createForm.reset();
    createDialog.close();
    upsertTicketInState(created);
  } catch (err) {
    alert(err.message || 'Não foi possível criar o ticket.');
  }
});

// Modal de detalhes: salvar alterações
ticketDetailForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!state.activeTicket) return;

  const ticketId = state.activeTicket.id;
  try {
    const updated = await apiRequest(`/api/tickets/${encodeURIComponent(ticketId)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        title: detailTitle.value.trim(),
        requester: detailRequester.value.trim(),
        dueDate: detailDueDate.value || null,
        priority: detailPriority.value,
        status: detailStatus.value,
        description: detailDescription.value.trim()
      })
    });
    fillDetailModal(updated);
    upsertTicketInState(updated);
    setFeedback('Alterações salvas.');
  } catch (err) {
    setFeedback(err.message || 'Erro ao salvar alterações.', true);
  }
});

// Checklist
checklistForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!state.activeTicket) return;

  const text = checklistInput.value.trim();
  if (!text) return;

  try {
    await apiRequest(`/api/tickets/${encodeURIComponent(state.activeTicket.id)}/checklist`, {
      method: 'POST',
      body: JSON.stringify({ text })
    });
    checklistInput.value = '';
    await openTicketDetail(state.activeTicket.id, false);
    await loadTickets();
  } catch (err) {
    setFeedback(err.message || 'Erro ao adicionar subtarefa.', true);
  }
});

// Ações tomadas / Comentários
noteForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!state.activeTicket) return;

  const note = noteInput.value.trim();
  if (!note) return;

  try {
    await apiRequest(`/api/tickets/${encodeURIComponent(state.activeTicket.id)}/notes`, {
      method: 'POST',
      body: JSON.stringify({ note })
    });
    noteInput.value = '';
    await openTicketDetail(state.activeTicket.id, false);
    await loadTickets();
  } catch (err) {
    setFeedback(err.message || 'Erro ao registrar ação.', true);
  }
});

// Arquivar / Restaurar
btnArchiveTicket.addEventListener('click', async () => {
  if (!state.activeTicket) return;
  const ticketId = state.activeTicket.id;

  try {
    const updated = await apiRequest(`/api/tickets/${encodeURIComponent(ticketId)}/archive`, {
      method: 'POST'
    });
    fillDetailModal(updated);
    upsertTicketInState(updated);
    setFeedback(updated.archivedAt ? 'Ticket arquivado.' : 'Ticket restaurado.');
  } catch (err) {
    setFeedback(err.message || 'Erro ao arquivar/restaurar ticket.', true);
  }
});

// Excluir com confirmação
btnDeleteTicket.addEventListener('click', () => {
  if (!state.activeTicket) return;
  confirmDeleteDialog.showModal();
});

btnCancelDelete.addEventListener('click', () => {
  confirmDeleteDialog.close();
});

btnConfirmDelete.addEventListener('click', async () => {
  if (!state.activeTicket) return;
  const ticketId = state.activeTicket.id;

  try {
    await apiRequest(`/api/tickets/${encodeURIComponent(ticketId)}`, { method: 'DELETE' });
    confirmDeleteDialog.close();
    detailDialog.close();
    state.activeTicket = null;
    state.tickets = state.tickets.filter((t) => t.id !== ticketId);
    renderBoard();
  } catch (err) {
    confirmDeleteDialog.close();
    setFeedback(err.message || 'Erro ao excluir ticket.', true);
  }
});

btnCloseDetailModal.addEventListener('click', () => {
  detailDialog.close();
});

detailDialog.addEventListener('cancel', (event) => {
  if (confirmDeleteDialog.open) {
    event.preventDefault();
    confirmDeleteDialog.close();
  }
});

// Inicialização
(async function bootstrap() {
  setAuthMode('login');
  try {
    state.user = await apiRequest('/api/auth/me');
    syncSessionUi();
    await loadTickets();
  } catch {
    state.user = null;
    syncSessionUi();
  }
})();