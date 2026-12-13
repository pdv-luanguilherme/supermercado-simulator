'use strict';

// POST /api/supermarkets/select  { id } -> entra na partida
// O vinculo do usuario com a partida e conferido aqui, no servidor.

const { json, onlyMethod, readJson } = require('../../lib/http');
const { getSessionUser } = require('../../lib/auth');
const {
  accessRole,
  loadSupermarket,
  publicView,
  setSelectedCookie
} = require('../../lib/supermarkets');

module.exports = async function handler(req, res) {
  if (!onlyMethod(req, res, 'POST')) return;

  try {
    const user = await getSessionUser(req);
    if (!user) return json(res, 401, { error: 'Nao autenticado.' });

    let body;
    try {
      body = await readJson(req);
    } catch (err) {
      return json(res, 400, { error: 'Dados invalidos.' });
    }

    const supermarket = await loadSupermarket(body.id);
    if (!supermarket) return json(res, 404, { error: 'Supermercado nao encontrado.' });

    const role = await accessRole(user, supermarket.id);
    if (!role) return json(res, 403, { error: 'Voce nao tem acesso a esta partida.' });

    if (supermarket.status !== 'active') {
      const reasons = {
        pending: 'Esta partida ainda nao foi iniciada.',
        paused: 'Esta partida esta pausada.',
        closed: 'Esta partida foi encerrada.'
      };
      return json(res, 403, { error: reasons[supermarket.status] || 'Esta partida nao esta ativa.' });
    }

    setSelectedCookie(res, req, supermarket.id);
    return json(res, 200, { supermarket: publicView(supermarket, role) });
  } catch (err) {
    console.error('[supermarkets/select]', err.message);
    return json(res, 500, { error: 'Falha interna. Tente de novo.' });
  }
};
