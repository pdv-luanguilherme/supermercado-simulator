'use strict';

// Regras das partidas (supermercados). Roda SOMENTE no servidor.
// A permissao NUNCA vem do frontend: o vinculo e conferido aqui,
// em public.supermarket_members, a cada pedido.

const { db } = require('./db');
const { parseCookies, cookieAttributes } = require('./auth');

const SELECTED_COOKIE = 'smsm';
const SELECTED_HOURS = Number(process.env.SESSION_TTL_HOURS) > 0
  ? Number(process.env.SESSION_TTL_HOURS)
  : 168;

const STATUSES = ['pending', 'active', 'paused', 'closed'];

// Ciclo de vida: criar -> pending -> iniciar -> active <-> paused; encerrar -> closed.
// Encerrada nao reabre.
const TRANSITIONS = {
  pending: ['active', 'closed'],
  active: ['paused', 'closed'],
  paused: ['active', 'closed'],
  closed: []
};

function canTransition(from, to) {
  return Boolean(TRANSITIONS[from] && TRANSITIONS[from].includes(to));
}
const SLUG_RE = /^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FIELDS = [
  'id', 'slug', 'name', 'description', 'logo_url',
  'primary_color', 'secondary_color', 'status',
  'created_at', 'started_at', 'paused_at', 'closed_at'
].join(', ');

function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

function clean(value, max) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, max);
}

function toSlug(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

function toColor(value, fallback) {
  const raw = String(value || '').trim().replace(/^#/, '').toLowerCase();
  return /^[0-9a-f]{6}$/.test(raw) ? `#${raw}` : fallback;
}

// Valida o corpo de criacao/edicao. Devolve { value } ou { error }.
function validateFields(body) {
  const source = body && typeof body === 'object' ? body : {};

  const name = clean(source.name, 80);
  const description = clean(source.description, 300);
  const logo = clean(source.logoUrl !== undefined ? source.logoUrl : source.logo_url, 300);
  const slug = toSlug(source.slug || name);

  if (name.length < 2) {
    return { error: 'Informe o nome do supermercado (2 a 80 caracteres).' };
  }
  if (!SLUG_RE.test(slug)) {
    return { error: 'Identificador invalido. Use de 2 a 40 letras minusculas, numeros ou hifen.' };
  }
  if (logo && !/^https?:\/\/\S+$/i.test(logo)) {
    return { error: 'O logotipo deve ser um endereco que comece com http:// ou https://.' };
  }

  const value = {
    name,
    slug,
    description: description || null,
    logo_url: logo || null,
    primary_color: toColor(source.primaryColor || source.primary_color, '#12805a'),
    secondary_color: toColor(source.secondaryColor || source.secondary_color, '#0d6044')
  };

  return { value };
}

function publicView(row, role) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description || null,
    logoUrl: row.logo_url || null,
    primaryColor: row.primary_color,
    secondaryColor: row.secondary_color,
    status: row.status,
    createdAt: row.created_at,
    startedAt: row.started_at || null,
    role: role || null
  };
}

async function loadSupermarket(id) {
  if (!isUuid(id)) return null;

  const { data, error } = await db()
    .from('supermarkets')
    .select(FIELDS)
    .eq('id', id)
    .maybeSingle();

  if (error) throw new Error(`ler supermercado: ${error.message}`);
  return data || null;
}

async function memberRole(userId, supermarketId) {
  const { data, error } = await db()
    .from('supermarket_members')
    .select('role')
    .eq('supermarket_id', supermarketId)
    .eq('user_id', userId)
    .maybeSingle();

  if (error) throw new Error(`ler vinculo: ${error.message}`);
  return data ? data.role : null;
}

// Papel do usuario naquela partida: 'global_admin', 'admin', 'player' ou null.
async function accessRole(user, supermarketId) {
  if (user.role === 'global_admin') return 'global_admin';
  return memberRole(user.id, supermarketId);
}

async function listSupermarkets(user) {
  if (user.role === 'global_admin') {
    const { data, error } = await db()
      .from('supermarkets')
      .select(FIELDS)
      .order('name', { ascending: true });

    if (error) throw new Error(`listar supermercados: ${error.message}`);
    return (data || []).map((row) => publicView(row, 'global_admin'));
  }

  const { data, error } = await db()
    .from('supermarket_members')
    .select(`role, supermarket:supermarkets(${FIELDS})`)
    .eq('user_id', user.id);

  if (error) throw new Error(`listar supermercados: ${error.message}`);

  return (data || [])
    .filter((row) => row.supermarket)
    .map((row) => publicView(row.supermarket, row.role))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

// Partida escolhida na sessao, ja revalidada: existe, o usuario tem vinculo
// e ela esta ativa. Todo modulo operacional futuro deve entrar por aqui.
// Devolve { supermarket, role } ou { supermarket: null, reason }.
async function resolveCurrent(req, user) {
  const id = selectedId(req);
  if (!id) return { supermarket: null, reason: 'none' };

  const supermarket = await loadSupermarket(id);
  if (!supermarket) return { supermarket: null, reason: 'missing' };

  const role = await accessRole(user, supermarket.id);
  if (!role) return { supermarket: null, reason: 'no_access' };

  if (supermarket.status !== 'active') {
    return { supermarket: null, reason: supermarket.status };
  }

  return { supermarket, role };
}

function selectedId(req) {
  const value = parseCookies(req)[SELECTED_COOKIE];
  return isUuid(value) ? value : null;
}

function setSelectedCookie(res, req, id) {
  res.setHeader(
    'Set-Cookie',
    `${SELECTED_COOKIE}=${id}; ${cookieAttributes(req, SELECTED_HOURS * 3600)}`
  );
}

function clearSelectedCookie(res, req) {
  res.setHeader('Set-Cookie', `${SELECTED_COOKIE}=; ${cookieAttributes(req, 0)}`);
}

module.exports = {
  STATUSES,
  TRANSITIONS,
  canTransition,
  resolveCurrent,
  SELECTED_COOKIE,
  FIELDS,
  isUuid,
  toSlug,
  validateFields,
  publicView,
  loadSupermarket,
  memberRole,
  accessRole,
  listSupermarkets,
  selectedId,
  setSelectedCookie,
  clearSelectedCookie
};
