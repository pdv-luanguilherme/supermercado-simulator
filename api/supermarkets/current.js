'use strict';

// GET /api/supermarkets/current -> partida escolhida na sessao (ou null)
// Se o usuario perdeu o acesso ou a partida nao esta ativa, a escolha e limpa.

const { json, onlyMethod } = require('../../lib/http');
const { getSessionUser } = require('../../lib/auth');
const {
  accessRole,
  clearSelectedCookie,
  loadSupermarket,
  publicView,
  selectedId
} = require('../../lib/supermarkets');

module.exports = async function handler(req, res) {
  if (!onlyMethod(req, res, 'GET')) return;

  try {
    const user = await getSessionUser(req);
    if (!user) return json(res, 401, { error: 'Nao autenticado.' });

    const id = selectedId(req);
    if (!id) return json(res, 200, { supermarket: null });

    const supermarket = await loadSupermarket(id);
    const role = supermarket ? await accessRole(user, supermarket.id) : null;

    if (!supermarket || !role || supermarket.status !== 'active') {
      clearSelectedCookie(res, req);
      return json(res, 200, { supermarket: null });
    }

    return json(res, 200, { supermarket: publicView(supermarket, role) });
  } catch (err) {
    console.error('[supermarkets/current]', err.message);
    return json(res, 500, { error: 'Falha interna. Tente de novo.' });
  }
};
