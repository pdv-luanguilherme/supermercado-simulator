'use strict';

// Uma unica funcao serverless para as acoes de partidas:
// POST /api/supermarkets/save
// POST /api/supermarkets/status
// GET  /api/supermarkets/members
// POST /api/supermarkets/members
// POST /api/supermarkets/select
// GET  /api/supermarkets/current
// GET/POST /api/supermarkets fica em api/supermarkets/index.js.
// A acao vem do caminho. Mantem os mesmos caminhos, metodos e respostas.

const { actionRouter } = require('../../lib/action-router');
const routes = require('../../lib/supermarket-routes');

module.exports = actionRouter({
  save: routes.save,
  status: routes.status,
  members: routes.members,
  select: routes.select,
  current: routes.current
});
