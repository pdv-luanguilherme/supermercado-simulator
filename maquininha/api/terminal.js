'use strict';

// Maquininha Simulator - API do terminal.
// Uma unica funcao serverless para toda a aplicacao.
//
// POST /api/terminal?action=pair      { code, label }   vincula o aparelho
// GET  /api/terminal?action=session                     dados do terminal e da partida
// POST /api/terminal?action=charge    { requestId, amount, method, entry, installments, pin }
// GET  /api/terminal?action=charge&requestId=<uuid>     resultado ja gravado
// GET  /api/terminal?action=history[&limit]             ultimas cobrancas
// POST /api/terminal?action=revoke                      revoga esta maquininha
// GET  /api/terminal?action=health                      teste de vida
//
// O aparelho se identifica com Authorization: Bearer <token>.
// A partida vem SEMPRE do token, nunca do corpo do pedido.

const { json, readJson } = require('../lib/http');
const terminals = require('../lib/terminals');
const payments = require('../lib/payments');

const ACTIONS = ['pair', 'session', 'charge', 'history', 'revoke', 'health'];

function actionOf(req, params) {
  const asked = params.get('action');
  if (asked && ACTIONS.includes(asked)) return asked;

  const pathname = new URL(req.url || '/', 'http://local').pathname;
  const parts = pathname.split('/').filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    if (ACTIONS.includes(parts[i])) return parts[i];
  }
  return '';
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return json(res, 405, { error: 'Método não permitido.' });
  }

  const params = new URL(req.url || '/', 'http://local').searchParams;
  const action = actionOf(req, params);

  try {
    if (action === 'health') {
      return json(res, 200, { ok: true, app: 'maquininha-simulator', version: 1 });
    }

    if (action === 'pair') {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return json(res, 405, { error: 'Método não permitido.' });
      }
      let body = {};
      try {
        body = await readJson(req, 4000);
      } catch (err) {
        return json(res, 400, { error: 'Dados inválidos.' });
      }
      const result = await terminals.pair(body.code, body.label);
      if (result.error) return json(res, 400, { error: result.error });
      return json(res, 201, result);
    }

    if (!action) return json(res, 404, { error: 'Rota não encontrada.' });

    const auth = await terminals.authenticate(req);
    if (!auth.terminal) return json(res, auth.status || 401, { error: auth.error });

    const terminal = auth.terminal;

    if (action === 'session') {
      return json(res, 200, {
        terminal: terminals.view(terminal, auth.store),
        store: terminals.storeView(auth.store)
      });
    }

    if (action === 'charge') {
      if (req.method === 'GET') {
        const payment = await payments.find(terminal, params.get('requestId'));
        return json(res, 200, { payment });
      }
      let body = {};
      try {
        body = await readJson(req, 4000);
      } catch (err) {
        return json(res, 400, { error: 'Dados inválidos.' });
      }
      const result = await payments.charge(terminal, body);
      if (result.error) return json(res, 400, { error: result.error });
      return json(res, 200, result);
    }

    if (action === 'history') {
      return json(res, 200, { payments: await payments.list(terminal, params.get('limit')) });
    }

    if (action === 'revoke') {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return json(res, 405, { error: 'Método não permitido.' });
      }
      const revoked = await terminals.revoke(terminal.id);
      return json(res, 200, { ok: true, revoked });
    }

    return json(res, 404, { error: 'Rota não encontrada.' });
  } catch (err) {
    console.error('[terminal]', err.message);
    return json(res, 500, {
      error: 'Falha interna. Nada foi cobrado. Confira se o sql/010 foi executado.'
    });
  }
};
