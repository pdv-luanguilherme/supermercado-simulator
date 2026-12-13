'use strict';

// GET /api/supermarkets/current -> partida escolhida na sessao (ou null)
// Se o usuario perdeu o acesso ou a partida nao esta ativa, a escolha e limpa
// e a resposta traz o motivo (no_access, pending, paused, closed, missing).

const { json, onlyMethod } = require('../../lib/http');
const { getSessionUser } = require('../../lib/auth');
const {
  clearSelectedCookie,
  publicView,
  resolveCurrent,
  selectedId
} = require('../../lib/supermarkets');

module.exports = async function handler(req, res) {
  if (!onlyMethod(req, res, 'GET')) return;

  try {
    const user = await getSessionUser(req);
    if (!user) return json(res, 401, { error: 'Nao autenticado.' });

    const { supermarket, role, reason } = await resolveCurrent(req, user);

    if (!supermarket) {
      // Havia escolha, mas ela nao vale mais: limpa e diz o motivo.
      if (selectedId(req)) clearSelectedCookie(res, req);
      return json(res, 200, { supermarket: null, reason });
    }

    return json(res, 200, { supermarket: publicView(supermarket, role) });
  } catch (err) {
    console.error('[supermarkets/current]', err.message);
    return json(res, 500, { error: 'Falha interna. Tente de novo.' });
  }
};
