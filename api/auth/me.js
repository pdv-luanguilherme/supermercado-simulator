'use strict';

// GET /api/auth/me  -> usuario da sessao atual
// Rota privada de referencia. Toda API privada futura usa getSessionUser.
//
// Resposta 401 traz o motivo (no_cookie, not_found, expired, ...) para
// diagnostico. O motivo nao expoe token, cookie nem chave.

const { json, onlyMethod } = require('../../lib/http');
const { getSession } = require('../../lib/auth');

module.exports = async function handler(req, res) {
  if (!onlyMethod(req, res, 'GET')) return;

  const hasCookie = Boolean(req.headers.cookie);

  try {
    const { user, reason } = await getSession(req);

    if (!user) {
      console.log(`[me] 401 cookie=${hasCookie ? 'sim' : 'nao'} motivo=${reason}`);
      res.setHeader('Cache-Control', 'no-store');
      return json(res, 401, { error: 'Nao autenticado.', reason });
    }

    console.log(`[me] 200 cookie=sim usuario=${user.username}`);
    res.setHeader('Cache-Control', 'no-store');
    return json(res, 200, { user });
  } catch (err) {
    console.error(`[me] 500 cookie=${hasCookie ? 'sim' : 'nao'} erro=${err.message}`);
    return json(res, 500, { error: 'Falha interna. Tente de novo.' });
  }
};
