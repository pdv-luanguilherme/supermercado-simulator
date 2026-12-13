'use strict';

// Area da partida escolhida. A escolha fica no cookie smsm (HttpOnly);
// o servidor revalida o vinculo do usuario a cada pedido.
//
// A tela so aparece depois que /api/auth/me confirma a sessao.
// Falha de rede ou erro 5xx mostra "Tentar de novo"; nao desloga.

const $ = (id) => document.getElementById(id);

const who = $('who');
const logout = $('logout');
const appBody = $('app-body');
const loading = $('loading');
const content = $('content');
const message = $('message');
const retry = $('retry');

const STATUS_LABEL = { pending: 'Não iniciada', active: 'Ativa', paused: 'Pausada', closed: 'Encerrada' };
const ROLE_LABEL = { global_admin: 'Administrador Global', user: 'Usuário' };
const MEMBER_ROLE_LABEL = { global_admin: 'Administrador Global', admin: 'Administrador da partida', player: 'Jogador' };

let starting = null;
let redirecting = false;

function setMessage(text) {
  message.textContent = text || '';
  message.hidden = !text;
}

function setState(next) {
  loading.hidden = next !== 'checking';
  content.hidden = next !== 'authenticated';
}

function showCheckingError(text) {
  setState('checking');
  loading.hidden = true;
  setMessage(text);
  retry.hidden = false;
}

// Leva o motivo ao login: a tela de login mostra "sessao expirada" etc.
function goToLogin(reason) {
  if (redirecting) return;
  redirecting = true;
  setState('checking');
  location.replace(reason ? `/?motivo=${encodeURIComponent(reason)}` : '/');
}

function initials(text) {
  return String(text || '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();
}

function fillLogo(box, sm) {
  box.textContent = '';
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
}

function formatDate(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function showSupermarket(sm, user) {
  // Identidade da partida: so faixas, logotipo e destaques; o texto fica neutro.
  appBody.style.setProperty('--p', sm.primaryColor);
  appBody.style.setProperty('--s', sm.secondaryColor);

  fillLogo($('logo'), sm);
  fillLogo($('panel-logo'), sm);

  const statusText = STATUS_LABEL[sm.status] || sm.status;
  const badge = $('status');
  badge.className = `badge ${sm.status}`;
  badge.textContent = statusText;

  $('store-name').textContent = sm.name;
  $('store-slug').textContent = `@${sm.slug}`;
  $('crumb-name').textContent = sm.name;
  $('name').textContent = sm.name;
  $('slug').textContent = `@${sm.slug}`;
  $('description').textContent = sm.description || '';

  $('user-chip').textContent = user.username;
  $('st-status').textContent = statusText;
  $('st-role').textContent = MEMBER_ROLE_LABEL[sm.role] || sm.role || '-';
  $('st-user').textContent = user.username;
  $('st-started').textContent = formatDate(sm.startedAt);

  document.title = `${sm.name} - Supermercado Simulator`;
}

async function runStart() {
  setState('checking');
  setMessage('');
  retry.hidden = true;

  // 1. Sessao confirmada pelo servidor.
  let meRes;
  try {
    meRes = await fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' });
  } catch (err) {
    showCheckingError('Sem conexao com o servidor.');
    return;
  }

  if (meRes.status === 401) {
    const body = await meRes.json().catch(() => ({}));
    goToLogin(body.reason);
    return;
  }
  if (!meRes.ok) {
    showCheckingError(`Nao foi possivel verificar a sessao (HTTP ${meRes.status}).`);
    return;
  }

  const me = await meRes.json().catch(() => ({}));
  if (!me.user) {
    showCheckingError('Resposta invalida do servidor.');
    return;
  }

  who.textContent = `${me.user.username} - ${ROLE_LABEL[me.user.role] || me.user.role}`;
  setState('authenticated');

  // 2. Partida escolhida.
  let res;
  try {
    res = await fetch('/api/supermarkets/current', { credentials: 'same-origin', cache: 'no-store' });
  } catch (err) {
    setMessage('Sem conexao com o servidor.');
    return;
  }

  if (res.status === 401) {
    const body = await res.json().catch(() => ({}));
    goToLogin(body.reason);
    return;
  }
  if (!res.ok) {
    setMessage('Falha ao carregar a partida. Tente de novo.');
    return;
  }

  const data = await res.json().catch(() => ({}));
  if (!data.supermarket) {
    // Sem partida valida (nao escolhida, pausada, encerrada, sem vinculo): volta a selecao.
    const reason = data.reason && data.reason !== 'none' ? `?aviso=${encodeURIComponent(data.reason)}` : '';
    location.replace(`/supermercados.html${reason}`);
    return;
  }

  showSupermarket(data.supermarket, me.user);
}

function start() {
  if (starting) return starting;
  starting = runStart().finally(() => {
    starting = null;
  });
  return starting;
}

retry.addEventListener('click', () => {
  start().catch(() => showCheckingError('Falha inesperada ao carregar a tela.'));
});

logout.addEventListener('click', async () => {
  logout.disabled = true;
  try {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
  } catch (err) {
    // O cookie e apagado pela resposta; se falhar, o usuario ainda pode tentar de novo.
  }
  location.replace('/');
});

start().catch(() => showCheckingError('Falha inesperada ao carregar a tela.'));
