'use strict';

// Gerenciamento de usuarios (somente global_admin).
// A permissao e conferida no servidor; aqui so se evita mostrar a tela a quem nao pode.

const $ = (id) => document.getElementById(id);

const loading = $('loading');
const content = $('content');
const message = $('message');
const retry = $('retry');
const rows = $('rows');
const emptyBox = $('empty');
const limitedBox = $('limited');
const search = $('search');

// Apoio local de carregamento da tabela (esta tela nao carrega common.js).
function setTableBusy(wrap, on) {
  if (!wrap) return;
  wrap.classList.toggle('is-loading', Boolean(on));
  if (on) wrap.setAttribute('aria-busy', 'true');
  else wrap.removeAttribute('aria-busy');
}

function skeletonRows(tbody, columns, rows = 5) {
  if (!tbody) return;
  const cells = Array.from({ length: columns }, (_, index) =>
    `<td><span class="skeleton ${index === 0 ? 'sk-title' : 'sk-sub'}"></span></td>`).join('');
  tbody.innerHTML = Array.from({ length: rows }, () => `<tr class="skeleton-tr">${cells}</tr>`).join('');
}

const ROLE_LABEL = { global_admin: 'Administrador Global', user: 'Usuário' };
const MEMBER_ROLE_LABEL = { admin: 'Administrador', player: 'Jogador' };
const STATUS_LABEL = { active: 'Ativo', blocked: 'Bloqueado' };

let me = null;
let users = [];
let supermarkets = [];
let editingId = null;
let passwordId = null;
let redirecting = false;
let starting = null;
let searchTimer = null;

class ApiError extends Error {
  constructor(text, status) {
    super(text);
    this.status = status;
  }
}

function goToLogin(reason) {
  if (redirecting) return;
  redirecting = true;
  Shell.reset();
  location.replace(reason ? `/?motivo=${encodeURIComponent(reason)}` : '/');
}

async function api(path, method, body) {
  const options = { method, credentials: 'same-origin', headers: {}, cache: 'no-store' };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  let res;
  try {
    res = await fetch(path, options);
  } catch (err) {
    throw new ApiError('Sem conexão com o servidor.', 0);
  }

  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    goToLogin(data.reason);
    throw new ApiError('Sessão encerrada.', 401);
  }
  if (!res.ok) throw new ApiError(data.error || 'Falha na operação.', res.status);
  return data;
}

function showMessage(text, ok) {
  message.textContent = text;
  message.classList.toggle('ok', Boolean(ok));
  message.hidden = false;
}

function hideMessage() {
  message.hidden = true;
  message.textContent = '';
}

function setBox(box, text, ok) {
  box.textContent = text || '';
  box.classList.toggle('ok', Boolean(ok));
  box.hidden = !text;
}

function button(label, className, onClick) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = className;
  el.textContent = label;
  el.addEventListener('click', onClick);
  return el;
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function findUser(id) {
  return users.find((user) => user.id === id) || null;
}

function cell(text, className) {
  const td = document.createElement('td');
  if (className) td.className = className;
  if (text !== undefined) td.textContent = text;
  return td;
}

function buildRow(user) {
  const tr = document.createElement('tr');
  const isSelf = me && user.id === me.id;

  const name = cell(user.username);
  name.className = 'strong';
  if (isSelf) {
    const you = document.createElement('span');
    you.className = 'tag';
    you.textContent = ' (você)';
    name.append(you);
  }

  const status = document.createElement('td');
  const badge = document.createElement('span');
  badge.className = `badge ${user.status === 'blocked' ? 'blocked' : 'active'}`;
  badge.textContent = STATUS_LABEL[user.status] || user.status;
  status.append(badge);

  const parts = document.createElement('td');
  if (!user.supermarkets.length) {
    parts.textContent = '-';
    parts.className = 'meta-cell';
  } else {
    const wrap = document.createElement('div');
    wrap.className = 'chips';
    for (const sm of user.supermarkets.slice(0, 3)) {
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.textContent = `${sm.name} · ${MEMBER_ROLE_LABEL[sm.role] || sm.role}`;
      wrap.append(chip);
    }
    if (user.supermarkets.length > 3) {
      const more = document.createElement('span');
      more.className = 'chip more';
      more.textContent = `+${user.supermarkets.length - 3}`;
      wrap.append(more);
    }
    parts.append(wrap);
  }

  const actions = document.createElement('td');
  const tools = document.createElement('div');
  tools.className = 'row-tools';
  tools.append(button('Editar', 'ghost small', () => openEdit(user.id)));
  tools.append(button('Senha', 'ghost small', () => openPassword(user.id)));

  if (user.status === 'blocked') {
    tools.append(button('Desbloquear', 'ghost small', () => setBlocked(user, false)));
  } else {
    const block = button('Bloquear', 'ghost small danger', () => setBlocked(user, true));
    if (isSelf) {
      block.disabled = true;
      block.title = 'Você não pode bloquear a sua própria conta.';
    }
    tools.append(block);
  }
  actions.append(tools);

  tr.append(
    name,
    cell(ROLE_LABEL[user.role] || user.role),
    status,
    cell(formatDate(user.createdAt)),
    parts,
    actions
  );
  return tr;
}

function render() {
  rows.textContent = '';
  for (const user of users) rows.append(buildRow(user));
  emptyBox.hidden = users.length > 0;
}

let userRequest = 0;
async function loadUsers() {
  const q = search.value.trim();
  const current = ++userRequest;
  setTableBusy($('table-wrap'), true);
  let data;
  try {
    data = await api(`/api/users${q ? `?q=${encodeURIComponent(q)}` : ''}`, 'GET');
  } finally {
    if (current === userRequest) setTableBusy($('table-wrap'), false);
  }
  if (current !== userRequest) return;
  users = data.users || [];
  limitedBox.hidden = !data.limited;
  render();
  if (editingId && $('edit-dialog').open) renderEdit();
}

async function setBlocked(user, block) {
  hideMessage();
  if (block) {
    const ok = window.confirm(
      `Bloquear "${user.username}"? Ele perde o acesso e as sessões abertas são encerradas.`
    );
    if (!ok) return;
  }

  try {
    await api('/api/users', 'POST', { action: block ? 'block' : 'unblock', id: user.id });
    await loadUsers();
    showMessage(block ? `Usuário "${user.username}" bloqueado.` : `Usuário "${user.username}" desbloqueado.`, true);
  } catch (err) {
    if (err.status !== 401) showMessage(err.message);
  }
}

// ---------- Novo usuario ----------

const newDialog = $('new-dialog');
const newForm = $('new-form');
const newMessage = $('new-message');
const newSave = $('new-save');
const nUsername = $('n-username');
const nPassword = $('n-password');

$('new-user').addEventListener('click', () => {
  newForm.reset();
  setBox(newMessage, '');
  newDialog.showModal();
  nUsername.focus();
});
$('new-cancel').addEventListener('click', () => newDialog.close());

newForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  setBox(newMessage, '');
  Shell.busy(newSave, true, 'Criando...');
  try {
    const data = await api('/api/users', 'POST', {
      action: 'create',
      username: nUsername.value.trim(),
      password: nPassword.value
    });
    newDialog.close();
    newForm.reset();
    search.value = '';
    try { sessionStorage.removeItem('sms.usersSearch'); } catch (err) { /* opcional */ }
    if (window.Bipe) Bipe.play('add');
    await loadUsers();
    showMessage(`Usuário "${data.user.username}" criado. Vincule-o às partidas.`, true);
    openEdit(data.user.id);
  } catch (err) {
    if (err.status !== 401) {
      if (window.Bipe) Bipe.play('erro');
      setBox(newMessage, err.message);
    }
  } finally {
    Shell.busy(newSave, false);
  }
});

// ---------- Editar e vincular a partidas ----------

const editDialog = $('edit-dialog');
const editForm = $('edit-form');
const editMessage = $('edit-message');
const eUsername = $('e-username');
const eMembers = $('e-members');
const eSupermarket = $('e-supermarket');
const eRole = $('e-role');
const eAdd = $('e-add');
const eSave = $('e-save');

function renderEdit() {
  const user = findUser(editingId);
  if (!user) return;

  $('e-subtitle').textContent =
    `${ROLE_LABEL[user.role] || user.role} · criado em ${formatDate(user.createdAt)}`;

  eMembers.textContent = '';
  if (!user.supermarkets.length) {
    const item = document.createElement('li');
    item.className = 'meta';
    item.textContent = 'Nenhuma partida vinculada.';
    eMembers.append(item);
  }

  for (const sm of user.supermarkets) {
    const item = document.createElement('li');

    const label = document.createElement('span');
    label.textContent = sm.name;
    if (sm.status === 'closed') {
      const closed = document.createElement('span');
      closed.className = 'tag';
      closed.textContent = ' (encerrada)';
      label.append(closed);
    }
    item.append(label);

    if (sm.status === 'closed') {
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = MEMBER_ROLE_LABEL[sm.role] || sm.role;
      item.append(tag);
    } else {
      const select = document.createElement('select');
      select.className = 'role-select';
      select.setAttribute('aria-label', `Papel em ${sm.name}`);
      for (const [value, text] of Object.entries(MEMBER_ROLE_LABEL)) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = text;
        select.append(option);
      }
      select.value = sm.role;
      select.addEventListener('change', () => memberAction(user, sm, 'set_role', select.value));
      item.append(select);
      item.append(button('Remover', 'ghost small danger', () => memberAction(user, sm, 'remove')));
    }

    eMembers.append(item);
  }

  // Partidas disponiveis para vincular: nao encerradas e ainda sem vinculo.
  const linked = new Set(user.supermarkets.map((sm) => sm.id));
  const available = supermarkets.filter((sm) => sm.status !== 'closed' && !linked.has(sm.id));

  eSupermarket.textContent = '';
  for (const sm of available) {
    const option = document.createElement('option');
    option.value = sm.id;
    option.textContent = sm.name;
    eSupermarket.append(option);
  }
  if (!available.length) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'Nenhuma partida disponível';
    eSupermarket.append(option);
  }
  eSupermarket.disabled = !available.length;
  eAdd.disabled = !available.length;
}

async function openEdit(id) {
  const user = findUser(id);
  if (!user) return;

  editingId = id;
  setBox(editMessage, '');
  eUsername.value = user.username;
  eRole.value = 'player';
  $('e-title').textContent = `Editar ${user.username}`;

  try {
    const data = await api('/api/supermarkets', 'GET');
    supermarkets = data.supermarkets || [];
  } catch (err) {
    if (err.status === 401) return;
    setBox(editMessage, err.message);
  }

  renderEdit();
  if (!editDialog.open) editDialog.showModal();
  eUsername.focus();
}

async function memberAction(user, sm, action, role) {
  setBox(editMessage, '');
  try {
    await api('/api/supermarkets/members', 'POST', {
      id: sm.id,
      action,
      username: user.username,
      role
    });
    await loadUsers();
  } catch (err) {
    if (err.status === 401) return;
    setBox(editMessage, err.message);
    await loadUsers().catch(() => {});
  }
}

eAdd.addEventListener('click', async () => {
  const user = findUser(editingId);
  if (!user || !eSupermarket.value) return;

  eAdd.disabled = true;
  setBox(editMessage, '');
  try {
    await api('/api/supermarkets/members', 'POST', {
      id: eSupermarket.value,
      action: 'add',
      username: user.username,
      role: eRole.value
    });
    await loadUsers();
  } catch (err) {
    if (err.status !== 401) setBox(editMessage, err.message);
  } finally {
    renderEdit();
  }
});

editForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const user = findUser(editingId);
  if (!user) return;

  const username = eUsername.value.trim();
  if (username.toLowerCase() === user.username) {
    setBox(editMessage, 'O nome não mudou.');
    return;
  }

  Shell.busy(eSave, true, 'Salvando...');
  setBox(editMessage, '');
  try {
    await api('/api/users', 'POST', { action: 'update', id: user.id, username });
    await loadUsers();
    const fresh = findUser(editingId);
    if (fresh) {
      eUsername.value = fresh.username;
      $('e-title').textContent = `Editar ${fresh.username}`;
    }
    Shell.markClean(editDialog);
    setBox(editMessage, 'Nome atualizado.', true);
  } catch (err) {
    if (err.status !== 401) setBox(editMessage, err.message);
  } finally {
    Shell.busy(eSave, false);
  }
});

$('e-close').addEventListener('click', () => editDialog.close());
editDialog.addEventListener('close', () => {
  editingId = null;
});

// ---------- Redefinir senha ----------

const passDialog = $('pass-dialog');
const passForm = $('pass-form');
const passMessage = $('pass-message');
const passSave = $('pass-save');
const pPassword = $('p-password');

function openPassword(id) {
  const user = findUser(id);
  if (!user) return;

  passwordId = id;
  passForm.reset();
  setBox(passMessage, '');
  $('p-subtitle').textContent = `Usuário: ${user.username}`;
  $('p-note').textContent = me && user.id === me.id
    ? 'Você continua conectado depois de trocar a sua senha.'
    : 'As sessões abertas desse usuário serão encerradas.';
  passDialog.showModal();
  pPassword.focus();
}

$('pass-cancel').addEventListener('click', () => passDialog.close());

passForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const user = findUser(passwordId);
  if (!user) return;

  setBox(passMessage, '');
  Shell.busy(passSave, true, 'Salvando...');
  try {
    await api('/api/users', 'POST', {
      action: 'reset_password',
      id: user.id,
      password: pPassword.value
    });
    passDialog.close();
    passForm.reset();
    showMessage(`Senha de "${user.username}" redefinida.`, true);
  } catch (err) {
    if (err.status !== 401) setBox(passMessage, err.message);
  } finally {
    Shell.busy(passSave, false);
  }
});

// ---------- Pesquisa ----------

search.addEventListener('input', () => {
  clearTimeout(searchTimer);
  try { sessionStorage.setItem('sms.usersSearch', search.value); } catch (err) { /* opcional */ }
  searchTimer = setTimeout(() => {
    hideMessage();
    loadUsers().catch((err) => {
      if (err.status !== 401) showMessage(err.message);
    });
  }, 250);
});
search.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') event.preventDefault();
});

// ---------- Sessao e inicio ----------

async function runStart() {
  loading.hidden = false;
  content.hidden = true;
  hideMessage();
  retry.hidden = true;

  let res;
  try {
    res = await fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' });
  } catch (err) {
    loading.hidden = true;
    showMessage('Sem conexão com o servidor.');
    retry.hidden = false;
    return;
  }

  if (res.status === 401) {
    const data = await res.json().catch(() => ({}));
    goToLogin(data.reason);
    return;
  }
  if (!res.ok) {
    loading.hidden = true;
    showMessage(`Não foi possível verificar a sessão (HTTP ${res.status}).`);
    retry.hidden = false;
    return;
  }

  const data = await res.json().catch(() => ({}));
  if (!data.user) {
    loading.hidden = true;
    showMessage('Resposta inválida do servidor.');
    retry.hidden = false;
    return;
  }

  me = data.user;
  Shell.setUser(me);
  Shell.refreshCurrent();

  // O servidor e quem decide; aqui so se evita mostrar a tela a quem nao pode.
  if (me.role !== 'global_admin') {
    Shell.drop('/usuarios.html');
    location.replace('/supermercados.html');
    return;
  }

  try { search.value = sessionStorage.getItem('sms.usersSearch') || ''; } catch (err) { /* opcional */ }
  skeletonRows(rows, 6, 6);
  loading.hidden = true;
  content.hidden = false;

  try {
    await loadUsers();
  } catch (err) {
    if (err.status !== 401) showMessage(err.message);
  }
}

function start() {
  if (starting) return starting;
  starting = runStart().finally(() => {
    starting = null;
  });
  return starting;
}

retry.addEventListener('click', () => {
  start().catch(() => showMessage('Falha inesperada ao carregar a tela.'));
});


start().catch(() => showMessage('Falha inesperada ao carregar a tela.'));
