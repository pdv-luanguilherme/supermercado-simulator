'use strict';

// POST /api/auth/login  { username, password }

const bcrypt = require('bcryptjs');
const { db } = require('../../lib/db');
const { json, onlyMethod, readJson } = require('../../lib/http');
const { DUMMY_HASH, createSession, setSessionCookie } = require('../../lib/auth');

const INVALID = 'Usuario ou senha invalidos.';

module.exports = async function handler(req, res) {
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
};
