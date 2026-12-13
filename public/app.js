'use strict';

// Pagina protegida provisoria. Os dados vem sempre da API privada.
// Toda aplicacao futura (ERP, PDV, banco, WhatsApp, admin) repete este padrao:
// chama /api/auth/me, e se receber 401, volta para o login.

const welcome = document.getElementById('welcome');
const info = document.getElementById('info');
const logout = document.getElementById('logout');

const ROLE_LABEL = {
  global_admin: 'Administrador Global',
  user: 'Usuario'
};

async function load() {
  try {
    const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
    if (res.status === 401) {
      location.replace('/');
      return;
    }

    const data = await res.json();
    if (!res.ok) {
      welcome.textContent = 'Falha ao carregar a sessao.';
      return;
    }

    welcome.textContent = `Bem-vindo, ${data.user.username}.`;
    info.textContent = `Perfil: ${ROLE_LABEL[data.user.role] || data.user.role}`;
  } catch (err) {
    welcome.textContent = 'Sem conexao com o servidor.';
  }
}

logout.addEventListener('click', async () => {
  logout.disabled = true;
  try {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
  } catch (err) {
    // O cookie e apagado pela resposta; se falhar, o usuario ainda pode tentar de novo.
  }
  location.replace('/');
});

load();
