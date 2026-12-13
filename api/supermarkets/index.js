'use strict';

// GET  /api/supermarkets  -> partidas que o usuario pode ver
// POST /api/supermarkets  -> cria uma partida (somente global_admin)

const { db } = require('../../lib/db');
const { json, readJson } = require('../../lib/http');
const { getSessionUser } = require('../../lib/auth');
const {
  FIELDS,
  listSupermarkets,
  publicView,
  validateFields
} = require('../../lib/supermarkets');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return json(res, 405, { error: 'Metodo nao permitido.' });
  }

  try {
    const user = await getSessionUser(req);
    if (!user) return json(res, 401, { error: 'Nao autenticado.' });

    if (req.method === 'GET') {
      return json(res, 200, { supermarkets: await listSupermarkets(user) });
    }

    if (user.role !== 'global_admin') {
      return json(res, 403, { error: 'Somente o Administrador Global pode criar supermercados.' });
    }

    let body;
    try {
      body = await readJson(req);
    } catch (err) {
      return json(res, 400, { error: 'Dados invalidos.' });
    }

    const check = validateFields(body, { withStatus: true });
    if (check.error) return json(res, 400, { error: check.error });

    const { data, error } = await db()
      .from('supermarkets')
      .insert({ ...check.value, created_by: user.id })
      .select(FIELDS)
      .single();

    if (error) {
      if (error.code === '23505') {
        return json(res, 409, { error: 'Ja existe um supermercado com esse identificador.' });
      }
      throw new Error(`criar supermercado: ${error.message}`);
    }

    // Quem cria tambem participa. O global_admin ja ve tudo pelo papel,
    // mas o vinculo mantem a partida na lista dele se o papel mudar.
    await db()
      .from('supermarket_members')
      .upsert(
        { supermarket_id: data.id, user_id: user.id, role: 'admin' },
        { onConflict: 'supermarket_id,user_id', ignoreDuplicates: true }
      )
      .then(() => {}, () => {});

    return json(res, 201, { supermarket: publicView(data, 'admin') });
  } catch (err) {
    console.error('[supermarkets]', err.message);
    return json(res, 500, { error: 'Falha interna. Tente de novo.' });
  }
};
