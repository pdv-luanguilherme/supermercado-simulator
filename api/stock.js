'use strict';

// GET  /api/stock?supermarketId[&q&page]                          saldos
// GET  /api/stock?supermarketId&view=products[&q&all]             selecao de produto
// GET  /api/stock?supermarketId&view=history[&product&type&from&to&page]
// POST /api/stock { supermarketId, productId, type, quantity, reason, detail, expected, requestId }
// A partida vem do cookie, revalidada no servidor. O supermarketId
// enviado so serve para recusar pedidos de uma aba desatualizada.

const { db } = require('../lib/db');
const { json, readJson } = require('../lib/http');
const { getSessionUser } = require('../lib/auth');
const { resolveCurrent, isUuid } = require('../lib/supermarkets');
const { plain, parseField } = require('../lib/products');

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

const TYPES = ['entry', 'exit', 'adjustment'];
const EXIT_REASONS = ['Venda ou retirada', 'Perda', 'Avaria', 'Consumo interno', 'Outros'];
const HISTORY = 'id, movement_type, quantity, qty_before, qty_after, reason, created_by_name, created_at, ' +
  'product:products(name, barcode, unit)';

// Erros levantados por register_stock_movement (sql/007).
const ERRORS = {
  DADOS_INVALIDOS: [400, 'Dados inválidos.'],
  QUANTIDADE_INVALIDA: [400, 'Quantidade inválida.'],
  MOTIVO_OBRIGATORIO: [400, 'Informe o motivo.'],
  PARTIDA_INATIVA: [409, 'A partida não está ativa.'],
  PRODUTO_NAO_ENCONTRADO: [404, 'Produto não encontrado neste supermercado.'],
  PRODUTO_INATIVO: [409, 'Produto inativo não pode ser movimentado.'],
  ESTOQUE_INSUFICIENTE: [409, 'Estoque insuficiente para essa saída.'],
  SALDO_MUDOU: [409, 'O saldo mudou enquanto você conferia. Confira o saldo atualizado e confirme de novo.'],
  SEM_DIFERENCA: [400, 'A quantidade informada é igual ao saldo. Não há o que ajustar.'],
  LIMITE_EXCEDIDO: [400, 'O saldo ultrapassaria o limite permitido.'],
  REQUISICAO_REPETIDA: [409, 'Este formulário já foi registrado. Confira o histórico antes de repetir.']
};

const escapeLike = (text) => text.replace(/[\\%_]/g, '\\$&');

async function pickProducts(res, storeId, params) {
  let query = db().from('products').select('id, barcode, name, unit, stock_qty, active')
    .eq('supermarket_id', storeId);
  if (!params.get('all')) query = query.eq('active', true);
  const q = plain(params.get('q') || '').trim().slice(0, 80);
  if (q) query = query.ilike('search_text', `%${escapeLike(q)}%`);
  const { data, error } = await query.order('name').order('id').range(0, 29);
  if (error) fail(error, 'buscar produtos');
  return json(res, 200, { products: data || [] });
}

async function history(res, storeId, params) {
  let query = db().from('stock_movements').select(HISTORY, { count: 'exact' }).eq('supermarket_id', storeId);
  const product = params.get('product');
  const type = params.get('type');
  if (product) {
    if (!isUuid(product)) return json(res, 400, { error: 'Produto inválido.' });
    query = query.eq('product_id', product);
  }
  if (type) {
    if (!TYPES.includes(type)) return json(res, 400, { error: 'Tipo inválido.' });
    query = query.eq('movement_type', type);
  }
  for (const [name, op] of [['from', 'gte'], ['to', 'lt']]) {
    const value = params.get(name);
    if (!value) continue;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return json(res, 400, { error: 'Período inválido.' });
    query = query[op]('created_at', date.toISOString());
  }
  const page = Math.min(Math.max(parseInt(params.get('page'), 10) || 1, 1), 10000);
  const { data, error, count } = await query.order('created_at', { ascending: false }).order('id')
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  if (error && error.code !== 'PGRST103') fail(error, 'listar historico');
  return json(res, 200, { movements: data || [], total: count || 0, page, pageSize: PAGE_SIZE });
}

async function move(res, storeId, userId, body) {
  const { type, productId, requestId } = body;
  if (!TYPES.includes(type) || !isUuid(productId) || !isUuid(requestId)) {
    return json(res, 400, { error: 'Selecione o produto e preencha o formulário.' });
  }

  const quantity = parseField('stock_qty', body.quantity ?? '');
  if (quantity.error) return json(res, 400, { error: `Quantidade: ${quantity.error}.` });
  if (type !== 'adjustment' && quantity.value === 0) {
    return json(res, 400, { error: 'A quantidade deve ser maior que zero.' });
  }

  const detail = typeof body.detail === 'string' ? body.detail.trim() : '';
  let reason = detail;
  if (type === 'exit') {
    if (!EXIT_REASONS.includes(body.reason)) return json(res, 400, { error: 'Escolha o motivo da saída.' });
    reason = detail ? `${body.reason}: ${detail}` : body.reason;
  }
  if (type === 'adjustment' && !reason) return json(res, 400, { error: 'Informe a justificativa do ajuste.' });
  if (reason.length > 200) return json(res, 400, { error: 'Texto longo demais (máximo de 200 caracteres).' });

  let expected = null;
  if (type === 'adjustment') {
    expected = Number(body.expected);
    if (body.expected === null || body.expected === '' || !Number.isFinite(expected)) {
      return json(res, 400, { error: 'Selecione o produto novamente.' });
    }
  }

  // Partida e usuario vem da sessao, nunca do corpo do pedido.
  const { data, error } = await db().rpc('register_stock_movement', {
    p_supermarket: storeId, p_user: userId, p_product: productId, p_type: type,
    p_quantity: quantity.value, p_reason: reason || null, p_expected: expected, p_request: requestId
  });
  if (error) {
    const known = ERRORS[error.message] || (error.code === '23505' && ERRORS.REQUISICAO_REPETIDA);
    if (known) return json(res, known[0], { error: known[1] });
    fail(error, 'movimentar');
  }
  return json(res, 200, { movement: data });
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
        body = await readJson(req);
      } catch (err) {
        return json(res, 400, { error: 'Dados inválidos.' });
      }
    }
    const params = new URL(req.url, 'http://local').searchParams;
    const asked = req.method === 'GET' ? params.get('supermarketId') : body.supermarketId;
    if (asked !== storeId) {
      return json(res, 409, { error: 'O supermercado selecionado mudou em outra aba. Atualize a página.' });
    }
    if (req.method === 'POST') return await move(res, storeId, user.id, body);
    if (params.get('view') === 'products') return await pickProducts(res, storeId, params);
    if (params.get('view') === 'history') return await history(res, storeId, params);

    let query = db().from('products').select(FIELDS, { count: 'exact' }).eq('supermarket_id', storeId);
    // search_text reune nome, codigo de barras e codigo interno.
    const q = plain(params.get('q') || '').trim().slice(0, 80);
    if (q) query = query.ilike('search_text', `%${escapeLike(q)}%`);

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
    return json(res, 500, { error: 'Falha interna no estoque. Confira se o sql/006 e o sql/007 foram executados.' });
  }
};
