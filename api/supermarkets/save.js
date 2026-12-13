'use strict';

// POST /api/supermarkets/save  { id, name, slug, ... } -> edita (global_admin)

const { db } = require('../../lib/db');
const { json, onlyMethod, readJson } = require('../../lib/http');
const { getSessionUser } = require('../../lib/auth');
const {
  FIELDS,
  loadSupermarket,
  publicView,
  validateFields
} = require('../../lib/supermarkets');

module.exports = async function handler(req, res) {
  if (!onlyMethod(req, res, 'POST')) return;

  try {
    const user = await getSessionUser(req);
    if (!user) return json(res, 401, { error: 'Nao autenticado.' });
    if (user.role !== 'global_admin') {
      return json(res, 403, { error: 'Somente o Administrador Global pode editar supermercados.' });
    }

    let body;
    try {
      body = await readJson(req);
    } catch (err) {
      return json(res, 400, { error: 'Dados invalidos.' });
    }

    const current = await loadSupermarket(body.id);
    if (!current) return json(res, 404, { error: 'Supermercado nao encontrado.' });

    if (current.status === 'closed') {
      return json(res, 409, { error: 'Esta partida foi encerrada e nao pode ser editada.' });
    }

    const check = validateFields(body);
    if (check.error) return json(res, 400, { error: check.error });

    const { data, error } = await db()
      .from('supermarkets')
      .update(check.value)
      .eq('id', current.id)
      .select(FIELDS)
      .single();

    if (error) {
      if (error.code === '23505') {
        return json(res, 409, { error: 'Ja existe um supermercado com esse identificador.' });
      }
      throw new Error(`editar supermercado: ${error.message}`);
    }

    return json(res, 200, { supermarket: publicView(data, 'admin') });
  } catch (err) {
    console.error('[supermarkets/save]', err.message);
    return json(res, 500, { error: 'Falha interna. Tente de novo.' });
  }
};
