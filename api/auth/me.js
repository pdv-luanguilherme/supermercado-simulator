'use strict';

// GET /api/auth/me  -> usuario da sessao atual
// Rota privada de referencia. Toda API privada futura usa getSessionUser.

const { json, onlyMethod } = require('../../lib/http');
const { getSessionUser } = require('../../lib/auth');

module.exports = async function handler(req, res) {
  if (!onlyMethod(req, res, 'GET')) return;

  try {
    const user = await getSessionUser(req);
    if (!user) return json(res, 401, { error: 'Nao autenticado.' });

    res.setHeader('Cache-Control', 'no-store');
    return json(res, 200, { user });
  } catch (err) {
    console.error('[me]', err.message);
    return json(res, 500, { error: 'Falha interna. Tente de novo.' });
  }
};
