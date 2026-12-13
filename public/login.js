'use strict';

// Tela de login. Sem cadastro publico.

const form = document.getElementById('login-form');
const submit = document.getElementById('submit');
const message = document.getElementById('message');

function show(text, ok) {
  message.textContent = text;
  message.classList.toggle('ok', Boolean(ok));
  message.hidden = false;
}

function clear() {
  message.hidden = true;
  message.textContent = '';
}

// Motivo enviado pelas telas privadas quando a sessao caiu (?motivo=...).
const REASONS = {
  no_cookie: 'Seu navegador nao enviou o cookie de sessao. Entre de novo.',
  not_found: 'Sessao nao encontrada no servidor. Entre de novo.',
  bad_token: 'Cookie de sessao invalido. Entre de novo.',
  expired: 'Sessao expirada. Entre de novo.',
  revoked: 'Sessao encerrada. Entre de novo.',
  user_inactive: 'Conta bloqueada. Fale com o administrador.'
};

const motivo = new URLSearchParams(location.search).get('motivo');
if (motivo) show(REASONS[motivo] || `Sessao encerrada (${motivo}). Entre de novo.`);

// Sessao ja aberta? Vai direto para a area privada.
// Erro de rede, HTTP 500 ou 401 mantem a tela de login. Nunca redireciona em ciclo.
let submitting = false;

fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' })
  .then((res) => {
    if (submitting || res.status !== 200) return null;
    return res.json().catch(() => ({}));
  })
  .then((data) => {
    if (data && data.user && !submitting) location.replace('/supermercados.html');
  })
  .catch(() => {});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  clear();

  const username = form.username.value.trim();
  const password = form.password.value;

  if (!username || !password) {
    show('Preencha usuario e senha.');
    return;
  }

  submitting = true;
  submit.disabled = true;
  submit.textContent = 'Entrando...';

  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });

    const data = await res.json().catch(() => ({}));

    if (res.ok) {
      location.replace('/supermercados.html');
      return;
    }

    submitting = false;
    show(data.error || 'Nao foi possivel entrar.');
    form.password.value = '';
    form.password.focus();
  } catch (err) {
    submitting = false;
    show('Sem conexao com o servidor.');
  } finally {
    submit.disabled = false;
    submit.textContent = 'Entrar';
  }
});
