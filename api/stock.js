'use strict';

// GET /api/stock?supermarketId[&q&page]  (somente consulta)
// A partida vem do cookie, revalidada no servidor. O supermarketId
// enviado so serve para recusar pedidos de uma aba desatualizada.

const { db } = require('../lib/db');
const { json, onlyMethod } = require('../lib/http');
const { getSessionUser } = require('../lib/auth');
const { resolveCurrent } = require('../lib/supermarkets');
const { plain } = require('../lib/products');

const PAGE_SIZE = 50;
const FIELDS = 'id, barcode, name, category, cost_price, stock_qty, min_stock, unit, active';

// Sem estoque: zero. Baixo: acima de zero e ate o minimo.
function situation(product) {
  const qty = Number(product.stock_qty);
  if (qty === 0) return 'out';
  return qty <= Number(product.min_stock) ? 'low' : 'ok';
}

function fail(error, context) {
  throw new Error(`${context}: ${error.message}`);
}

module.exports = async function handler(req, res) {
  if (!onlyMethod(req, res, 'GET')) return;

  try {
    const user = await getSessionUser(req);
    if (!user) return json(res, 401, { error: 'Não autenticado.' });

    const current = await resolveCurrent(req, user); // confere vinculo e partida ativa
    if (!current.supermarket) {
      return json(res, 403, { error: 'Escolha um supermercado ativo ao qual você tenha acesso.', reason: current.reason });
    }
    const storeId = current.supermarket.id;

    const params = new URL(req.url, 'http://local').searchParams;
    if (params.get('supermarketId') !== storeId) {
      return json(res, 409, { error: 'O supermercado selecionado mudou em outra aba. Atualize a página.' });
    }

    let query = db().from('products').select(FIELDS, { count: 'exact' }).eq('supermarket_id', storeId);
    // search_text reune nome, codigo de barras e codigo interno.
    const q = plain(params.get('q') || '').trim().slice(0, 80);
    if (q) query = query.ilike('search_text', `%${q.replace(/[\\%_]/g, '\\$&')}%`);

    const page = Math.min(Math.max(parseInt(params.get('page'), 10) || 1, 1), 10000);
    const list = await query.order('name').order('id')
      .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
    if (list.error && list.error.code !== 'PGRST103') fail(list.error, 'listar estoque'); // pagina alem do fim

    const overview = await db().rpc('stock_overview', { p_supermarket: storeId });
    if (overview.error) fail(overview.error, 'resumir estoque');

    return json(res, 200, {
      summary: overview.data,
      products: (list.data || []).map((product) => ({ ...product, situation: situation(product) })),
      total: list.count || 0, page, pageSize: PAGE_SIZE
    });
  } catch (err) {
    console.error('[stock]', err.message);
    return json(res, 500, { error: 'Falha interna ao consultar o estoque. Confira se o sql/006 foi executado.' });
  }
};
