'use strict';

// Acoes de partidas (supermercados) atendidas por api/supermarkets/index.js
// (GET/POST /api/supermarkets) e api/supermarkets/[action].js.
// Os caminhos HTTP continuam os mesmos:
// GET  /api/supermarkets           -> partidas que o usuario pode ver
// POST /api/supermarkets           -> cria uma partida (somente global_admin)
// POST /api/supermarkets/save      { id, name, slug, ... } -> edita (global_admin)
// POST /api/supermarkets/status    { id, status } -> inicia, pausa, reativa ou encerra
// GET  /api/supermarkets/members?id=UUID -> participantes da partida
// POST /api/supermarkets/members   { id, action: 'add' | 'remove' | 'set_role', username, role }
// POST /api/supermarkets/select    { id } -> entra na partida
// GET  /api/supermarkets/current   -> partida escolhida na sessao (ou null)

const { db } = require('./db');
const { json, onlyMethod, readJson } = require('./http');
const { getSessionUser } = require('./auth');
const {
  FIELDS,
  STATUSES,
  accessRole,
  canTransition,
  clearSelectedCookie,
  listSupermarkets,
  loadSupermarket,
  publicView,
  resolveCurrent,
  selectedId,
  setSelectedCookie,
  validateFields
} = require('./supermarkets');

async function index(req, res) {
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

    const check = validateFields(body);
    if (check.error) return json(res, 400, { error: check.error });

    const { data, error } = await db()
      .from('supermarkets')
      .insert({ ...check.value, status: 'pending', created_by: user.id })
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
}

async function save(req, res) {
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
}

async function status(req, res) {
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

    const next = typeof body.status === 'string' ? body.status.trim() : '';
    if (!STATUSES.includes(next)) return json(res, 400, { error: 'Situacao invalida.' });

    const current = await loadSupermarket(body.id);
    if (!current) return json(res, 404, { error: 'Supermercado nao encontrado.' });

    if (current.status === 'closed') {
      return json(res, 409, { error: 'Esta partida foi encerrada e nao pode ser reaberta.' });
    }
    if (current.status === next) {
      return json(res, 409, { error: 'A partida ja esta nessa situacao.' });
    }
    if (!canTransition(current.status, next)) {
      return json(res, 409, { error: 'Mudanca de situacao nao permitida para esta partida.' });
    }

    const now = new Date().toISOString();
    const changes = {
      status: next,
      paused_at: next === 'paused' ? now : null,
      closed_at: next === 'closed' ? now : current.closed_at
    };
    if (next === 'active' && !current.started_at) changes.started_at = now;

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
}

async function findUser(username) {
  const { data, error } = await db()
    .from('users')
    .select('id, username')
    .eq('username', username)
    .maybeSingle();

  if (error) throw new Error(`ler usuario: ${error.message}`);
  return data || null;
}

async function members(req, res) {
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

      const list = (data || [])
        .filter((row) => row.user)
        .map((row) => ({
          id: row.user.id,
          username: row.user.username,
          accountRole: row.user.role,
          role: row.role
        }))
        .sort((a, b) => a.username.localeCompare(b.username, 'pt-BR'));

      return json(res, 200, { members: list });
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
}

async function select(req, res) {
  if (!onlyMethod(req, res, 'POST')) return;

  try {
    const user = await getSessionUser(req);
    if (!user) return json(res, 401, { error: 'Nao autenticado.' });

    let body;
    try {
      body = await readJson(req);
    } catch (err) {
      return json(res, 400, { error: 'Dados invalidos.' });
    }

    const supermarket = await loadSupermarket(body.id);
    if (!supermarket) return json(res, 404, { error: 'Supermercado nao encontrado.' });

    const role = await accessRole(user, supermarket.id);
    if (!role) return json(res, 403, { error: 'Voce nao tem acesso a esta partida.' });

    if (supermarket.status !== 'active') {
      const reasons = {
        pending: 'Esta partida ainda nao foi iniciada.',
        paused: 'Esta partida esta pausada.',
        closed: 'Esta partida foi encerrada.'
      };
      return json(res, 403, { error: reasons[supermarket.status] || 'Esta partida nao esta ativa.' });
    }

    setSelectedCookie(res, req, supermarket.id);
    return json(res, 200, { supermarket: publicView(supermarket, role) });
  } catch (err) {
    console.error('[supermarkets/select]', err.message);
    return json(res, 500, { error: 'Falha interna. Tente de novo.' });
  }
}

async function current(req, res) {
  if (!onlyMethod(req, res, 'GET')) return;

  try {
    const user = await getSessionUser(req);
    if (!user) return json(res, 401, { error: 'Nao autenticado.' });

    const { supermarket, role, reason } = await resolveCurrent(req, user);

    if (!supermarket) {
      // Havia escolha, mas ela nao vale mais: limpa e diz o motivo.
      if (selectedId(req)) clearSelectedCookie(res, req);
      return json(res, 200, { supermarket: null, reason });
    }

    return json(res, 200, { supermarket: publicView(supermarket, role) });
  } catch (err) {
    console.error('[supermarkets/current]', err.message);
    return json(res, 500, { error: 'Falha interna. Tente de novo.' });
  }
}

module.exports = { index, save, status, members, select, current };
