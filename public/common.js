'use strict';

// Apoio das telas de produtos: sessao, partida atual e chamadas a API.

const $ = (id) => document.getElementById(id);

function showMessage(text, ok, box = $('message')) {
  box.textContent = text || '';
  box.classList.toggle('ok', Boolean(ok));
  box.hidden = !text;
}

function leave(url) {
  Shell.drop(location.pathname);
  location.replace(url);
}

async function api(url, body) {
  let res;
  try {
    res = await fetch(url, body === undefined ? { cache: 'no-store' }
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch (err) {
    throw new Error('Sem conexão com o servidor.');
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    Shell.reset();
    location.replace(`/?motivo=${encodeURIComponent(data.reason || 'expired')}`);
  } else if (res.status === 403 && data.reason) {
    leave(`/supermercados.html?aviso=${encodeURIComponent(data.reason)}`);
  }
  if (!res.ok) throw Object.assign(new Error(data.error || 'Falha na operação.'), { status: res.status });
  return data;
}

// Confere a sessao e a partida, depois mostra a tela.
async function openStorePage(load) {
  $('loading').hidden = false;
  $('retry').hidden = true;
  showMessage('');
  try {
    const { user } = await api('/api/auth/me');
    Shell.setUser(user);
    const { supermarket, reason } = await api('/api/supermarkets/current');
    if (!supermarket) return leave(`/supermercados.html?aviso=${encodeURIComponent(reason || 'none')}`);
    Shell.setSupermarket(supermarket);
    await load(supermarket);
    $('content').hidden = false;
  } catch (err) {
    showMessage(err.message);
    $('retry').hidden = false;
  }
  $('loading').hidden = true;
}
