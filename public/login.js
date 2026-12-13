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

// Sessao ja aberta? Vai direto para a area privada.
fetch('/api/auth/me', { credentials: 'same-origin' })
  .then((res) => {
    if (res.ok) location.replace('/supermercados.html');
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

    show(data.error || 'Nao foi possivel entrar.');
    form.password.value = '';
    form.password.focus();
  } catch (err) {
    show('Sem conexao com o servidor.');
  } finally {
    submit.disabled = false;
    submit.textContent = 'Entrar';
  }
});
