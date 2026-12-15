'use strict';

// Tela de login. Sem cadastro publico.

try { sessionStorage.removeItem('sms.nav'); sessionStorage.removeItem('sms.usersSearch'); } catch (err) { /* opcional */ }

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
  no_cookie: 'Seu navegador não enviou o cookie de sessão. Entre de novo.',
  not_found: 'Sessão não encontrada no servidor. Entre de novo.',
  bad_token: 'Cookie de sessão inválido. Entre de novo.',
  expired: 'Sessão expirada. Entre de novo.',
  revoked: 'Sessão encerrada. Entre de novo.',
  user_inactive: 'Conta bloqueada. Fale com o administrador.'
};

const motivo = new URLSearchParams(location.search).get('motivo');
if (motivo) show(REASONS[motivo] || `Sessão encerrada (${motivo}). Entre de novo.`);

// Sessão ja aberta? Vai direto para a area privada.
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
    show('Preencha usuário e senha.');
    return;
  }

  submitting = true;
  submit.disabled = true;
  submit.setAttribute('aria-busy', 'true');
  submit.innerHTML = '<span class="spinner small" aria-hidden="true"></span><span>Entrando...</span>';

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
    show(data.error || 'Não foi possível entrar.');
    form.password.value = '';
    form.password.focus();
  } catch (err) {
    submitting = false;
    show('Sem conexão com o servidor.');
  } finally {
    submit.disabled = false;
    submit.removeAttribute('aria-busy');
    submit.textContent = 'Entrar';
  }
});
