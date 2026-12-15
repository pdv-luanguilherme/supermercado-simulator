'use strict';

// Acoes de autenticacao atendidas por api/auth/[action].js.
// Os caminhos HTTP continuam os mesmos:
// POST /api/auth/login   { username, password }
// POST /api/auth/logout
// GET  /api/auth/me      -> usuario da sessao atual
//
// A rota /api/auth/me e privada de referencia. Toda API privada usa
// getSessionUser. A resposta 401 traz o motivo (no_cookie, not_found,
// expired, ...) para diagnostico, sem expor token, cookie nem chave.

const bcrypt = require('bcryptjs');
const { db } = require('./db');
const { json, onlyMethod, readJson } = require('./http');
const {
  DUMMY_HASH,
  clearSessionCookie,
  createSession,
  getSession,
  revokeSession,
  setSessionCookie
} = require('./auth');

const INVALID = 'Usuario ou senha invalidos.';

async function login(req, res) {
  if (!onlyMethod(req, res, 'POST')) return;

  let body;
  try {
    body = await readJson(req);
  } catch (err) {
    return json(res, 400, { error: 'Dados invalidos.' });
  }

  const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!username || !password) {
    return json(res, 400, { error: 'Informe usuario e senha.' });
  }
  if (username.length > 32 || password.length > 200) {
    return json(res, 401, { error: INVALID });
  }

  try {
    const { data: user, error } = await db()
      .from('users')
      .select('id, username, password_hash, role, status')
      .eq('username', username)
      .maybeSingle();

    if (error) throw new Error(`consulta users: ${error.message}`);

    if (!user) {
      await bcrypt.compare(password, DUMMY_HASH);
      console.log(`[login] 401 usuario=${username} motivo=usuario_inexistente`);
      return json(res, 401, { error: INVALID });
    }

    const passwordOk = await bcrypt.compare(password, user.password_hash);
    if (!passwordOk) {
      console.log(`[login] 401 usuario=${username} motivo=senha_invalida`);
      return json(res, 401, { error: INVALID });
    }

    if (user.status !== 'active') {
      console.log(`[login] 403 usuario=${username} motivo=conta_bloqueada`);
      return json(res, 403, { error: 'Conta bloqueada. Fale com o administrador.' });
    }

    const token = await createSession(req, user.id);
    setSessionCookie(res, req, token);
    console.log(`[login] 200 usuario=${username} sessao_e_cookie_gravados`);

    return json(res, 200, {
      ok: true,
      user: { username: user.username, role: user.role }
    });
  } catch (err) {
    console.error('[login]', err.message);
    return json(res, 500, { error: 'Falha interna. Tente de novo.' });
  }
}

async function logout(req, res) {
  if (!onlyMethod(req, res, 'POST')) return;

  try {
    await revokeSession(req);
  } catch (err) {
    console.error('[logout]', err.message);
  }

  clearSessionCookie(res, req);
  return json(res, 200, { ok: true });
}

async function me(req, res) {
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
}

module.exports = { login, logout, me };
