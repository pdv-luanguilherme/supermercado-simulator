'use strict';

// Credencial da maquininha. Roda SOMENTE no servidor.
//
// O aparelho nao tem login de operador. Ele recebe um token proprio no
// momento da vinculacao (codigo temporario de 6 digitos) e o envia em
// cada pedido: Authorization: Bearer <token>.
//
// O token nunca e gravado: o banco guarda so o hash SHA-256.
// Revogar a maquininha invalida o token na hora.
// O id da partida NUNCA serve como credencial.

const crypto = require('crypto');
const { db } = require('./db');

const CODE_RE = /^\d{6}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{20,200}$/;
const LABEL_MAX = 40;
const TOUCH_MINUTES = 5;

const hash = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('base64url');

function bearer(req) {
  const header = String((req.headers && req.headers.authorization) || '').trim();
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match && TOKEN_RE.test(match[1]) ? match[1] : '';
}

function storeView(store) {
  if (!store) return null;
  return {
    id: store.id,
    name: store.name,
    slug: store.slug,
    primaryColor: store.primary_color,
    secondaryColor: store.secondary_color
  };
}

function view(terminal, store) {
  return {
    id: terminal.id,
    label: terminal.label,
    status: terminal.status,
    createdAt: terminal.created_at,
    lastSeenAt: terminal.last_seen_at,
    store: storeView(store)
  };
}

// Vincula a maquininha com o codigo temporario. Devolve { token, terminal }
// ou { error }. O codigo e consumido de forma atomica: uso unico.
async function pair(rawCode, rawLabel) {
  const code = String(rawCode || '').replace(/\D/g, '').slice(0, 6);
  if (!CODE_RE.test(code)) return { error: 'O código tem 6 dígitos.' };

  const label = String(rawLabel || '').trim().slice(0, LABEL_MAX) || 'Maquininha';
  if (label.length < 2) return { error: 'Informe um nome de 2 a 40 caracteres.' };

  const now = new Date().toISOString();
  const { data: found, error } = await db()
    .from('terminal_pairing_codes')
    .select('id, supermarket_id, expires_at')
    .eq('code_hash', hash(code))
    .is('used_at', null)
    .gt('expires_at', now)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw new Error(`ler codigo: ${error.message}`);
  if (!found) return { error: 'Código inválido ou vencido. Gere outro no supermercado.' };

  // Consome o codigo: dois aparelhos nao usam o mesmo codigo.
  const { data: used, error: useError } = await db()
    .from('terminal_pairing_codes')
    .update({ used_at: new Date().toISOString() })
    .eq('id', found.id)
    .is('used_at', null)
    .select('id')
    .maybeSingle();

  if (useError) throw new Error(`usar codigo: ${useError.message}`);
  if (!used) return { error: 'Este código já foi usado. Gere outro no supermercado.' };

  const { data: store, error: storeError } = await db()
    .from('supermarkets')
    .select('id, name, slug, status, primary_color, secondary_color')
    .eq('id', found.supermarket_id)
    .maybeSingle();

  if (storeError) throw new Error(`ler supermercado: ${storeError.message}`);
  if (!store) return { error: 'Supermercado não encontrado.' };
  if (store.status !== 'active') return { error: 'A partida não está ativa.' };

  const token = newToken();
  const { data: terminal, error: insertError } = await db()
    .from('terminals')
    .insert({ supermarket_id: store.id, label, token_hash: hash(token) })
    .select('id, supermarket_id, label, status, created_at, last_seen_at')
    .maybeSingle();

  if (insertError) throw new Error(`criar terminal: ${insertError.message}`);

  await db()
    .from('terminal_pairing_codes')
    .update({ used_terminal_id: terminal.id })
    .eq('id', found.id)
    .then(() => {}, () => {});

  return { token, terminal: view(terminal, store) };
}

// Confere o token do aparelho e a partida. Devolve { terminal, store }
// ou { error, status }.
async function authenticate(req) {
  const token = bearer(req);
  if (!token) return { error: 'Maquininha não conectada.', status: 401 };

  const { data: terminal, error } = await db()
    .from('terminals')
    .select('id, supermarket_id, label, status, created_at, last_seen_at, revoked_at')
    .eq('token_hash', hash(token))
    .maybeSingle();

  if (error) throw new Error(`ler terminal: ${error.message}`);
  if (!terminal) return { error: 'Maquininha não reconhecida. Conecte de novo.', status: 401 };
  if (terminal.status !== 'active' || terminal.revoked_at) {
    return { error: 'Esta maquininha foi revogada. Conecte outra.', status: 401 };
  }

  const { data: store, error: storeError } = await db()
    .from('supermarkets')
    .select('id, name, slug, status, primary_color, secondary_color')
    .eq('id', terminal.supermarket_id)
    .maybeSingle();

  if (storeError) throw new Error(`ler supermercado: ${storeError.message}`);
  if (!store) return { error: 'Supermercado não encontrado.', status: 403 };
  if (store.status !== 'active') return { error: 'A partida não está ativa.', status: 403 };

  // Ultimo acesso, no maximo uma vez a cada 5 minutos.
  if (Date.now() - new Date(terminal.last_seen_at).getTime() > TOUCH_MINUTES * 60 * 1000) {
    await db()
      .from('terminals')
      .update({ last_seen_at: new Date().toISOString() })
      .eq('id', terminal.id)
      .then(() => {}, () => {});
  }

  return { terminal, store };
}

async function revoke(terminalId) {
  const { data, error } = await db()
    .from('terminals')
    .update({ status: 'revoked', revoked_at: new Date().toISOString() })
    .eq('id', terminalId)
    .eq('status', 'active')
    .select('id')
    .maybeSingle();

  if (error) throw new Error(`revogar terminal: ${error.message}`);
  return Boolean(data);
}

module.exports = { pair, authenticate, revoke, view, storeView, hash, newToken };
