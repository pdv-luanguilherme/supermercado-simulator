'use strict';

// Regras do PDV. Preco, subtotal e total saem SEMPRE do banco: o navegador
// envia apenas { id, quantity }. A finalizacao (etapa futura) deve chamar
// buildCart de novo e travar o estoque no banco antes de vender.

const { db } = require('./db');
const { plain } = require('./products');
const { isUuid } = require('./supermarkets');

const FIELDS = 'id, barcode, name, unit, sale_price, stock_qty, active';
const FRACTIONAL = ['KG', 'G', 'L', 'ML', 'M']; // demais unidades: so inteiros
const MAX_LINES = 100;
const RESULTS = 30;

// Conta em inteiros: centavos e milesimos, sem erro de ponto flutuante.
const toCents = (value) => Math.round(Number(value) * 100);
const toMilli = (value) => Math.round(Number(value) * 1000);
const lineCents = (priceCents, milli) => Number((BigInt(priceCents) * BigInt(milli) + 500n) / 1000n);

function view(p) {
  return {
    id: p.id, barcode: p.barcode, name: p.name, unit: p.unit,
    price: Number(p.sale_price), stock: Number(p.stock_qty),
    fractional: FRACTIONAL.includes(p.unit)
  };
}

// Devolve { items } ou { error }.
function parseItems(raw) {
  if (!Array.isArray(raw)) return { error: 'Carrinho inválido.' };
  if (raw.length > MAX_LINES) return { error: `O carrinho aceita até ${MAX_LINES} produtos diferentes.` };
  const seen = new Set();
  const items = [];
  for (const item of raw) {
    const id = item && item.id;
    const quantity = item && item.quantity;
    if (!isUuid(id) || seen.has(id)) return { error: 'Carrinho inválido.' };
    if (typeof quantity !== 'number' || !(quantity > 0) || quantity >= 1e9 ||
        Math.abs(quantity * 1000 - Math.round(quantity * 1000)) > 1e-4) {
      return { error: 'Quantidade inválida.' };
    }
    seen.add(id);
    items.push({ id, quantity: Math.round(quantity * 1000) / 1000 });
  }
  return { items };
}

// products: linhas do banco ja filtradas pela partida atual.
function priceCart(items, products) {
  const byId = new Map(products.map((p) => [p.id, p]));
  let total = 0;
  const lines = items.map(({ id, quantity }) => {
    const p = byId.get(id);
    if (!p) return { id, quantity, problem: 'not_found', subtotal: 0 };

    const line = { ...view(p), quantity, problem: null, subtotal: 0 };
    if (!p.active) line.problem = 'inactive';
    else if (toMilli(p.stock_qty) <= 0) line.problem = 'out';
    else if (!line.fractional && !Number.isInteger(quantity)) line.problem = 'fraction';
    else if (toMilli(quantity) > toMilli(p.stock_qty)) line.problem = 'insufficient';

    // Item indisponivel nao entra no total.
    if (line.problem !== 'inactive' && line.problem !== 'out') {
      const cents = lineCents(toCents(p.sale_price), toMilli(quantity));
      line.subtotal = cents / 100;
      total += cents;
    }
    return line;
  });
  return { lines, total: total / 100, ok: lines.every((line) => !line.problem) };
}

async function buildCart(storeId, items) {
  if (!items.length) return priceCart([], []);
  const { data, error } = await db().from('products').select(FIELDS)
    .eq('supermarket_id', storeId).in('id', items.map((item) => item.id));
  if (error) throw new Error(`conferir carrinho: ${error.message}`);
  return priceCart(items, data || []);
}

// Somente produtos ativos da partida. O codigo de barras exato vem primeiro.
async function searchProducts(storeId, text) {
  const raw = String(text || '').trim().slice(0, 80);
  const base = () => db().from('products').select(FIELDS)
    .eq('supermarket_id', storeId).eq('active', true);

  let exact = null;
  if (raw) {
    const found = await base().eq('barcode', raw).maybeSingle();
    if (found.error) throw new Error(`buscar codigo: ${found.error.message}`);
    exact = found.data;
  }

  let query = base();
  const q = plain(raw);
  if (q) query = query.ilike('search_text', `%${q.replace(/[\\%_]/g, '\\$&')}%`);
  const { data, error } = await query.order('name').order('id').range(0, RESULTS - 1);
  if (error) throw new Error(`buscar produtos: ${error.message}`);

  const list = (data || []).filter((p) => !exact || p.id !== exact.id);
  return {
    products: (exact ? [exact, ...list] : list).map(view),
    exactId: exact ? exact.id : null
  };
}

module.exports = { MAX_LINES, parseItems, priceCart, buildCart, searchProducts };
