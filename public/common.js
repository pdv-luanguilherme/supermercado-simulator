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

// Marca uma tabela como ocupada durante uma consulta demorada.
function setTableBusy(wrap, on) {
  if (!wrap) return;
  wrap.classList.toggle('is-loading', Boolean(on));
  if (on) wrap.setAttribute('aria-busy', 'true');
  else wrap.removeAttribute('aria-busy');
}

// Linhas de esqueleto para a primeira carga de uma tabela.
function skeletonRows(tbody, columns, rows = 5) {
  if (!tbody) return;
  const cells = Array.from({ length: columns }, (_, index) =>
    `<td><span class="skeleton ${index === 0 ? 'sk-title' : 'sk-sub'}"></span></td>`).join('');
  tbody.innerHTML = Array.from({ length: rows }, () => `<tr class="skeleton-tr">${cells}</tr>`).join('');
}

// Estado de carregamento de um botao (usa o helper do shell).
function busyButton(button, on, label) {
  Shell.busy(button, on, label);
}

// Confere a sessao e a partida, depois mostra a tela.
// O cartao de carregamento cobre a espera e o conteudo so aparece pronto.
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
