'use strict';

// Tela de selecao de supermercados (partidas).
// Os dados vem sempre da API privada. A permissao e conferida no servidor.

const hint = document.getElementById('hint');
const pageEyebrow = document.getElementById('page-eyebrow');
const pageTitle = document.getElementById('page-title');
const grid = document.getElementById('grid');
const emptyBox = document.getElementById('empty');
const message = document.getElementById('message');
const admin = document.getElementById('admin');
const newButton = document.getElementById('new-supermarket');

const loading = document.getElementById('loading');
const content = document.getElementById('content');
const retry = document.getElementById('retry');

const dialog = document.getElementById('form-dialog');
const form = document.getElementById('form');
const formTitle = document.getElementById('form-title');
const formSubtitle = document.getElementById('form-subtitle');
const formMessage = document.getElementById('form-message');
const formSave = document.getElementById('form-save');
const formCancel = document.getElementById('form-cancel');
const fName = document.getElementById('f-name');
const fSlug = document.getElementById('f-slug');
const fDescription = document.getElementById('f-description');
const fLogo = document.getElementById('f-logo');
const fPrimary = document.getElementById('f-primary');
const fSecondary = document.getElementById('f-secondary');
const membersBox = document.getElementById('members');
const memberList = document.getElementById('member-list');
const memberInput = document.getElementById('member-username');
const memberAdd = document.getElementById('member-add');
const memberRole = document.getElementById('member-role');

const STATUS_LABEL = { pending: 'Não iniciada', active: 'Ativa', paused: 'Pausada', closed: 'Encerrada' };

let user = null;
let supermarkets = [];
let editing = null;

// Estados da tela: checking -> authenticated | unauthenticated.
let state = 'checking';
let starting = null;
let redirecting = false;

class ApiError extends Error {
  constructor(text, status) {
    super(text);
    this.status = status;
  }
}

function setState(next) {
  state = next;
  loading.hidden = next !== 'checking';
  content.hidden = next !== 'authenticated';
}

// Leva o motivo ao login: a tela de login mostra "sessao expirada" etc.
function goToLogin(reason) {
  if (redirecting) return;
  redirecting = true;
  Shell.reset();
  state = 'unauthenticated';
  setState('unauthenticated');
  location.replace(reason ? `/?motivo=${encodeURIComponent(reason)}` : '/');
}

function showCheckingError(text) {
  setState('checking');
  loading.hidden = true;
  showMessage(text);
  retry.hidden = false;
}

async function fetchSession() {
  let res;
  try {
    res = await fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' });
  } catch (err) {
    throw new ApiError('Sem conexão com o servidor.', 0);
  }

  if (res.status === 401) {
    const data = await res.json().catch(() => ({}));
    return { user: null, reason: data.reason || 'sem_sessao' };
  }
  if (!res.ok) throw new ApiError(`Não foi possível verificar a sessão (HTTP ${res.status}).`, res.status);

  const data = await res.json().catch(() => ({}));
  if (!data.user) throw new ApiError('Resposta inválida do servidor.', 500);
  return { user: data.user, reason: 'ok' };
}

async function api(path, method, body) {
  const options = { method, credentials: 'same-origin', headers: {} };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  const res = await fetch(path, options);
  if (res.status === 401) {
    const data = await res.json().catch(() => ({}));
    goToLogin(data.reason);
    throw new ApiError('Sessão encerrada.', 401);
  }

  const data = await res.json().catch(() => ({}));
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

function initials(name) {
  return String(name || '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();
}

function button(label, className, onClick) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = className;
  el.textContent = label;
  el.addEventListener('click', onClick);
  return el;
}

function logoBox(sm, extraClass) {
  const box = document.createElement('div');
  box.className = `sm-logo ${extraClass || ''}`.trim();

  if (sm.logoUrl) {
    const img = document.createElement('img');
    img.src = sm.logoUrl;
    img.alt = '';
    img.addEventListener('error', () => {
      box.textContent = initials(sm.name);
    });
    box.append(img);
  } else {
    box.textContent = initials(sm.name);
  }

  return box;
}

function buildCard(sm) {
  const card = document.createElement('article');
  card.className = 'sm-card';
  card.style.setProperty('--p', sm.primaryColor);
  card.style.setProperty('--s', sm.secondaryColor);

  const top = document.createElement('div');
  top.className = 'sm-top';

  const badge = document.createElement('span');
  badge.className = `badge ${sm.status}`;
  badge.textContent = STATUS_LABEL[sm.status] || sm.status;

  top.append(logoBox(sm), badge);

  const name = document.createElement('h2');
  name.textContent = sm.name;

  const slug = document.createElement('p');
  slug.className = 'sm-slug';
  slug.textContent = `@${sm.slug}`;

  card.append(top, name, slug);

  if (sm.description) {
    const desc = document.createElement('p');
    desc.className = 'sm-desc';
    desc.textContent = sm.description;
    card.append(desc);
  }

  const actions = document.createElement('div');
  actions.className = 'sm-actions';

  const enter = button('ENTRAR', 'primary enter', () => enterSupermarket(sm, enter));
  if (sm.status !== 'active') {
    enter.disabled = true;
    enter.textContent = String(STATUS_LABEL[sm.status] || sm.status).toUpperCase();
  }
  actions.append(enter);

  if (user.role === 'global_admin') {
    const tools = document.createElement('div');
    tools.className = 'sm-tools';
    const add = (label, cls, action) => {
      const el = button(label, cls, () => action(el));
      tools.append(el);
      return el;
    };
    if (sm.status !== 'closed') add('Editar', 'ghost small', () => openForm(sm));
    if (sm.status === 'pending') add('Iniciar', 'primary small', (el) => changeStatus(sm, 'active', el));
    if (sm.status === 'active') add('Pausar', 'ghost small', (el) => changeStatus(sm, 'paused', el));
    if (sm.status === 'paused') add('Reativar', 'ghost small', (el) => changeStatus(sm, 'active', el));
    if (sm.status !== 'closed') {
      add('Participantes', 'ghost small', () => openForm(sm));
      add('Encerrar', 'ghost small danger', (el) => closeSupermarket(sm, el));
    }
    actions.append(tools);
  }

  card.append(actions);
  return card;
}

function render() {
  grid.textContent = '';
  grid.hidden = supermarkets.length === 0;
  emptyBox.hidden = supermarkets.length > 0;

  for (const sm of supermarkets) grid.append(buildCard(sm));

  const isAdmin = user.role === 'global_admin';
  hint.textContent = isAdmin
    ? 'Crie, edite, inicie, pause ou encerre partidas e cuide dos participantes. Use ENTRAR para abrir a operação da partida.'
    : 'Escolha uma partida ativa para entrar.';
  emptyBox.textContent = isAdmin
    ? 'Nenhuma partida cadastrada. Use Novo supermercado para criar a primeira.'
    : 'Nenhum supermercado disponível para a sua conta.';
}

// Aviso vindo da area interna quando a partida deixou de valer.
function showNotice() {
  const params = new URLSearchParams(location.search);
  const notice = params.get('aviso');
  if (!notice) return;

  const texts = {
    pending: 'Essa partida ainda não foi iniciada.',
    paused: 'Essa partida foi pausada.',
    closed: 'Essa partida foi encerrada.',
    no_access: 'Você não tem mais acesso a essa partida.',
    missing: 'Essa partida não existe mais.',
    none: 'Escolha um supermercado para abrir os produtos.'
  };
  if (texts[notice]) showMessage(texts[notice]);
  history.replaceState(null, '', location.pathname);
}

// Somente os dados. A sessao ja foi confirmada em start().
async function loadAll() {
  const data = await api('/api/supermarkets', 'GET');
  supermarkets = data.supermarkets || [];
  render();
  Shell.refreshCurrent();
}

async function runStart() {
  setState('checking');
  hideMessage();
  retry.hidden = true;

  let session;
  try {
    session = await fetchSession();
  } catch (err) {
    // Falha de rede ou erro 5xx: nao e sessao expirada. Nao desloga.
    showCheckingError(err.message || 'Sem conexão com o servidor.');
    return;
  }

  if (!session.user) {
    goToLogin(session.reason);
    return;
  }

  user = session.user;
  Shell.setUser(user);
  const isAdmin = user.role === 'global_admin';
  admin.hidden = !isAdmin;
  pageEyebrow.textContent = isAdmin ? 'Administração' : 'Partidas';
  pageTitle.textContent = isAdmin ? 'Partidas' : 'Seus supermercados';
  document.title = isAdmin
    ? 'Partidas - Administração - Supermercado Simulator'
    : 'Seus supermercados - Supermercado Simulator';

  try {
    await loadAll();
    setState('authenticated');
    showNotice();
  } catch (err) {
    if (err.status === 401) return;
    showCheckingError(err.message || 'Sem conexão com o servidor.');
  }
}

function start() {
  if (starting) return starting;
  starting = runStart().finally(() => {
    starting = null;
  });
  return starting;
}

async function enterSupermarket(sm, el) {
  hideMessage();
  Shell.busy(el, true, 'Entrando...');
  try {
    await api('/api/supermarkets/select', 'POST', { id: sm.id });
    location.assign('/app.html');
  } catch (err) {
    Shell.busy(el, false);
    showMessage(err.message);
  }
}

async function changeStatus(sm, status, el) {
  hideMessage();
  if (el) Shell.busy(el, true, 'Aguarde...');
  try {
    await api('/api/supermarkets/status', 'POST', { id: sm.id, status });
    await loadAll();
    const done = { active: sm.status === 'pending' ? 'Partida iniciada.' : 'Partida reativada.',
      paused: 'Partida pausada.', closed: 'Partida encerrada.' };
    if (window.Bipe) Bipe.play('add');
    showMessage(done[status] || 'Situação atualizada.', true);
  } catch (err) {
    if (el) Shell.busy(el, false);
    showMessage(err.message);
  }
}

async function closeSupermarket(sm, el) {
  const ok = window.confirm(
    `Encerrar a partida "${sm.name}"? Ela não pode ser reaberta depois.`
  );
  if (!ok) return;
  await changeStatus(sm, 'closed', el);
}

function fillForm(sm) {
  fName.value = sm ? sm.name : '';
  fSlug.value = sm ? sm.slug : '';
  fDescription.value = sm ? sm.description || '' : '';
  fLogo.value = sm ? sm.logoUrl || '' : '';
  fPrimary.value = sm ? sm.primaryColor : '#12805a';
  fSecondary.value = sm ? sm.secondaryColor : '#0d6044';
}

function formError(text) {
  formMessage.textContent = text;
  formMessage.hidden = !text;
}

async function loadMembers(id) {
  memberList.textContent = '';
  const data = await api(`/api/supermarkets/members?id=${encodeURIComponent(id)}`, 'GET');

  if (!data.members.length) {
    const item = document.createElement('li');
    item.className = 'meta';
    item.textContent = 'Nenhum participante.';
    memberList.append(item);
    return;
  }

  for (const member of data.members) {
    const item = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = member.username;

    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = member.role === 'admin' ? 'Administrador' : 'Jogador';

    const remove = button('Remover', 'ghost small danger', async () => {
      try {
        await api('/api/supermarkets/members', 'POST', {
          id,
          action: 'remove',
          username: member.username
        });
        await loadMembers(id);
      } catch (err) {
        formError(err.message);
      }
    });

    item.append(name, tag, remove);
    memberList.append(item);
  }
}

async function openForm(sm) {
  editing = sm || null;
  fillForm(editing);
  memberInput.value = '';
  memberRole.value = 'player';
  formError('');
  formTitle.textContent = editing ? 'Editar supermercado' : 'Novo supermercado';
  formSubtitle.textContent = editing
    ? 'A situação muda pelos botões Iniciar, Pausar, Reativar e Encerrar.'
    : 'A partida nasce não iniciada. Depois de criar, adicione os participantes e inicie.';

  membersBox.hidden = !editing;
  if (editing) {
    await loadMembers(editing.id).catch((err) => formError(err.message));
  }

  dialog.showModal();
  fName.focus();
}

async function saveForm(event) {
  event.preventDefault();
  formError('');

  const payload = {
    name: fName.value.trim(),
    slug: fSlug.value.trim(),
    description: fDescription.value.trim(),
    logoUrl: fLogo.value.trim(),
    primaryColor: fPrimary.value,
    secondaryColor: fSecondary.value
  };

  if (payload.name.length < 2) {
    formError('Informe o nome do supermercado.');
    return;
  }

  Shell.busy(formSave, true, 'Salvando...');
  try {
    const wasEditing = Boolean(editing);
    let created = null;
    if (wasEditing) {
      await api('/api/supermarkets/save', 'POST', { id: editing.id, ...payload });
    } else {
      created = (await api('/api/supermarkets', 'POST', payload)).supermarket;
    }

    dialog.close();
    await loadAll();
    if (window.Bipe) Bipe.play('add');
    showMessage(wasEditing ? 'Supermercado atualizado.' : 'Supermercado criado. Adicione os participantes e inicie a partida.', true);

    // Recem-criada: abre direto a lista de participantes.
    if (created) await openForm(created);
  } catch (err) {
    if (window.Bipe) Bipe.play('erro');
    formError(err.message);
  } finally {
    Shell.busy(formSave, false);
  }
}

newButton.addEventListener('click', () => openForm(null));

// Cadastro de usuarios (somente global_admin; o servidor confere).
const userDialog = document.getElementById('user-dialog');
const userForm = document.getElementById('user-form');
const userMessage = document.getElementById('user-message');
const userSave = document.getElementById('user-save');
const uUsername = document.getElementById('u-username');
const uPassword = document.getElementById('u-password');

document.getElementById('new-user').addEventListener('click', () => {
  userForm.reset();
  userMessage.hidden = true;
  userDialog.showModal();
  uUsername.focus();
});
document.getElementById('user-cancel').addEventListener('click', () => userDialog.close());

userForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  userMessage.hidden = true;
  Shell.busy(userSave, true, 'Criando...');
  try {
    const data = await api('/api/users', 'POST', {
      username: uUsername.value.trim(),
      password: uPassword.value
    });
    userDialog.close();
    userForm.reset();
    if (window.Bipe) Bipe.play('add');
    showMessage(`Usuário "${data.user.username}" criado.`, true);
  } catch (err) {
    if (window.Bipe) Bipe.play('erro');
    userMessage.textContent = err.message;
    userMessage.hidden = false;
  } finally {
    Shell.busy(userSave, false);
  }
});
form.addEventListener('submit', saveForm);
formCancel.addEventListener('click', () => dialog.close());

async function addMember() {
  if (!editing || memberAdd.disabled) return;
  formError('');

  const username = memberInput.value.trim();
  if (!username) {
    formError('Informe o usuário.');
    memberInput.focus();
    return;
  }

  Shell.busy(memberAdd, true, 'Adicionando...');
  try {
    await api('/api/supermarkets/members', 'POST', {
      id: editing.id,
      action: 'add',
      username,
      role: memberRole.value
    });
    memberInput.value = '';
    if (window.Bipe) Bipe.play('add');
    await loadMembers(editing.id);
  } catch (err) {
    if (window.Bipe) Bipe.play('erro');
    formError(err.message);
  } finally {
    Shell.busy(memberAdd, false);
    memberInput.focus();
  }
}

memberAdd.addEventListener('click', addMember);

// Enter no usuário ou no papel adiciona o participante; nunca salva nem fecha o formulário.
for (const field of [memberInput, memberRole]) {
  field.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    addMember();
  });
}


retry.addEventListener('click', () => {
  start().catch(() => showCheckingError('Falha inesperada ao carregar a tela.'));
});

start().catch(() => showCheckingError('Falha inesperada ao carregar a tela.'));
