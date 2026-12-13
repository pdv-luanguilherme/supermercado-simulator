'use strict';

// POST /api/users  { username, password }  -> cria uma conta comum
// Somente global_admin. Nao existe cadastro publico.

const bcrypt = require('bcryptjs');
const { db } = require('../lib/db');
const { json, onlyMethod, readJson } = require('../lib/http');
const { getSessionUser } = require('../lib/auth');

module.exports = async function handler(req, res) {
  if (!onlyMethod(req, res, 'POST')) return;

  try {
    const user = await getSessionUser(req);
    if (!user) return json(res, 401, { error: 'Nao autenticado.' });
    if (user.role !== 'global_admin') {
      return json(res, 403, { error: 'Somente o Administrador Global pode criar usuarios.' });
    }

    let body;
    try {
      body = await readJson(req);
    } catch (err) {
      return json(res, 400, { error: 'Dados invalidos.' });
    }

    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
      return json(res, 400, {
        error: 'Usuario invalido. Use de 3 a 32 caracteres: letras sem acento, numeros, ponto, hifen ou sublinhado.'
      });
    }
    // bcrypt so considera os primeiros 72 bytes.
    if (password.length < 8 || Buffer.byteLength(password) > 72) {
      return json(res, 400, { error: 'A senha deve ter de 8 a 72 caracteres.' });
    }

    // O papel e fixo: esta rota nunca cria administrador.
    const { error } = await db()
      .from('users')
      .insert({
        username,
        password_hash: await bcrypt.hash(password, 12),
        role: 'user',
        status: 'active',
        password_changed_at: new Date().toISOString(),
        created_by: user.id
      });

    if (error && error.code === '23505') {
      return json(res, 409, { error: `O usuario "${username}" ja existe.` });
    }
    if (error) throw new Error(`criar usuario: ${error.message}`);

    return json(res, 201, { user: { username, role: 'user' } });
  } catch (err) {
    console.error('[users]', err.message);
    return json(res, 500, { error: 'Falha interna. Tente de novo.' });
  }
};
