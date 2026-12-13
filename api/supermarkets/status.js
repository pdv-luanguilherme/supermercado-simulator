'use strict';

// POST /api/supermarkets/status  { id, status } -> pausa, reativa ou encerra
// Somente global_admin. Encerrada nao reabre.

const { db } = require('../../lib/db');
const { json, onlyMethod, readJson } = require('../../lib/http');
const { getSessionUser } = require('../../lib/auth');
const {
  FIELDS,
  STATUSES,
  loadSupermarket,
  publicView
} = require('../../lib/supermarkets');

module.exports = async function handler(req, res) {
  if (!onlyMethod(req, res, 'POST')) return;

  try {
    const user = await getSessionUser(req);
    if (!user) return json(res, 401, { error: 'Nao autenticado.' });
    if (user.role !== 'global_admin') {
      return json(res, 403, { error: 'Somente o Administrador Global pode mudar a situacao.' });
    }

    let body;
    try {
      body = await readJson(req);
    } catch (err) {
      return json(res, 400, { error: 'Dados invalidos.' });
    }

    const status = typeof body.status === 'string' ? body.status.trim() : '';
    if (!STATUSES.includes(status)) return json(res, 400, { error: 'Situacao invalida.' });

    const current = await loadSupermarket(body.id);
    if (!current) return json(res, 404, { error: 'Supermercado nao encontrado.' });
    if (current.status === 'closed' && status !== 'closed') {
      return json(res, 409, { error: 'Esta partida foi encerrada e nao pode ser reaberta.' });
    }

    const now = new Date().toISOString();
    const { data, error } = await db()
      .from('supermarkets')
      .update({
        status,
        paused_at: status === 'paused' ? now : null,
        closed_at: status === 'closed' ? now : current.closed_at
      })
      .eq('id', current.id)
      .select(FIELDS)
      .single();

    if (error) throw new Error(`mudar situacao: ${error.message}`);

    return json(res, 200, { supermarket: publicView(data, 'admin') });
  } catch (err) {
    console.error('[supermarkets/status]', err.message);
    return json(res, 500, { error: 'Falha interna. Tente de novo.' });
  }
};
