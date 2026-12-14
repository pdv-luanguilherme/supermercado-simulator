'use strict';

// GET  /api/products?supermarketId[&id | &q&category&status&page]
// GET  /api/products?supermarketId&view=pdv[&q]                       busca do caixa
// POST /api/products  { action: create|update|set_status|preview|import, supermarketId, ... }
// POST /api/products  { action: cart, supermarketId, items: [{ id, quantity }] }
// GET  /api/products?supermarketId&view=sale&request=<uuid>            venda ja registrada
// POST /api/products  { action: finalize, supermarketId, requestId, items, payments, expectedTotal }
// A partida vem SEMPRE do cookie, revalidada no servidor. O supermarketId
// enviado so serve para recusar pedidos de uma aba desatualizada.

const { db } = require('../lib/db');
const { json, readJson } = require('../lib/http');
const { getSessionUser } = require('../lib/auth');
const { resolveCurrent, isUuid } = require('../lib/supermarkets');
const { UNITS, FIELDS, plain, validateProduct } = require('../lib/products');
const { buildPlan } = require('../lib/import');
const { SheetError } = require('../lib/spreadsheet');
const { parseItems, buildCart, searchProducts } = require('../lib/pdv');
const { finalize, findSale } = require('../lib/sales');

const PAGE_SIZE = 50;
const MAX_FILE = 3 * 1024 * 1024;
const DUPLICATE = 'Já existe um produto com esse código de barras neste supermercado.';

function fail(error, context) {
  throw new Error(`${context}: ${error.message}`);
}

async function list(res, storeId, params) {
  let query = db().from('products').select(FIELDS, { count: 'exact' }).eq('supermarket_id', storeId);
  const q = plain(params.get('q') || '').trim().slice(0, 80);
  if (q) query = query.ilike('search_text', `%${q.replace(/[\\%_]/g, '\\$&')}%`);
  if (params.get('category')) query = query.eq('category', params.get('category'));
  if (params.get('status') === 'active') query = query.eq('active', true);
  if (params.get('status') === 'inactive') query = query.eq('active', false);

  const page = Math.min(Math.max(parseInt(params.get('page'), 10) || 1, 1), 10000);
  const { data, error, count } = await query.order('name').order('id')
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  if (error && error.code !== 'PGRST103') fail(error, 'listar produtos'); // PGRST103: pagina alem do fim

  const categories = await db().rpc('product_categories', { p_supermarket: storeId });
  if (categories.error) fail(categories.error, 'listar categorias');

  return json(res, 200, {
    products: data || [], total: count || 0, page, pageSize: PAGE_SIZE,
    categories: categories.data || [], units: UNITS
  });
}

async function save(res, storeId, userId, body) {
  if (body.action === 'set_status') {
    if (!isUuid(body.id) || typeof body.active !== 'boolean') return json(res, 400, { error: 'Dados inválidos.' });
    const { data, error } = await db().from('products').update({ active: body.active })
      .eq('id', body.id).eq('supermarket_id', storeId).select(FIELDS).maybeSingle();
    if (error) fail(error, 'mudar status');
    return data ? json(res, 200, { product: data }) : json(res, 404, { error: 'Produto não encontrado.' });
  }

  const creating = body.action === 'create';
  if (!creating && !isUuid(body.id)) return json(res, 400, { error: 'Dados inválidos.' });
  const check = validateProduct(body.product || {}, { creating });
  if (check.error) return json(res, 400, { error: check.error });

  const query = creating
    ? db().from('products').insert({ ...check.value, supermarket_id: storeId, created_by: userId })
    // updated_at: nao sobrescreve a edicao feita por outra pessoa.
    : db().from('products').update(check.value).eq('id', body.id).eq('supermarket_id', storeId)
      .eq('updated_at', String(body.updatedAt || ''));
  const { data, error } = await query.select(FIELDS).maybeSingle();

  if (error && error.code === '23505') return json(res, 409, { error: DUPLICATE });
  if (error) fail(error, 'salvar produto');
  if (!data) return json(res, 409, { error: 'O produto mudou desde que foi aberto. Feche e abra de novo.' });
  return json(res, creating ? 201 : 200, { product: data });
}

async function importFile(res, storeId, userId, body) {
  const buffer = Buffer.from(String(body.file || ''), 'base64');
  if (!buffer.length || buffer.length > MAX_FILE) return json(res, 400, { error: 'Envie um arquivo de até 3 MB.' });

  let plan;
  try {
    plan = await buildPlan(storeId, body.filename, buffer);
  } catch (err) {
    if (err instanceof SheetError) return json(res, 400, { error: err.message });
    throw err;
  }
  if (body.action === 'preview') return json(res, 200, plan.preview);

  const changed = 'O catálogo mudou desde a prévia. Nada foi importado. Revise a nova prévia.';
  if (body.token !== plan.preview.token) return json(res, 409, { error: changed });

  const { data, error } = await db().rpc('import_products', {
    p_supermarket: storeId, p_user: userId, p_new: plan.inserts, p_updates: plan.updates
  });
  if (error) {
    if (error.code === '23505' || /CATALOGO_MUDOU/.test(error.message)) return json(res, 409, { error: changed });
    fail(error, 'importar');
  }
  return json(res, 200, {
    imported: data.imported, updated: data.updated,
    rejected: plan.preview.summary.error, unchanged: plan.preview.summary.unchanged
  });
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return json(res, 405, { error: 'Método não permitido.' });
  }

  try {
    const user = await getSessionUser(req);
    if (!user) return json(res, 401, { error: 'Não autenticado.' });

    const current = await resolveCurrent(req, user); // confere vinculo e partida ativa
    if (!current.supermarket) {
      return json(res, 403, { error: 'Escolha um supermercado ativo ao qual você tenha acesso.', reason: current.reason });
    }
    const storeId = current.supermarket.id;

    let body = {};
    if (req.method === 'POST') {
      try {
        body = await readJson(req, 4.3 * 1024 * 1024);
      } catch (err) {
        return json(res, 400, { error: 'Dados inválidos ou arquivo grande demais.' });
      }
    }
    const params = new URL(req.url, 'http://local').searchParams;
    const asked = req.method === 'GET' ? params.get('supermarketId') : body.supermarketId;
    if (asked !== storeId) {
      return json(res, 409, { error: 'O supermercado selecionado mudou em outra aba. Atualize a página.' });
    }

    if (req.method === 'GET') {
      if (params.get('view') === 'pdv') return json(res, 200, await searchProducts(storeId, params.get('q')));
      if (params.get('view') === 'sale') return json(res, ...await findSale(storeId, params.get('request')));
      if (!params.get('id')) return await list(res, storeId, params);
      if (!isUuid(params.get('id'))) return json(res, 404, { error: 'Produto não encontrado.' });
      const { data, error } = await db().from('products').select(FIELDS)
        .eq('id', params.get('id')).eq('supermarket_id', storeId).maybeSingle();
      if (error) fail(error, 'ler produto');
      return data ? json(res, 200, { product: data }) : json(res, 404, { error: 'Produto não encontrado.' });
    }

    if (body.action === 'finalize') return json(res, ...await finalize(storeId, user.id, body));
    // Apenas calcula: nao grava venda nem baixa estoque.
    if (body.action === 'cart') {
      const check = parseItems(body.items);
      if (check.error) return json(res, 400, { error: check.error });
      return json(res, 200, await buildCart(storeId, check.items));
    }
    if (['create', 'update', 'set_status'].includes(body.action)) return await save(res, storeId, user.id, body);
    if (['preview', 'import'].includes(body.action)) return await importFile(res, storeId, user.id, body);
    return json(res, 400, { error: 'Ação desconhecida.' });
  } catch (err) {
    console.error('[products]', err.message);
    return json(res, 500, { error: 'Falha interna. Nada foi alterado. Confira se o sql/005 foi executado.' });
  }
};
