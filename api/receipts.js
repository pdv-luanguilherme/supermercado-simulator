'use strict';

// Comprovantes internos de venda (nao e documento fiscal).
// GET  /api/receipts?supermarketId&view=list[&q&from&to&page]
// GET  /api/receipts?supermarketId&sale=<numero da venda>
// GET  /api/receipts?supermarketId&view=settings
// POST /api/receipts  { action: 'footer', supermarketId, footer }
// A partida vem SEMPRE do cookie, revalidada no servidor.

const { json, readJson } = require('../lib/http');
const { getSessionUser } = require('../lib/auth');
const { resolveCurrent, accessRole } = require('../lib/supermarkets');
const receipts = require('../lib/receipts');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return json(res, 405, { error: 'Método não permitido.' });
  }

  try {
    const user = await getSessionUser(req);
    if (!user) return json(res, 401, { error: 'Não autenticado.' });

    const current = await resolveCurrent(req, user);
    if (!current.supermarket) {
      return json(res, 403, {
        error: 'Escolha um supermercado ativo ao qual você tenha acesso.', reason: current.reason
      });
    }
    const storeId = current.supermarket.id;

    let body = {};
    if (req.method === 'POST') {
      try {
        body = await readJson(req, 10_000);
      } catch (err) {
        return json(res, 400, { error: 'Dados inválidos.' });
      }
    }
    const params = new URL(req.url, 'http://local').searchParams;
    const asked = req.method === 'GET' ? params.get('supermarketId') : body.supermarketId;
    if (asked !== storeId) {
      return json(res, 409, { error: 'O supermercado selecionado mudou em outra aba. Atualize a página.' });
    }

    if (req.method === 'GET') {
      if (params.get('view') === 'settings') {
        const role = await accessRole(user, storeId);
        const data = await receipts.settings(storeId);
        return json(res, 200, { ...data, canEdit: user.role === 'global_admin' || role === 'admin' });
      }
      if (params.get('sale') !== null) {
        const number = receipts.parseNumber(params.get('sale') || '');
        if (!number) return json(res, 400, { error: 'Número de venda inválido.' });
        const receipt = await receipts.get(storeId, number);
        if (!receipt) return json(res, 404, { error: 'Comprovante não encontrado nesta partida.' });
        return json(res, 200, { receipt });
      }
      return json(res, 200, await receipts.list(storeId, params));
    }

    if (body.action === 'footer') {
      const role = await accessRole(user, storeId);
      if (user.role !== 'global_admin' && role !== 'admin') {
        return json(res, 403, { error: 'Somente administradores da partida podem mudar a mensagem.' });
      }
      if (body.footer !== undefined && typeof body.footer !== 'string') {
        return json(res, 400, { error: 'Mensagem inválida.' });
      }
      return json(res, 200, await receipts.saveFooter(storeId, body.footer || ''));
    }
    return json(res, 400, { error: 'Ação desconhecida.' });
  } catch (err) {
    console.error('[receipts]', err.message);
    return json(res, 500, {
      error: 'Falha interna. Nada foi alterado. Confira se o sql/009 foi executado.'
    });
  }
};
