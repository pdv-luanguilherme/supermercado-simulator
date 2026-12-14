'use strict';

// Vendas. Quem valida, calcula e grava tudo e a funcao finalize_sale
// (sql/008), em uma unica transacao. Aqui so se confere o formato.

const { db } = require('./db');
const { isUuid } = require('./supermarkets');
const { parseItems } = require('./pdv');

const METHODS = ['cash', 'pix', 'debit', 'credit'];
const ERRORS = {
  DADOS_INVALIDOS: [400, 'Dados inválidos.'],
  CARRINHO_VAZIO: [400, 'O carrinho está vazio.'],
  QUANTIDADE_INVALIDA: [400, 'Há uma quantidade inválida no carrinho.'],
  PARTIDA_INATIVA: [409, 'A partida não está ativa.'],
  PRODUTO_NAO_ENCONTRADO: [404, 'Um produto do carrinho não existe neste supermercado.'],
  PRODUTO_INATIVO: [409, 'Produto inativo no carrinho'],
  ESTOQUE_INSUFICIENTE: [409, 'Estoque insuficiente'],
  VENDA_SEM_VALOR: [400, 'Venda sem valor não pode ser concluída.'],
  TOTAL_MUDOU: [409, 'O preço mudou. Confira o novo total e o pagamento.'],
  PAGAMENTO_INVALIDO: [400, 'Pagamento inválido.'],
  PAGAMENTO_NAO_CONFIRMADO: [400, 'Há um pagamento sem confirmação.'],
  PAGAMENTO_INSUFICIENTE: [400, 'O valor recebido é menor que o total.'],
  PAGAMENTO_EXCEDENTE: [400, 'PIX e cartão não podem passar do total. Troco só em dinheiro.'],
  REQUISICAO_REPETIDA: [409, 'Esta tentativa já foi usada em outra venda.']
};

const isMoney = (v) => typeof v === 'number' && v > 0 && v < 1e12 &&
  Math.abs(v * 100 - Math.round(v * 100)) < 1e-4;

// Devolve somente os campos aceitos, ou null.
function parsePayments(raw) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 10) return null;
  const list = [];
  for (const p of raw) {
    if (!p || !METHODS.includes(p.method) || !isMoney(p.value)) return null;
    if (p.method !== 'cash' && p.confirmed !== true) return null;
    list.push(p.method === 'cash' ? { method: p.method, value: p.value }
      : { method: p.method, value: p.value, confirmed: true });
  }
  return list;
}

// Devolve [status, corpo]. storeId e userId vem SEMPRE da sessao.
async function finalize(storeId, userId, body) {
  if (!isUuid(body.requestId)) return [400, { error: 'Dados inválidos.' }];
  const cart = parseItems(body.items);
  if (cart.error) return [400, { error: cart.error }];
  if (!cart.items.length) return [400, { error: ERRORS.CARRINHO_VAZIO[1] }];
  const payments = parsePayments(body.payments);
  if (!payments) return [400, { error: ERRORS.PAGAMENTO_INVALIDO[1] }];
  if (!isMoney(body.expectedTotal)) return [400, { error: 'Dados inválidos.' }];

  const { data, error } = await db().rpc('finalize_sale', {
    p_supermarket: storeId, p_user: userId, p_request: body.requestId,
    p_items: cart.items, p_payments: payments, p_expected_total: body.expectedTotal
  });
  if (error) {
    const known = ERRORS[error.message];
    if (known) return [known[0], { error: error.details ? `${known[1]}: ${error.details}.` : known[1] }];
    // Conflito entre transacoes: o banco desfez tudo.
    if (error.code === '40P01') return [409, { error: 'O estoque estava em uso. Tente de novo.' }];
    console.error('[sales]', error.message);
    return [500, { error: 'Falha ao registrar a venda. Confira se o sql/008 foi executado.' }];
  }
  return [200, { sale: data }];
}

async function findSale(storeId, requestId) {
  if (!isUuid(requestId)) return [400, { error: 'Dados inválidos.' }];
  const { data, error } = await db().rpc('get_sale', { p_supermarket: storeId, p_request: requestId });
  if (error) throw new Error(`ler venda: ${error.message}`);
  return [200, { sale: data || null }];
}

module.exports = { parsePayments, finalize, findSale };
