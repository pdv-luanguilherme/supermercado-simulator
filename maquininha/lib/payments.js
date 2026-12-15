'use strict';

// Cobrancas simuladas. Roda SOMENTE no servidor.
//
// Nada e cobrado de ninguem: o resultado e decidido aqui, por regras
// fixas e por sorteio. O navegador nao decide aprovacao.
//
// Regras da simulacao:
//   - Senha "0000" recusa (senha incorreta).
//   - Valor acima de R$ 3.000,00 recusa (limite do cartao).
//   - Centavos 13 recusa sempre (regra fixa, util para testar).
//   - Nos outros casos, 8% de recusa aleatoria do emissor.

const crypto = require('crypto');
const { db } = require('./db');

const METHODS = ['credit', 'debit'];
const ENTRIES = ['contactless', 'chip'];
const MAX_AMOUNT = 3000;
const DECLINE_CENTS = 13;
const RANDOM_DECLINE = 0.08;
const BRANDS = ['VISA', 'MASTERCARD', 'ELO', 'HIPERCARD'];
const FIELDS = 'id, amount, method, entry_mode, installments, status, auth_code, ' +
  'decline_reason, card_brand, card_last4, sale_id, origin, created_at';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isUuid = (value) => typeof value === 'string' && UUID_RE.test(value);
const isMoney = (value) => typeof value === 'number' && value > 0 && value < 1e9 &&
  Math.abs(value * 100 - Math.round(value * 100)) < 1e-4;

function view(row) {
  return {
    id: row.id,
    amount: Number(row.amount),
    method: row.method,
    entryMode: row.entry_mode,
    installments: row.installments,
    status: row.status,
    authCode: row.auth_code || null,
    declineReason: row.decline_reason || null,
    cardBrand: row.card_brand || null,
    cardLast4: row.card_last4 || null,
    saleId: row.sale_id || null,
    origin: row.origin,
    createdAt: row.created_at
  };
}

function parseCharge(body) {
  const source = body && typeof body === 'object' ? body : {};
  if (!isUuid(source.requestId)) return { error: 'Pedido inválido.' };
  if (!isMoney(source.amount)) return { error: 'Valor inválido.' };
  if (!METHODS.includes(source.method)) return { error: 'Escolha crédito ou débito.' };
  if (!ENTRIES.includes(source.entry)) return { error: 'Escolha aproximação ou chip.' };

  const installments = Number(source.installments || 1);
  if (!Number.isInteger(installments) || installments < 1 || installments > 12) {
    return { error: 'Parcelamento inválido.' };
  }

  const pin = String(source.pin || '');
  if (!/^\d{4}$/.test(pin)) return { error: 'A senha tem 4 dígitos.' };

  return {
    value: {
      requestId: source.requestId,
      amount: Math.round(source.amount * 100) / 100,
      method: source.method,
      entry: source.entry,
      installments,
      pin
    }
  };
}

function simulate(amount, pin) {
  const cents = Math.round(amount * 100);
  const brand = BRANDS[crypto.randomInt(BRANDS.length)];
  const last4 = String(crypto.randomInt(10000)).padStart(4, '0');

  if (pin === '0000') {
    return { status: 'declined', reason: 'Senha incorreta.', brand, last4 };
  }
  if (amount > MAX_AMOUNT) {
    return { status: 'declined', reason: 'Valor acima do limite do cartão (R$ 3.000,00).', brand, last4 };
  }
  if (cents % 100 === DECLINE_CENTS) {
    return { status: 'declined', reason: 'Recusado pelo emissor (regra de teste: centavos 13).', brand, last4 };
  }
  if (Math.random() < RANDOM_DECLINE) {
    return { status: 'declined', reason: 'Recusado pelo emissor. Tente outro cartão.', brand, last4 };
  }

  return {
    status: 'approved',
    authCode: String(crypto.randomInt(1000000)).padStart(6, '0'),
    brand,
    last4
  };
}

async function find(terminal, requestId) {
  if (!isUuid(requestId)) return null;
  const { data, error } = await db()
    .from('terminal_payments')
    .select(FIELDS)
    .eq('supermarket_id', terminal.supermarket_id)
    .eq('terminal_id', terminal.id)
    .eq('request_id', requestId)
    .maybeSingle();

  if (error) throw new Error(`ler cobranca: ${error.message}`);
  return data ? view(data) : null;
}

// Devolve { payment } ou { error }. Reenvio do mesmo requestId nao duplica.
async function charge(terminal, body) {
  const check = parseCharge(body);
  if (check.error) return { error: check.error };

  const { requestId, amount, method, entry, installments, pin } = check.value;

  const existing = await find(terminal, requestId);
  if (existing) return { payment: existing, repeated: true };

  const result = simulate(amount, pin);
  const { data, error } = await db()
    .from('terminal_payments')
    .insert({
      supermarket_id: terminal.supermarket_id,
      terminal_id: terminal.id,
      request_id: requestId,
      amount,
      method,
      entry_mode: entry,
      installments,
      status: result.status,
      auth_code: result.authCode || null,
      decline_reason: result.reason || null,
      card_brand: result.brand,
      card_last4: result.last4,
      origin: 'terminal'
    })
    .select(FIELDS)
    .maybeSingle();

  if (error && error.code === '23505') {
    const again = await find(terminal, requestId);
    if (again) return { payment: again, repeated: true };
  }
  if (error) throw new Error(`registrar cobranca: ${error.message}`);

  return { payment: view(data) };
}

async function list(terminal, limit) {
  const size = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 50);
  const { data, error } = await db()
    .from('terminal_payments')
    .select(FIELDS)
    .eq('supermarket_id', terminal.supermarket_id)
    .eq('terminal_id', terminal.id)
    .order('created_at', { ascending: false })
    .limit(size);

  if (error) throw new Error(`listar cobrancas: ${error.message}`);
  return (data || []).map(view);
}

module.exports = { METHODS, ENTRIES, MAX_AMOUNT, parseCharge, charge, find, list, view };
