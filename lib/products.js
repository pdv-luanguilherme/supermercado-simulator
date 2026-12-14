'use strict';

// Regras de produto, usadas pelo formulario e pela importacao.

const UNITS = ['UN', 'KG', 'G', 'L', 'ML', 'CX', 'PCT', 'FD', 'DZ', 'M'];
const UNIT_ALIASES = { UND: 'UN', UNID: 'UN', UNIDADE: 'UN', KILO: 'KG', QUILO: 'KG', LT: 'L', LITRO: 'L',
  CAIXA: 'CX', PACOTE: 'PCT', PC: 'PCT', FARDO: 'FD', DUZIA: 'DZ', METRO: 'M' };

const LABELS = {
  barcode: 'Código de barras', name: 'Nome', internal_code: 'Código interno', category: 'Categoria',
  brand: 'Marca', cost_price: 'Preço de custo', sale_price: 'Preço de venda',
  stock_qty: 'Quantidade', min_stock: 'Estoque mínimo', unit: 'Unidade', expires_on: 'Validade'
};
const TEXT_MAX = { internal_code: 40, category: 60, brand: 60 };
const DECIMALS = { cost_price: 2, sale_price: 2, stock_qty: 3, min_stock: 3 };
const FIELDS = 'id, barcode, name, internal_code, category, brand, cost_price, sale_price, ' +
  'stock_qty, min_stock, unit, expires_on, active, updated_at';

const plain = (value) => String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Aceita 1234.5, "1.234,56", "R$ 12,50" e "12.50". "1.234" em texto e ambiguo.
function parseNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? { value: raw } : { error: 'número inválido' };
  let text = String(raw).replace(/R\$|\s/g, '');
  if (text.includes(',')) {
    if (!/^(\d+|\d{1,3}(\.\d{3})+),\d*$/.test(text)) return { error: 'número inválido' };
    text = text.replace(/\./g, '').replace(',', '.');
  } else if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(text)) {
    return { error: 'número ambíguo: escreva com vírgula (1.234,00 ou 1,234)' };
  }
  return /^-?\d+(\.\d*)?$/.test(text) ? { value: Number(text) } : { error: 'número inválido' };
}

// Devolve "aaaa-mm-dd". Numero = data serial do Excel.
function parseDate(raw, date1904) {
  if (typeof raw === 'number') {
    if (raw < 1 || raw > 100000) return { error: 'data inválida' };
    const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
    return { value: new Date(base + Math.floor(raw) * 86400000).toISOString().slice(0, 10) };
  }
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
  const iso = br ? `${br[3]}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}` : raw;
  const date = new Date(`${iso}T00:00:00Z`);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(iso) && !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === iso;
  return valid ? { value: iso } : { error: 'data inválida (use dd/mm/aaaa)' };
}

// Valida um campo preenchido. Devolve { value } ou { error }.
function parseField(field, raw, date1904) {
  if (field in DECIMALS) {
    const out = parseNumber(raw);
    if (out.error) return out;
    if (out.value < 0 || out.value >= 1e9) return { error: 'valor fora do limite' };
    const scale = 10 ** DECIMALS[field];
    if (Math.abs(out.value * scale - Math.round(out.value * scale)) > 1e-4) {
      return { error: `use no máximo ${DECIMALS[field]} casas decimais` };
    }
    return { value: Math.round(out.value * scale) / scale };
  }
  if (field === 'expires_on') return parseDate(raw, date1904);

  if (field === 'barcode') {
    if (typeof raw === 'number' && !Number.isSafeInteger(raw)) return { error: 'código inválido' };
    const code = String(raw).trim();
    if (/^\d+([.,]\d+)?e\+?\d+$/i.test(code)) return { error: 'código em notação científica: formate a coluna como Texto' };
    return /^[0-9A-Za-z-]{3,32}$/.test(code) ? { value: code } : { error: 'use de 3 a 32 letras, números ou hífen' };
  }

  const text = String(raw).trim().replace(/\s+/g, ' ');
  if (field === 'name') {
    return text.length >= 2 && text.length <= 120 ? { value: text } : { error: 'use de 2 a 120 caracteres' };
  }
  if (field === 'unit') {
    const key = plain(text).toUpperCase();
    const unit = UNIT_ALIASES[key] || key;
    return UNITS.includes(unit) ? { value: unit } : { error: `unidade desconhecida (use ${UNITS.join(', ')})` };
  }
  return text.length <= TEXT_MAX[field] ? { value: text } : { error: `máximo de ${TEXT_MAX[field]} caracteres` };
}

// Formulario: todos os campos. Vazio limpa os opcionais.
function validateProduct(body, { creating }) {
  const value = {};
  for (const field of Object.keys(LABELS)) {
    if (field === 'stock_qty' && !creating) continue; // estoque so muda por movimentacao
    const raw = body[field];
    if (raw === undefined || raw === null || String(raw).trim() === '') {
      if (['barcode', 'name', 'sale_price'].includes(field)) return { error: `Informe: ${LABELS[field]}.` };
      value[field] = field === 'unit' ? 'UN' : ['stock_qty', 'min_stock'].includes(field) ? 0 : null;
      continue;
    }
    const out = parseField(field, raw);
    if (out.error) return { error: `${LABELS[field]}: ${out.error}.` };
    value[field] = out.value;
  }
  return { value };
}

module.exports = { UNITS, LABELS, FIELDS, plain, parseField, validateProduct };
