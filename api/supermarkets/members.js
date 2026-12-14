'use strict';

// GET  /api/supermarkets/members?id=UUID  -> participantes da partida
// POST /api/supermarkets/members  { id, action: 'add' | 'remove' | 'set_role', username, role }
// role: 'player' (padrao) ou 'admin'. 'set_role' muda o papel de quem ja participa.
// O papel 'admin' vale so dentro da partida: nao da privilegio global.
// Partida encerrada nao muda.
// Somente global_admin. Sem vinculo o usuario nao entra na partida.

const { db } = require('../../lib/db');
const { json, readJson } = require('../../lib/http');
const { getSessionUser } = require('../../lib/auth');
const { loadSupermarket } = require('../../lib/supermarkets');

async function findUser(username) {
  const { data, error } = await db()
    .from('users')
    .select('id, username')
    .eq('username', username)
    .maybeSingle();

  if (error) throw new Error(`ler usuario: ${error.message}`);
  return data || null;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return json(res, 405, { error: 'Metodo nao permitido.' });
  }

  try {
    const user = await getSessionUser(req);
    if (!user) return json(res, 401, { error: 'Nao autenticado.' });
    if (user.role !== 'global_admin') {
      return json(res, 403, { error: 'Somente o Administrador Global cuida dos participantes.' });
    }

    if (req.method === 'GET') {
      const url = new URL(req.url, 'http://localhost');
      const supermarket = await loadSupermarket(url.searchParams.get('id'));
      if (!supermarket) return json(res, 404, { error: 'Supermercado nao encontrado.' });

      const { data, error } = await db()
        .from('supermarket_members')
        .select('role, created_at, user:users(id, username, role)')
        .eq('supermarket_id', supermarket.id);

      if (error) throw new Error(`listar participantes: ${error.message}`);

      const members = (data || [])
        .filter((row) => row.user)
        .map((row) => ({
          id: row.user.id,
          username: row.user.username,
          accountRole: row.user.role,
          role: row.role
        }))
        .sort((a, b) => a.username.localeCompare(b.username, 'pt-BR'));

      return json(res, 200, { members });
    }

    let body;
    try {
      body = await readJson(req);
    } catch (err) {
      return json(res, 400, { error: 'Dados invalidos.' });
    }

    const supermarket = await loadSupermarket(body.id);
    if (!supermarket) return json(res, 404, { error: 'Supermercado nao encontrado.' });

    if (supermarket.status === 'closed') {
      return json(res, 409, { error: 'Esta partida foi encerrada e nao pode ser alterada.' });
    }

    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    if (!username) return json(res, 400, { error: 'Informe o usuario.' });

    const target = await findUser(username);
    if (!target) {
      return json(res, 404, {
        error: `Nao existe conta com o usuario "${username.slice(0, 32)}". Use o nome digitado no login.`
      });
    }

    if (body.action === 'remove') {
      const { error } = await db()
        .from('supermarket_members')
        .delete()
        .eq('supermarket_id', supermarket.id)
        .eq('user_id', target.id);

      if (error) throw new Error(`remover participante: ${error.message}`);
      return json(res, 200, { ok: true });
    }

    if (body.action === 'set_role') {
      if (body.role !== 'admin' && body.role !== 'player') {
        return json(res, 400, { error: 'Papel invalido.' });
      }

      const { data, error } = await db()
        .from('supermarket_members')
        .update({ role: body.role })
        .eq('supermarket_id', supermarket.id)
        .eq('user_id', target.id)
        .select('role')
        .maybeSingle();

      if (error) throw new Error(`mudar papel: ${error.message}`);
      if (!data) return json(res, 404, { error: 'O usuario nao participa desta partida.' });
      return json(res, 200, { ok: true });
    }

    if (body.action !== 'add') return json(res, 400, { error: 'Acao invalida.' });

    const role = body.role === undefined ? 'player' : body.role;
    if (role !== 'admin' && role !== 'player') return json(res, 400, { error: 'Papel invalido.' });

    const { error } = await db()
      .from('supermarket_members')
      .insert({ supermarket_id: supermarket.id, user_id: target.id, role });

    // 23505: a chave (supermarket_id, user_id) ja existe.
    if (error && error.code === '23505') {
      return json(res, 409, { error: `O usuario "${target.username}" ja participa desta partida.` });
    }

    if (error) throw new Error(`adicionar participante: ${error.message}`);
    return json(res, 200, { ok: true });
  } catch (err) {
    console.error('[supermarkets/members]', err.message);
    return json(res, 500, { error: 'Falha interna. Tente de novo.' });
  }
};
