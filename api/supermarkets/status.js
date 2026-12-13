'use strict';

// POST /api/supermarkets/status  { id, status } -> inicia, pausa, reativa ou encerra
// Somente global_admin.
//
// Transicoes permitidas:
//   pending -> active (iniciar)      pending -> closed (encerrar)
//   active  -> paused (pausar)       active  -> closed (encerrar)
//   paused  -> active (reativar)     paused  -> closed (encerrar)
//   closed  -> nada (nao reabre)

const { db } = require('../../lib/db');
const { json, onlyMethod, readJson } = require('../../lib/http');
const { getSessionUser } = require('../../lib/auth');
const {
  FIELDS,
  STATUSES,
  canTransition,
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

    if (current.status === 'closed') {
      return json(res, 409, { error: 'Esta partida foi encerrada e nao pode ser reaberta.' });
    }
    if (current.status === status) {
      return json(res, 409, { error: 'A partida ja esta nessa situacao.' });
    }
    if (!canTransition(current.status, status)) {
      return json(res, 409, { error: 'Mudanca de situacao nao permitida para esta partida.' });
    }

    const now = new Date().toISOString();
    const changes = {
      status,
      paused_at: status === 'paused' ? now : null,
      closed_at: status === 'closed' ? now : current.closed_at
    };
    if (status === 'active' && !current.started_at) changes.started_at = now;

    // O filtro por status evita corrida: so muda se ninguem mudou antes.
    const { data, error } = await db()
      .from('supermarkets')
      .update(changes)
      .eq('id', current.id)
      .eq('status', current.status)
      .select(FIELDS)
      .maybeSingle();

    if (error) throw new Error(`mudar situacao: ${error.message}`);
    if (!data) {
      return json(res, 409, { error: 'A situacao mudou enquanto voce agia. Atualize a lista.' });
    }

    return json(res, 200, { supermarket: publicView(data, 'admin') });
  } catch (err) {
    console.error('[supermarkets/status]', err.message);
    return json(res, 500, { error: 'Falha interna. Tente de novo.' });
  }
};
