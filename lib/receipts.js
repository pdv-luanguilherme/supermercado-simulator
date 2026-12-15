'use strict';

// Comprovantes internos de venda. O conteudo e montado no banco (sql/009)
// a partir da venda gravada; aqui so se confere formato e acesso.

const { db } = require('./db');

const FOOTER_MAX = 200;
const PAGE_SIZE = 20;
const METHODS = ['cash', 'pix', 'debit', 'credit'];

function cleanFooter(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, FOOTER_MAX);
}

function parseNumber(value) {
  if (typeof value !== 'string' || !/^\d{1,15}$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

function parseDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

async function list(storeId, params) {
  const page = Math.min(Math.max(parseInt(params.get('page'), 10) || 1, 1), 10000);
  const from = parseDate(params.get('from'));
  const to = parseDate(params.get('to'));
  const { data, error } = await db().rpc('list_sale_receipts', {
    p_supermarket: storeId,
    p_query: (params.get('q') || '').trim().slice(0, 60),
    p_from: from, p_to: to, p_page: page, p_page_size: PAGE_SIZE
  });
  if (error) throw new Error(`listar comprovantes: ${error.message}`);
  return data;
}

async function get(storeId, number) {
  const { data, error } = await db().rpc('get_sale_receipt', {
    p_supermarket: storeId, p_number: number
  });
  if (error) throw new Error(`ler comprovante: ${error.message}`);
  return data || null;
}

async function settings(storeId) {
  const { data, error } = await db().from('store_settings')
    .select('receipt_footer').eq('supermarket_id', storeId).maybeSingle();
  if (error) throw new Error(`ler configuracao: ${error.message}`);
  return { footer: data && data.receipt_footer ? data.receipt_footer : '' };
}

async function saveFooter(storeId, text) {
  const footer = cleanFooter(text);
  const { data, error } = await db().from('store_settings')
    .upsert({ supermarket_id: storeId, receipt_footer: footer || null,
      updated_at: new Date().toISOString() }, { onConflict: 'supermarket_id' })
    .select('receipt_footer').maybeSingle();
  if (error) throw new Error(`salvar mensagem: ${error.message}`);
  return { footer: data && data.receipt_footer ? data.receipt_footer : '' };
}

module.exports = { FOOTER_MAX, METHODS, PAGE_SIZE, cleanFooter, parseNumber, list, get, settings, saveFooter };
