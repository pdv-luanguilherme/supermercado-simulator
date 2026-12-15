'use strict';

// Recebimento. Os valores da tela sao uma previa: quem confere precos,
// pagamento e estoque e o banco, no momento de concluir.

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const amount = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });
const NAMES = { cash: 'Dinheiro', pix: 'PIX (simulado)', debit: 'Cartão de débito', credit: 'Cartão de crédito' };

let store = null;
let cartKey = '';
let pendingKey = '';
let cart = null;
let method = 'cash';
let approved = []; // PIX e cartoes aprovados: { method, cents }
let saving = false;
let receipt = null;
let receiptNumber = null;
let receiptRequest = 0;

const brl = (cents) => money.format(cents / 100);

function element(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function setButtonLabel(button, iconName, label) {
  button.innerHTML = `${Shell.icon(iconName)}<span>${label}</span>`;
}

// "50", "50,5", "1.234,56". Devolve centavos, null se vazio, NaN se invalido.
function cents(text) {
  const raw = text.replace(/R\$|\s/g, '');
  if (!raw) return null;
  if (/^(\d+|\d{1,3}(\.\d{3})+)(,\d{1,2})?$/.test(raw) && (raw.includes(',') || !raw.includes('.'))) {
    return Math.round(Number(raw.replace(/\./g, '').replace(',', '.')) * 100);
  }
  return /^\d+\.\d{1,2}$/.test(raw) ? Math.round(Number(raw) * 100) : NaN;
}

function read(key) {
  try {
    return JSON.parse(sessionStorage.getItem(key));
  } catch (err) {
    return null;
  }
}

function totals() {
  const total = Math.round(cart.total * 100);
  const cash = cents($('cash').value);
  const other = approved.reduce((sum, p) => sum + p.cents, 0);
  const received = other + (cash > 0 ? cash : 0);
  return { total, cash, other, received };
}

function lineItem(label, value, remove) {
  const li = element('li');
  li.append(element('span', label), element('strong', value));
  if (remove) {
    const button = element('button', 'Remover', 'ghost small danger');
    button.type = 'button';
    button.setAttribute('aria-label', `Remover ${label}`);
    button.addEventListener('click', remove);
    li.append(button);
  }
  return li;
}

function render() {
  const { total, cash, other, received } = totals();
  const entries = approved.map((p, i) => lineItem(NAMES[p.method], brl(p.cents),
    () => { approved.splice(i, 1); render(); }));
  if (cash > 0 && (approved.length || method !== 'cash')) {
    entries.push(lineItem(NAMES.cash, brl(cash), () => { $('cash').value = ''; render(); }));
  }
  $('payments').replaceChildren(...entries);
  $('payments').hidden = !entries.length;

  let error = '';
  if (Number.isNaN(cash)) error = 'Valor em dinheiro inválido. Exemplo: 50,00';
  else if (cash === 0) error = 'O valor recebido deve ser maior que zero.';
  else if (cash > 0 && other >= total) error = 'O total já está quitado. Retire o dinheiro.';
  else if (cash >= 1e14) error = 'Valor acima do limite.';

  const difference = received - total;
  $('received').textContent = received ? `Recebido: ${brl(received)}` : '';
  $('balance').textContent = difference < 0 ? `Falta ${brl(-difference)}`
    : difference > 0 ? `Troco ${brl(difference)}` : 'Valor completo';
  $('balance').className = difference < 0 ? 'pay-missing low'
    : difference > 0 ? 'pay-change' : 'pay-exact';
  showMessage(error, false, $('pay-message'));
  $('finish').disabled = saving || Boolean(error) || difference < 0;
}

function choose(next) {
  method = next;
  for (const button of $('methods').children) {
    button.setAttribute('aria-pressed', String(button.dataset.method === method));
  }
  const { total, received } = totals();
  $('cash-box').hidden = method !== 'cash';
  $('electronic').hidden = method === 'cash';
  showMessage('', false, $('result'));
  if (method !== 'cash') {
    const pix = method === 'pix';
    $('sim-title').textContent = pix ? 'PIX SIMULADO: não há QR Code nem transferência.'
      : `${NAMES[method]} SIMULADO: nenhuma operadora é consultada.`;
    $('value').value = ((Math.max(total - received, 0)) / 100).toFixed(2).replace('.', ',');
    setButtonLabel($('approve'), 'check', pix ? 'Confirmar PIX simulado' : 'Simular aprovação');
    $('decline').hidden = pix;
  }
  render();
  (method === 'cash' ? $('cash') : $('value')).focus();
}

function approve() {
  const { total, received } = totals();
  const value = cents($('value').value);
  if (!(value > 0)) return showMessage('Informe um valor maior que zero.', false, $('result'));
  if (value > total - received) {
    return showMessage(`O máximo para esta forma é ${brl(Math.max(total - received, 0))}.`, false, $('result'));
  }
  if (approved.length >= 9) return showMessage('Limite de pagamentos atingido.', false, $('result'));
  approved.push({ method, cents: value });
  $('value').value = '';
  showMessage(`Aprovado (simulação): ${NAMES[method]} ${brl(value)}.`, true, $('result'));
  render();
}

// ---------- Comprovante ----------

function setReceiptLoading(open) {
  $('receipt-loading').hidden = !open;
  $('receipt-retry').hidden = true;
  if (open) {
    $('print-receipt').disabled = true;
    $('pdf-receipt').disabled = true;
  }
}

async function loadReceipt(number) {
  const current = ++receiptRequest;
  receipt = null;
  setReceiptLoading(true);
  showMessage('', false, $('receipt-message'));
  try {
    const params = new URLSearchParams({ supermarketId: store.id, sale: String(number) });
    const data = await api(`/api/receipts?${params}`);
    if (current !== receiptRequest) return;
    receipt = data.receipt;
    $('print-receipt').disabled = false;
    $('pdf-receipt').disabled = false;
  } catch (err) {
    if (current !== receiptRequest) return;
    showMessage(`Não foi possível gerar o comprovante. ${err.message}`, false, $('receipt-message'));
    $('receipt-retry').hidden = false;
  } finally {
    if (current === receiptRequest) $('receipt-loading').hidden = true;
  }
}

// ---------- Conclusao ----------

function showDone(sale) {
  const attempt = read(pendingKey);
  sessionStorage.removeItem(pendingKey);
  // Remove o carrinho somente se for o mesmo que foi vendido.
  const saved = read(cartKey);
  if (!attempt || JSON.stringify(saved) === JSON.stringify(attempt.items)) sessionStorage.removeItem(cartKey);

  $('checkout').hidden = true;
  $('done').hidden = false;
  showMessage('');
  $('done-total').textContent = money.format(sale.total);
  const rows = [
    ['Venda', `nº ${sale.number}`],
    ['Data e hora', new Date(sale.createdAt).toLocaleString('pt-BR')],
    ['Operador', sale.operator],
    ['Pagamento', sale.payments.map((p) => `${NAMES[p.method]} ${money.format(p.received)}`).join(' + ')],
    ['Valor recebido', money.format(sale.received)]
  ];
  if (Number(sale.change) > 0) rows.push(['Troco', money.format(sale.change)]);
  $('done-data').replaceChildren(...rows.flatMap(([k, v]) => [element('dt', k), element('dd', v)]));
  $('details').replaceChildren(...sale.items.map((i) => lineItem(
    `${amount.format(i.quantity)} ${i.unit} x ${money.format(i.price)} - ${i.name}`, money.format(i.subtotal))));

  receiptNumber = sale.number;
  $('view-receipt').href = `/comprovante.html?venda=${encodeURIComponent(sale.number)}`;
  loadReceipt(sale.number);
  $('done-title').focus();
  if (window.Bipe) Bipe.play('add');
}

// Tela travada enquanto nao se sabe se a venda enviada foi registrada.
function setPending(open, canDiscard) {
  $('fields').disabled = open;
  $('discard').hidden = !(open && canDiscard);
  setButtonLabel($('finish'), 'check', open ? 'Reenviar a mesma venda (F2)' : 'Concluir venda (F2)');
  if (open) $('finish').disabled = saving;
}

const lookup = (requestId) => api(`/api/products?${new URLSearchParams(
  { supermarketId: store.id, view: 'sale', request: requestId })}`);

async function send(attempt) {
  saving = true;
  $('finish').disabled = true;
  $('fields').disabled = true;
  $('finish').innerHTML = `<span class="spinner small" aria-hidden="true"></span><span>Concluindo venda...</span>`;
  try {
    // Gravado ANTES de enviar: se a resposta se perder, da para conferir.
    sessionStorage.setItem(pendingKey, JSON.stringify(attempt));
    const { sale } = await api('/api/products', { action: 'finalize', supermarketId: store.id, ...attempt });
    saving = false;
    return showDone(sale);
  } catch (err) {
    saving = false;
    if (err.status >= 400 && err.status < 500) {
      // Recusada pelo servidor: nada foi gravado.
      sessionStorage.removeItem(pendingKey);
      setPending(false);
      await reload().catch(() => {});
      return showMessage(err.message);
    }
    setPending(true, false);
    showMessage(`${err.message} Não se sabe se a venda foi registrada. Reenviar não duplica.`);
    await resolvePending(false);
  }
}

// Pergunta ao servidor pela tentativa guardada.
async function resolvePending(explain) {
  const attempt = read(pendingKey);
  if (!attempt) return;
  try {
    const { sale } = await lookup(attempt.requestId);
    if (sale) return showDone(sale);
    setPending(true, true);
    if (explain) showMessage('A última tentativa não consta como registrada. Reenvie ou descarte.');
  } catch (err) {
    setPending(true, false);
    if (explain) showMessage(`${err.message} Não foi possível conferir a última venda.`);
  }
}

// Precos e estoque atuais do carrinho.
async function reload() {
  const saved = read(cartKey);
  // Quem chega aqui nao tem venda pendente registrada: sair sem a tentativa
  // evita que o PDV mande o operador de volta para ca.
  const back = () => {
    sessionStorage.removeItem(pendingKey);
    leave('/pdv.html');
  };
  if (!Array.isArray(saved) || !saved.length) return back();
  cart = await api('/api/products', { action: 'cart', supermarketId: store.id, items: saved });
  if (!cart.ok) {
    // O PDV mostra qual item precisa de ajuste.
    return back();
  }
  $('total').textContent = money.format(cart.total);
  $('toggle').textContent = `Ver produtos (${cart.lines.length})`;
  $('toggle').setAttribute('aria-expanded', 'false');
  $('summary').hidden = true;
  $('summary').replaceChildren(...cart.lines.map((l) => lineItem(
    `${amount.format(l.quantity)} ${l.unit} - ${l.name}`, money.format(l.subtotal))));
  render();
}

function disclosure(button, list, more, less) {
  button.addEventListener('click', () => {
    list.hidden = !list.hidden;
    button.setAttribute('aria-expanded', String(!list.hidden));
    button.textContent = list.hidden ? more() : less;
  });
}

disclosure($('toggle'), $('summary'), () => `Ver produtos (${cart.lines.length})`, 'Ocultar produtos');
disclosure($('details-toggle'), $('details'), () => 'Ver detalhes da venda', 'Ocultar detalhes');

for (const button of $('methods').children) {
  button.addEventListener('click', () => choose(button.dataset.method));
}
$('cash').addEventListener('input', render);
$('approve').addEventListener('click', approve);
$('value').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault(); // Enter aqui aprova, nao conclui a venda
  approve();
});
$('decline').addEventListener('click', () => {
  showMessage(`Recusado (simulação): ${NAMES[method]}. Nada foi cobrado. Tente outra forma.`, false, $('result'));
});

$('form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (saving || !cart) return;
  const stored = read(pendingKey);
  if (stored) return send(stored);
  if ($('finish').disabled) return;

  const { cash } = totals();
  const payments = approved.map((p) => ({ method: p.method, value: p.cents / 100, confirmed: true }));
  if (cash > 0) payments.push({ method: 'cash', value: cash / 100 });
  send({ requestId: crypto.randomUUID(), items: read(cartKey), payments, expectedTotal: cart.total });
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'F2' || $('checkout').hidden) return;
  event.preventDefault();
  $('form').requestSubmit();
});

$('print-receipt').addEventListener('click', () => {
  if (!receipt) return;
  Receipt.print(receipt, $('receipt-format').value);
});
$('pdf-receipt').addEventListener('click', () => {
  if (!receipt) return;
  Receipt.downloadPdf(receipt, $('receipt-format').value);
});
$('receipt-retry').addEventListener('click', () => {
  if (receiptNumber !== null) loadReceipt(receiptNumber);
});

$('discard').addEventListener('click', () => {
  if (!window.confirm('Descartar esta tentativa de venda?')) return;
  sessionStorage.removeItem(pendingKey);
  setPending(false);
  showMessage('');
  render();
});
$('cancel').addEventListener('click', () => location.assign('/pdv.html'));
$('to-pdv').addEventListener('click', () => location.assign('/pdv.html'));
$('new-sale').addEventListener('click', () => {
  if (!sessionStorage.getItem(cartKey)) sessionStorage.setItem(cartKey, '[]');
  location.assign('/pdv.html');
});

const start = () => openStorePage(async (sm) => {
  store = sm;
  const { user } = await api('/api/auth/me');
  cartKey = `sms.pdv.${user.id}.${sm.id}`;
  pendingKey = `${cartKey}.pending`;
  $('checkout').hidden = false;

  const attempt = read(pendingKey);
  if (attempt) {
    const { sale } = await lookup(attempt.requestId);
    if (sale) return showDone(sale);
  }
  await reload();
  if (!cart || !cart.ok) return;
  if (attempt) {
    setPending(true, true);
    showMessage('A última tentativa não consta como registrada. Reenvie ou descarte.');
  }
});
$('retry').addEventListener('click', start);
start().then(() => {
  if (!$('checkout').hidden && !$('fields').disabled) $('cash').focus();
});
