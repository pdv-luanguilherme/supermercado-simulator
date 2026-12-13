'use strict';

// Sessao: token no cookie, hash SHA-256 no banco.
// O cookie vale para o dominio e para todos os subdominios configurados.

const crypto = require('crypto');
const { db } = require('./db');

const COOKIE_NAME = 'smsid';
const TTL_HOURS = Number(process.env.SESSION_TTL_HOURS) > 0
  ? Number(process.env.SESSION_TTL_HOURS)
  : 168;

// Hash de referencia: usado para gastar o mesmo tempo quando o usuario nao existe.
const DUMMY_HASH = '$2a$12$nGiSy/IFfKKWdWb9iRYqPe2I6BItlr/t2pSmNAnPnDpfNrnWvLYTG';

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};

  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(part.slice(index + 1).trim());
    } catch (err) {
      out[name] = part.slice(index + 1).trim();
    }
  }

  return out;
}

function isHttps(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  return proto === 'https';
}

function cookieAttributes(req, maxAgeSeconds) {
  const parts = ['Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`];
  if (isHttps(req)) parts.push('Secure');

  const domain = (process.env.COOKIE_DOMAIN || '').trim();
  if (domain) parts.push(`Domain=${domain}`);

  return parts.join('; ');
}

function setSessionCookie(res, req, token) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=${token}; ${cookieAttributes(req, TTL_HOURS * 3600)}`);
}

function clearSessionCookie(res, req) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; ${cookieAttributes(req, 0)}`);
}

async function createSession(req, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || null;
  const userAgent = String(req.headers['user-agent'] || '').slice(0, 300) || null;

  const { error } = await db().from('sessions').insert({
    user_id: userId,
    token_hash: hashToken(token),
    expires_at: new Date(Date.now() + TTL_HOURS * 3600 * 1000).toISOString(),
    ip,
    user_agent: userAgent
  });

  if (error) throw new Error(`criar sessao: ${error.message}`);

  // Limpeza oportunista das sessoes vencidas deste usuario.
  // Com await: na Vercel a funcao pode congelar depois da resposta.
  // Falha aqui nao quebra o login.
  await db()
    .from('sessions')
    .delete()
    .eq('user_id', userId)
    .lt('expires_at', new Date().toISOString())
    .then(() => {}, () => {});

  return token;
}

async function getSessionUser(req) {
  const token = parseCookies(req)[COOKIE_NAME];
  if (!token || token.length > 200) return null;

  const { data, error } = await db()
    .from('sessions')
    .select('id, user_id, expires_at, revoked_at, last_seen_at')
    .eq('token_hash', hashToken(token))
    .maybeSingle();

  if (error) throw new Error(`ler sessao: ${error.message}`);
  if (!data || data.revoked_at) return null;
  if (new Date(data.expires_at).getTime() <= Date.now()) return null;

  const { data: user, error: userError } = await db()
    .from('users')
    .select('id, username, role, status')
    .eq('id', data.user_id)
    .maybeSingle();

  if (userError) throw new Error(`ler usuario: ${userError.message}`);
  if (!user || user.status !== 'active') return null;

  // Atualiza o ultimo acesso no maximo uma vez por hora.
  // Com await: na Vercel a funcao pode congelar depois da resposta.
  if (Date.now() - new Date(data.last_seen_at).getTime() > 3600 * 1000) {
    await db()
      .from('sessions')
      .update({ last_seen_at: new Date().toISOString() })
      .eq('id', data.id)
      .then(() => {}, () => {});
  }

  return { id: user.id, username: user.username, role: user.role };
}

async function revokeSession(req) {
  const token = parseCookies(req)[COOKIE_NAME];
  if (!token) return;

  const { error } = await db()
    .from('sessions')
    .update({ revoked_at: new Date().toISOString() })
    .eq('token_hash', hashToken(token))
    .is('revoked_at', null);

  if (error) throw new Error(`revogar sessao: ${error.message}`);
}

module.exports = {
  COOKIE_NAME,
  DUMMY_HASH,
  hashToken,
  parseCookies,
  cookieAttributes,
  createSession,
  getSessionUser,
  revokeSession,
  setSessionCookie,
  clearSessionCookie
};
