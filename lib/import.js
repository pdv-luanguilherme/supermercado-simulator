'use strict';

// Monta o plano da importacao. A mesma funcao serve a previa e a confirmacao.

const crypto = require('crypto');
const { db } = require('./db');
const { LABELS, FIELDS, plain, parseField } = require('./products');
const { readSheet, SheetError } = require('./spreadsheet');

const HEADERS = {
  barcode: ['codigodebarras', 'codigobarras', 'codbarras', 'ean', 'gtin', 'barcode'],
  name: ['nomedoproduto', 'nome', 'produto', 'descricao'],
  sale_price: ['precodevenda', 'precovenda', 'venda'],
  internal_code: ['codigointerno', 'codinterno', 'sku'],
  category: ['categoria'],
  brand: ['marca'],
  cost_price: ['precodecusto', 'precocusto', 'custo'],
  stock_qty: ['quantidadeinicial', 'quantidade', 'estoqueinicial', 'estoque'],
  min_stock: ['estoqueminimo', 'minimo'],
  unit: ['unidade', 'unidadedemedida', 'un'],
  expires_on: ['validade', 'datadevalidade', 'vencimento']
};

function mapColumns(cells) {
  const columns = {};
  const ignored = [];
  Array.from(cells, (c) => c ?? '').forEach((title, index) => {
    const key = plain(title).replace(/[^a-z0-9]/g, '');
    const field = Object.keys(HEADERS).find((f) => HEADERS[f].includes(key));
    if (!field) { if (key) ignored.push(String(title)); return; }
    if (field in columns) throw new SheetError(`Coluna repetida: ${LABELS[field]}.`);
    columns[field] = index;
  });
  const missing = ['barcode', 'name', 'sale_price'].filter((f) => !(f in columns));
  if (missing.length) throw new SheetError(`Faltam colunas obrigatórias: ${missing.map((f) => LABELS[f]).join(', ')}.`);
  return { columns, ignored };
}

async function findExisting(supermarketId, barcodes) {
  const found = new Map();
  for (let i = 0; i < barcodes.length; i += 200) {
    const { data, error } = await db().from('products').select(FIELDS)
      .eq('supermarket_id', supermarketId).in('barcode', barcodes.slice(i, i + 200));
    if (error) throw new Error(`consultar produtos: ${error.message}`);
    for (const row of data) found.set(row.barcode, row);
  }
  return found;
}

async function buildPlan(supermarketId, filename, buffer) {
  const sheet = readSheet(filename, buffer);
  const { columns, ignored } = mapColumns(sheet.rows[0].cells);

  const rows = sheet.rows.slice(1).map(({ line, cells }) => {
    const values = {};
    const errors = [];
    let barcodeText = '';
    for (const [field, index] of Object.entries(columns)) {
      const raw = cells[index];
      if (raw === undefined || String(raw).trim() === '') {
        if (['barcode', 'name', 'sale_price'].includes(field)) errors.push(`${LABELS[field]} vazio`);
        continue;
      }
      if (field === 'barcode') barcodeText = String(raw).trim();
      const out = parseField(field, raw, sheet.date1904);
      if (out.error) errors.push(`${LABELS[field]}: ${out.error}`);
      else values[field] = out.value;
    }
    return { line, values, errors, barcode: values.barcode || barcodeText, name: values.name || String(cells[columns.name] ?? '') };
  });

  const count = new Map();
  for (const r of rows) if (r.values.barcode) count.set(r.values.barcode, (count.get(r.values.barcode) || 0) + 1);
  for (const r of rows) if (count.get(r.values.barcode) > 1) r.errors.push('Código de barras repetido no arquivo');

  const existing = await findExisting(supermarketId, [...count.keys()]);
  const inserts = [];
  const updates = [];

  const report = rows.map((r) => {
    const out = { line: r.line, barcode: r.barcode, name: r.name, errors: r.errors, warnings: [], changes: [] };
    if (r.errors.length) return { ...out, kind: 'error' };

    const old = existing.get(r.values.barcode);
    if (!old) { inserts.push(r.values); return { ...out, kind: 'new' }; }

    const patch = {};
    for (const [field, value] of Object.entries(r.values)) {
      if (field === 'barcode') continue;
      const before = field in { cost_price: 1, sale_price: 1, stock_qty: 1, min_stock: 1 } && old[field] !== null
        ? Number(old[field]) : old[field];
      if (before === value) continue;
      if (field === 'stock_qty') {
        out.warnings.push(`Estoque NÃO será alterado: atual ${before}, no arquivo ${value}`);
        continue;
      }
      patch[field] = value;
      out.changes.push({ label: LABELS[field], from: before, to: value });
    }
    if (old.active === false) out.warnings.push('Produto inativo: continuará inativo');
    if (!out.changes.length) return { ...out, kind: 'unchanged' };
    updates.push({ id: old.id, updated_at: old.updated_at, ...patch });
    return { ...out, kind: 'update' };
  });

  const summary = { new: 0, update: 0, unchanged: 0, error: 0 };
  for (const r of report) summary[r.kind] += 1;
  const token = crypto.createHash('sha256').update(JSON.stringify([supermarketId, inserts, updates])).digest('hex');

  return { inserts, updates, preview: { token, summary, ignored, rows: report } };
}

module.exports = { buildPlan };
