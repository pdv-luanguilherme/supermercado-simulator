'use strict';

// Area da partida escolhida. A escolha fica no cookie smsm (HttpOnly);
// o servidor revalida o vinculo do usuario a cada pedido.
//
// A tela so aparece depois que /api/auth/me confirma a sessao.
// Falha de rede ou erro 5xx mostra "Tentar de novo"; nao desloga.

const who = document.getElementById('who');
const logout = document.getElementById('logout');
const panel = document.getElementById('panel');
const logo = document.getElementById('logo');
const statusBox = document.getElementById('status');
const name = document.getElementById('name');
const slug = document.getElementById('slug');
const description = document.getElementById('description');
const switchButton = document.getElementById('switch');
const loading = document.getElementById('loading');
const content = document.getElementById('content');
const message = document.getElementById('message');
const retry = document.getElementById('retry');

const STATUS_LABEL = { active: 'Ativa', paused: 'Pausada', closed: 'Encerrada' };
const ROLE_LABEL = { global_admin: 'Administrador Global', user: 'Usuário' };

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

function showSupermarket(sm) {
  panel.style.setProperty('--p', sm.primaryColor);
  panel.style.setProperty('--s', sm.secondaryColor);

  logo.textContent = '';
  if (sm.logoUrl) {
    const img = document.createElement('img');
    img.src = sm.logoUrl;
    img.alt = '';
    img.addEventListener('error', () => {
      logo.textContent = initials(sm.name);
    });
    logo.append(img);
  } else {
    logo.textContent = initials(sm.name);
  }

  statusBox.className = `badge ${sm.status}`;
  statusBox.textContent = STATUS_LABEL[sm.status] || sm.status;
  name.textContent = sm.name;
  slug.textContent = `@${sm.slug}`;
  description.textContent = sm.description || '';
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
    location.replace('/supermercados.html');
    return;
  }

  showSupermarket(data.supermarket);
}

function start() {
  if (starting) return starting;
  starting = runStart().finally(() => {
    starting = null;
  });
  return starting;
}

switchButton.addEventListener('click', () => {
  location.href = '/supermercados.html';
});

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
