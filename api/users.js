'use strict';

// Gerenciamento de usuarios. Somente global_admin; a sessao e conferida aqui,
// a cada pedido. Nunca devolve hash de senha nem token.
//
// GET  /api/users[?q=texto]  -> lista (com partidas de cada usuario), busca por username
// POST /api/users            -> { action, ... }
//   action 'create' (padrao)  { username, password }
//   action 'update'           { id, username }
//   action 'block'            { id }
//   action 'unblock'          { id }
//   action 'reset_password'   { id, password }
//
// Vinculo com partidas: /api/supermarkets/members (add, remove, set_role).
// Um unico arquivo de funcao: o plano gratuito da Vercel limita o numero de funcoes.

const bcrypt = require('bcryptjs');
const { db } = require('../lib/db');
const { json, readJson } = require('../lib/http');
const { getSessionUser } = require('../lib/auth');
const { isUuid } = require('../lib/supermarkets');

const USER_FIELDS = 'id, username, role, status, created_at';
const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
const LIST_LIMIT = 200;

function userView(row, memberships) {
  return {
    id: row.id,
    username: row.username,
    role: row.role,
    status: row.status,
    createdAt: row.created_at,
    supermarkets: memberships || []
  };
}

function normalizeUsername(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function passwordProblem(password) {
  // bcrypt so considera os primeiros 72 bytes.
  if (typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password) > 72) {
    return 'A senha deve ter de 8 a 72 caracteres.';
  }
  return '';
}

async function loadMemberships(ids) {
  const map = {};
  if (!ids.length) return map;

  const { data, error } = await db()
    .from('supermarket_members')
    .select('user_id, role, supermarket:supermarkets(id, name, slug, status)')
    .in('user_id', ids);

  if (error) throw new Error(`listar vinculos: ${error.message}`);

  for (const row of data || []) {
    if (!row.supermarket) continue;
    (map[row.user_id] = map[row.user_id] || []).push({
      id: row.supermarket.id,
      name: row.supermarket.name,
      slug: row.supermarket.slug,
      status: row.supermarket.status,
      role: row.role
    });
  }

  for (const list of Object.values(map)) {
    list.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }
  return map;
}

async function loadUser(id) {
  if (!isUuid(id)) return null;

  const { data, error } = await db()
    .from('users')
    .select(USER_FIELDS)
    .eq('id', id)
    .maybeSingle();

  if (error) throw new Error(`ler usuario: ${error.message}`);
  return data || null;
}

// Encerra todas as sessoes do usuario (bloqueio e troca de senha).
async function revokeSessions(userId) {
  const { error } = await db()
    .from('sessions')
    .update({ revoked_at: new Date().toISOString() })
    .eq('user_id', userId)
    .is('revoked_at', null);

  if (error) throw new Error(`revogar sessoes: ${error.message}`);
}

async function viewOf(row) {
  const map = await loadMemberships([row.id]);
  return userView(row, map[row.id]);
}

async function listUsers(req, res) {
  const url = new URL(req.url, 'http://localhost');
  // So caracteres validos em username; "_" e curinga no LIKE, entao e escapado.
  const q = String(url.searchParams.get('q') || '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 32)
    .replace(/_/g, '\\_');

  let query = db().from('users').select(USER_FIELDS);
  if (q) query = query.ilike('username', `%${q}%`);

  const { data, error } = await query.order('username', { ascending: true }).limit(LIST_LIMIT);
  if (error) throw new Error(`listar usuarios: ${error.message}`);

  const rows = data || [];
  const map = await loadMemberships(rows.map((row) => row.id));

  return json(res, 200, {
    users: rows.map((row) => userView(row, map[row.id])),
    limited: rows.length >= LIST_LIMIT
  });
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return json(res, 405, { error: 'Metodo nao permitido.' });
  }

  try {
    const me = await getSessionUser(req);
    if (!me) return json(res, 401, { error: 'Nao autenticado.' });
    if (me.role !== 'global_admin') {
      return json(res, 403, { error: 'Somente o Administrador Global gerencia usuarios.' });
    }

    if (req.method === 'GET') return await listUsers(req, res);

    let body;
    try {
      body = await readJson(req);
    } catch (err) {
      return json(res, 400, { error: 'Dados invalidos.' });
    }

    const action = typeof body.action === 'string' ? body.action : 'create';

    if (action === 'create') {
      const username = normalizeUsername(body.username);
      if (!USERNAME_RE.test(username)) {
        return json(res, 400, {
          error: 'Usuario invalido. Use de 3 a 32 caracteres: letras sem acento, numeros, ponto, hifen ou sublinhado.'
        });
      }
      const problem = passwordProblem(body.password);
      if (problem) return json(res, 400, { error: problem });

      // O papel e fixo: esta rota nunca cria administrador.
      const { data, error } = await db()
        .from('users')
        .insert({
          username,
          password_hash: await bcrypt.hash(body.password, 12),
          role: 'user',
          status: 'active',
          password_changed_at: new Date().toISOString(),
          created_by: me.id
        })
        .select(USER_FIELDS)
        .single();

      if (error && error.code === '23505') {
        return json(res, 409, { error: `O usuario "${username}" ja existe.` });
      }
      if (error) throw new Error(`criar usuario: ${error.message}`);

      return json(res, 201, { user: userView(data, []) });
    }

    if (!['update', 'block', 'unblock', 'reset_password'].includes(action)) {
      return json(res, 400, { error: 'Acao invalida.' });
    }

    const target = await loadUser(body.id);
    if (!target) return json(res, 404, { error: 'Usuario nao encontrado.' });
    const isSelf = target.id === me.id;

    if (action === 'update') {
      const username = normalizeUsername(body.username);
      if (!USERNAME_RE.test(username)) {
        return json(res, 400, {
          error: 'Usuario invalido. Use de 3 a 32 caracteres: letras sem acento, numeros, ponto, hifen ou sublinhado.'
        });
      }

      const { data, error } = await db()
        .from('users')
        .update({ username })
        .eq('id', target.id)
        .select(USER_FIELDS)
        .maybeSingle();

      if (error && error.code === '23505') {
        return json(res, 409, { error: `O usuario "${username}" ja existe.` });
      }
      if (error) throw new Error(`editar usuario: ${error.message}`);
      if (!data) return json(res, 404, { error: 'Usuario nao encontrado.' });

      return json(res, 200, { user: await viewOf(data) });
    }

    if (action === 'block') {
      if (isSelf) {
        return json(res, 409, { error: 'Voce nao pode bloquear a sua propria conta.' });
      }

      const { data, error } = await db()
        .from('users')
        .update({ status: 'blocked' })
        .eq('id', target.id)
        .select(USER_FIELDS)
        .maybeSingle();

      if (error) throw new Error(`bloquear usuario: ${error.message}`);
      if (!data) return json(res, 404, { error: 'Usuario nao encontrado.' });

      await revokeSessions(target.id);
      return json(res, 200, { user: await viewOf(data) });
    }

    if (action === 'unblock') {
      const { data, error } = await db()
        .from('users')
        .update({ status: 'active' })
        .eq('id', target.id)
        .select(USER_FIELDS)
        .maybeSingle();

      if (error) throw new Error(`desbloquear usuario: ${error.message}`);
      if (!data) return json(res, 404, { error: 'Usuario nao encontrado.' });

      return json(res, 200, { user: await viewOf(data) });
    }

    // reset_password
    const problem = passwordProblem(body.password);
    if (problem) return json(res, 400, { error: problem });

    const { error } = await db()
      .from('users')
      .update({
        password_hash: await bcrypt.hash(body.password, 12),
        password_changed_at: new Date().toISOString()
      })
      .eq('id', target.id);

    if (error) throw new Error(`redefinir senha: ${error.message}`);

    // A senha antiga deixa de valer em todo lugar. A propria sessao do
    // administrador continua, para ele nao ser deslogado ao trocar a propria senha.
    if (!isSelf) await revokeSessions(target.id);

    return json(res, 200, { ok: true });
  } catch (err) {
    console.error('[users]', err.message);
    return json(res, 500, { error: 'Falha interna. Tente de novo.' });
  }
};
