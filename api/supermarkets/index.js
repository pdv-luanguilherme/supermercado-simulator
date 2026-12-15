'use strict';

// GET  /api/supermarkets  -> partidas que o usuario pode ver
// POST /api/supermarkets  -> cria uma partida (somente global_admin)
// As demais acoes de partidas ficam em api/supermarkets/[action].js.

const routes = require('../../lib/supermarket-routes');

module.exports = routes.index;
