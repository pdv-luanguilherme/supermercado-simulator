'use strict';

// Uma unica funcao serverless para autenticacao:
// POST /api/auth/login
// POST /api/auth/logout
// GET  /api/auth/me
// A acao vem do caminho. Mantem os mesmos caminhos, metodos e respostas.

const { actionRouter } = require('../../lib/action-router');
const routes = require('../../lib/auth-routes');

module.exports = actionRouter({
  login: routes.login,
  logout: routes.logout,
  me: routes.me
});
