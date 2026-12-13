'use strict';

// Sessao: token no cookie, hash SHA-256 no banco.
// O cookie vale para o dominio e para todos os subdominios configurados.
//
// Diagnostico: cada recusa da sessao grava um motivo no log do servidor
// (no_cookie, not_found, expired, revoked, user_missing, user_inactive).
// O token e o cookie completo nunca vao para o log.

const crypto = require('crypto');
const { db } = require('./db');

const COOKIE_NAME = 'smsid';
const TTL_HOURS = Number(process.env.SESSION_TTL_HOURS) > 0
  ? Number(process.env.SESSION_TTL_HOURS)
  : 168;

// Hash de referencia: usado para gastar o mesmo tempo quando o usuario nao existe.
const DUMMY_HASH = '$2a$12$nGiSy/IFfKKWdWb9iRYqPe2I6BItlr/t2pSmNAnPnDpfNrnWvLYTG';

function logAuth(event, data) {
  const extra = data && Object.keys(data).length ? ` ${JSON.stringify(data)}` : '';
  console.log(`[auth] ${event}${extra}`);
}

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
    let value = part.slice(index + 1).trim();
    try {
      value = decodeURIComponent(value);
    } catch (err) {
      // Mantem o valor cru quando nao for percent-encoded.
    }
    // Remove aspas: alguns clientes gravam o valor entre aspas.
    out[name] = value.replace(/^"(.*)"$/, '$1').trim();
  }

  return out;
}

function isHttps(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  return proto === 'https';
}

// O navegador descarta o cookie quando o Domain nao cobre o host da pagina.
// Por isso o Domain configurado so e enviado quando combina com o host do pedido.
function cookieDomain(req) {
  const configured = (process.env.COOKIE_DOMAIN || '').trim().replace(/^\./, '');
  if (!configured) return '';

  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .split(':')[0]
    .toLowerCase();

  if (!host) return configured;
  if (host === configured || host.endsWith(`.${configured}`)) return configured;

  logAuth('cookie_domain_ignored', { domain: configured, host });
  return '';
}

function cookieAttributes(req, maxAgeSeconds) {
  const parts = ['Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`];
  if (isHttps(req)) parts.push('Secure');

  const domain = cookieDomain(req);
  if (domain) parts.push(`Domain=${domain}`);

  return parts.join('; ');
}

function setSessionCookie(res, req, token) {
  const attributes = cookieAttributes(req, TTL_HOURS * 3600);
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=${token}; ${attributes}`);
  logAuth('cookie_set', { attributes, tokenLength: token.length });
}

function clearSessionCookie(res, req) {
  const attributes = cookieAttributes(req, 0);
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; ${attributes}`);
  logAuth('cookie_clear', { attributes });
}

async function createSession(req, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || null;
  const userAgent = String(req.headers['user-agent'] || '').slice(0, 300) || null;
  const expiresAt = new Date(Date.now() + TTL_HOURS * 3600 * 1000).toISOString();

  const { error } = await db().from('sessions').insert({
    user_id: userId,
    token_hash: hashToken(token),
    expires_at: expiresAt,
    ip,
    user_agent: userAgent
  });

  if (error) throw new Error(`criar sessao: ${error.message}`);

  logAuth('session_created', { userId, expiresAt });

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

// Devolve { user, reason }. Motivo 'ok' quando a sessao vale.
// Erro de banco continua sendo erro (HTTP 500), nunca sessao expirada.
async function getSession(req) {
  const token = parseCookies(req)[COOKIE_NAME];

  if (!token) {
    logAuth('session_reject', { reason: 'no_cookie' });
    return { user: null, reason: 'no_cookie' };
  }

  if (token.length > 200) {
    logAuth('session_reject', { reason: 'bad_token' });
    return { user: null, reason: 'bad_token' };
  }

  const { data, error } = await db()
    .from('sessions')
    .select('id, user_id, expires_at, revoked_at, last_seen_at')
    .eq('token_hash', hashToken(token))
    .maybeSingle();

  if (error) {
    logAuth('session_reject', { reason: 'lookup_error', message: error.message });
    throw new Error(`ler sessao: ${error.message}`);
  }

  if (!data) {
    logAuth('session_reject', { reason: 'not_found' });
    return { user: null, reason: 'not_found' };
  }

  if (data.revoked_at) {
    logAuth('session_reject', { reason: 'revoked', sessionId: data.id });
    return { user: null, reason: 'revoked' };
  }

  if (new Date(data.expires_at).getTime() <= Date.now()) {
    logAuth('session_reject', { reason: 'expired', sessionId: data.id, expiresAt: data.expires_at });
    return { user: null, reason: 'expired' };
  }

  const { data: user, error: userError } = await db()
    .from('users')
    .select('id, username, role, status')
    .eq('id', data.user_id)
    .maybeSingle();

  if (userError) {
    logAuth('session_reject', { reason: 'user_error', message: userError.message });
    throw new Error(`ler usuario: ${userError.message}`);
  }

  if (!user) {
    logAuth('session_reject', { reason: 'user_missing', sessionId: data.id });
    return { user: null, reason: 'user_missing' };
  }

  if (user.status !== 'active') {
    logAuth('session_reject', { reason: 'user_inactive', sessionId: data.id, username: user.username });
    return { user: null, reason: 'user_inactive' };
  }

  // Atualiza o ultimo acesso no maximo uma vez por hora.
  // Com await: na Vercel a funcao pode congelar depois da resposta.
  if (Date.now() - new Date(data.last_seen_at).getTime() > 3600 * 1000) {
    await db()
      .from('sessions')
      .update({ last_seen_at: new Date().toISOString() })
      .eq('id', data.id)
      .then(() => {}, () => {});
  }

  logAuth('session_ok', { sessionId: data.id, username: user.username });

  return {
    user: { id: user.id, username: user.username, role: user.role },
    reason: 'ok'
  };
}

async function getSessionUser(req) {
  const { user } = await getSession(req);
  return user;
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

  logAuth('session_revoked', {});
}

module.exports = {
  COOKIE_NAME,
  DUMMY_HASH,
  hashToken,
  parseCookies,
  cookieAttributes,
  createSession,
  getSession,
  getSessionUser,
  revokeSession,
  setSessionCookie,
  clearSessionCookie
};
