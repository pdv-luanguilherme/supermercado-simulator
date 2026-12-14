'use strict';

// Area da partida escolhida. A escolha fica no cookie smsm (HttpOnly);
// o servidor revalida o vinculo do usuario a cada pedido.
//
// A tela so aparece depois que /api/auth/me confirma a sessao.
// Falha de rede ou erro 5xx mostra "Tentar de novo"; nao desloga.

const $ = (id) => document.getElementById(id);

const loading = $('loading');
const content = $('content');
const message = $('message');
const retry = $('retry');

const STATUS_LABEL = { pending: 'Não iniciada', active: 'Ativa', paused: 'Pausada', closed: 'Encerrada' };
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
  Shell.reset();
  setState('checking');
  location.replace(reason ? `/?motivo=${encodeURIComponent(reason)}` : '/');
}

function formatDate(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function showSupermarket(sm, user) {
  Shell.setSupermarket(sm);
  Shell.fillLogo($('panel-logo'), sm);

  const statusText = STATUS_LABEL[sm.status] || sm.status;
  $('name').textContent = sm.name;
  $('slug').textContent = `@${sm.slug}`;
  $('description').textContent = sm.description || '';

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
    showCheckingError('Sem conexão com o servidor.');
    return;
  }

  if (meRes.status === 401) {
    const body = await meRes.json().catch(() => ({}));
    goToLogin(body.reason);
    return;
  }
  if (!meRes.ok) {
    showCheckingError(`Não foi possível verificar a sessão (HTTP ${meRes.status}).`);
    return;
  }

  const me = await meRes.json().catch(() => ({}));
  if (!me.user) {
    showCheckingError('Resposta inválida do servidor.');
    return;
  }

  Shell.setUser(me.user);
  setState('authenticated');

  // 2. Partida escolhida.
  let res;
  try {
    res = await fetch('/api/supermarkets/current', { credentials: 'same-origin', cache: 'no-store' });
  } catch (err) {
    setMessage('Sem conexão com o servidor.');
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
    Shell.drop('/app.html');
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


start().catch(() => showCheckingError('Falha inesperada ao carregar a tela.'));
