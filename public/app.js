'use strict';

// Area da partida escolhida. A escolha fica no cookie smsm (HttpOnly);
// o servidor revalida o vinculo do usuario a cada pedido.

const who = document.getElementById('who');
const logout = document.getElementById('logout');
const panel = document.getElementById('panel');
const logo = document.getElementById('logo');
const statusBox = document.getElementById('status');
const name = document.getElementById('name');
const slug = document.getElementById('slug');
const description = document.getElementById('description');
const switchButton = document.getElementById('switch');

const STATUS_LABEL = { active: 'Ativa', paused: 'Pausada', closed: 'Encerrada' };
const ROLE_LABEL = { global_admin: 'Administrador Global', user: 'Usuario' };

function initials(text) {
  return String(text || '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();
}

async function load() {
  const meRes = await fetch('/api/auth/me', { credentials: 'same-origin' });
  if (meRes.status === 401) {
    location.replace('/');
    return;
  }

  const me = await meRes.json();
  who.textContent = `${me.user.username} - ${ROLE_LABEL[me.user.role] || me.user.role}`;

  const res = await fetch('/api/supermarkets/current', { credentials: 'same-origin' });
  if (res.status === 401) {
    location.replace('/');
    return;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    name.textContent = 'Falha ao carregar a partida.';
    return;
  }

  const sm = data.supermarket;
  if (!sm) {
    location.replace('/supermercados.html');
    return;
  }

  panel.style.setProperty('--p', sm.primaryColor);
  panel.style.setProperty('--s', sm.secondaryColor);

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

switchButton.addEventListener('click', () => {
  location.href = '/supermercados.html';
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

load().catch(() => {
  name.textContent = 'Sem conexao com o servidor.';
});
