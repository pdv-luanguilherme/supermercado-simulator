'use strict';

// Maquininha Simulator - aplicacao do terminal.
// Nao depende de nenhum arquivo do Supermercado Simulator.
//
// Fluxo: conectar -> inicio -> valor -> credito/debito -> aproximar/inserir
//        -> senha -> processamento -> resultado -> comprovante.
// O resultado da cobranca vem do servidor. O navegador nao decide aprovacao.

const TOKEN_KEY = 'maquininha.token';
const MAX_CENTS = 999999999; // R$ 9.999.999,99

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const dateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

const METHOD_NAMES = { credit: 'Crédito', debit: 'Débito' };
const ENTRY_NAMES = { contactless: 'Aproximação', chip: 'Chip' };
const SCREENS = ['pair', 'idle', 'amount', 'method', 'entry', 'pin', 'processing', 'result', 'receipt', 'history'];

const state = {
  token: '',
  terminal: null,
  store: null,
  screen: 'pair',
  amountCents: 0,
  method: '',
  entry: '',
  pin: '',
  payment: null,
  requestId: '',
  history: []
};

const $ = (id) => document.getElementById(id);
const brl = (cents) => money.format(cents / 100);

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = String(text);
  if (className) node.className = className;
  return node;
}

// ---------- Comunicacao ----------

async function api(action, options = {}) {
  const url = new URL('/api/terminal', location.origin);
  url.searchParams.set('action', action);
  for (const [key, value] of Object.entries(options.query || {})) {
    url.searchParams.set(key, value);
  }

  const headers = {};
  if (state.token) headers.Authorization = `Bearer ${state.token}`;

  let body;
  if (options.body) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }

  let response;
  try {
    response = await fetch(url, { method: body ? 'POST' : 'GET', headers, body });
  } catch (err) {
    setNet(false);
    throw new Error('Sem conexão com o servidor.');
  }

  setNet(true);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || 'Falha de comunicação.');
    error.status = response.status;
    throw error;
  }
  return data;
}

function setNet(online) {
  const net = $('net');
  net.className = `net ${online ? 'ok' : 'off'}`;
}

// ---------- Telas ----------

function show(name) {
  state.screen = name;
  for (const id of SCREENS) {
    const screen = $(`screen-${id}`);
    if (screen) screen.hidden = id !== name;
  }
  const area = document.querySelector('.screen-area');
  if (area) area.scrollTop = 0;

  if (name === 'pair') $('pair-code').focus();
  if (name === 'amount') $('amount-next').focus();
  if (name === 'pin') $('pin-confirm').focus();
}

function renderStore() {
  const store = state.store || {};
  const terminal = state.terminal || {};
  $('store-name').textContent = store.name || '';
  $('idle-store').textContent = store.name || 'Pronto';
  $('idle-terminal').textContent = terminal.label ? `Maquininha ${terminal.label}` : '';
}

// ---------- Vinculacao ----------

function showPairError(message) {
  const box = $('pair-error');
  box.textContent = message || '';
  box.hidden = !message;
}

async function pair(event) {
  if (event) event.preventDefault();
  const code = $('pair-code').value.replace(/\D/g, '');
  const label = $('pair-label').value.trim();
  showPairError('');

  if (code.length !== 6) return showPairError('Digite os 6 dígitos do código.');
  if (label.length < 2) return showPairError('Dê um nome à maquininha, por exemplo "Caixa 1".');

  const button = $('pair-submit');
  button.disabled = true;
  button.textContent = 'Conectando...';

  try {
    const data = await api('pair', { body: { code, label } });
    state.token = data.token;
    state.terminal = data.terminal;
    state.store = data.terminal.store;
    localStorage.setItem(TOKEN_KEY, data.token);
    $('pair-code').value = '';
    renderStore();
    show('idle');
    refreshLast();
  } catch (err) {
    showPairError(err.message);
  } finally {
    button.disabled = false;
    button.textContent = 'Conectar';
  }
}

async function unpair() {
  if (!window.confirm('Desconectar esta maquininha? Ela precisará de um novo código.')) return;
  try {
    await api('revoke', { body: {} });
  } catch (err) {
    // Mesmo sem resposta, o aparelho esquece a credencial local.
  }
  state.token = '';
  state.terminal = null;
  state.store = null;
  localStorage.removeItem(TOKEN_KEY);
  $('store-name').textContent = '';
  show('pair');
}

// ---------- Valor ----------

function renderAmount() {
  $('amount-display').textContent = brl(state.amountCents);
  $('amount-next').disabled = state.amountCents < 1;
}

function amountKey(key) {
  if (key === 'back') {
    state.amountCents = Math.floor(state.amountCents / 10);
  } else if (key === '00') {
    state.amountCents = Math.min(state.amountCents * 100, MAX_CENTS);
  } else {
    const next = state.amountCents * 10 + Number(key);
    if (next <= MAX_CENTS) state.amountCents = next;
  }
  renderAmount();
}

function startCharge() {
  state.amountCents = 0;
  state.method = '';
  state.entry = '';
  state.pin = '';
  state.payment = null;
  state.requestId = '';
  renderAmount();
  renderPin();
  show('amount');
}

// ---------- Senha ----------

function renderPin() {
  const dots = $('pin-dots').children;
  for (let i = 0; i < dots.length; i += 1) {
    dots[i].classList.toggle('on', i < state.pin.length);
  }
  $('pin-confirm').disabled = state.pin.length !== 4;
}

function pinKey(key) {
  if (key === 'back') state.pin = state.pin.slice(0, -1);
  else if (key === 'clear') state.pin = '';
  else if (state.pin.length < 4) state.pin += key;
  renderPin();
}

// ---------- Cobranca ----------

async function submitCharge() {
  if (!state.requestId) state.requestId = crypto.randomUUID();
  show('processing');

  try {
    const data = await api('charge', {
      body: {
        requestId: state.requestId,
        amount: state.amountCents / 100,
        method: state.method,
        entry: state.entry,
        installments: 1,
        pin: state.pin
      }
    });
    state.payment = data.payment;
    state.requestId = '';
    showResult(data.payment);
  } catch (err) {
    // A cobranca pode ter sido registrada. O mesmo requestId devolve o
    // resultado gravado, sem duplicar.
    state.payment = { status: 'error', amount: state.amountCents / 100, reason: err.message };
    showResult(state.payment);
  }
}

function showResult(payment) {
  const approved = payment.status === 'approved';
  const declined = payment.status === 'declined';

  const icon = $('result-icon');
  icon.className = `result-icon ${approved ? 'ok' : declined ? 'bad' : 'warn'}`;
  icon.textContent = approved ? '✓' : declined ? '✕' : '!';

  $('result-title').textContent = approved ? 'Pagamento aprovado'
    : declined ? 'Pagamento recusado' : 'Não foi possível concluir';
  $('result-amount').textContent = money.format(Number(payment.amount) || 0);

  const reason = $('result-reason');
  reason.textContent = payment.declineReason || payment.reason || '';
  reason.hidden = !reason.textContent;

  const rows = [];
  if (approved) {
    rows.push(['Forma', METHOD_NAMES[payment.method] || payment.method]);
    rows.push(['Entrada', ENTRY_NAMES[payment.entryMode] || payment.entryMode]);
    if (payment.cardBrand) rows.push(['Cartão', `${payment.cardBrand} •••• ${payment.cardLast4}`]);
    if (payment.authCode) rows.push(['Autorização', payment.authCode]);
    rows.push(['Data', dateTime.format(new Date(payment.createdAt))]);
  }
  $('result-data').replaceChildren(...rows.flatMap(([key, value]) => [el('dt', key), el('dd', value)]));

  $('result-receipt').hidden = !approved;
  $('result-again').textContent = approved ? 'Nova cobrança' : 'Tentar de novo';
  show('result');
}

// ---------- Comprovante ----------

function renderReceipt(payment) {
  const store = state.store || {};
  const terminal = state.terminal || {};
  const body = $('receipt-body');

  const line = (label, value) => {
    const row = el('div', null, 'receipt-line');
    row.append(el('span', label), el('span', value));
    return row;
  };

  body.replaceChildren(
    el('h2', (store.name || 'SUPERMERCADO').toUpperCase()),
    el('p', 'Comprovante de pagamento simulado', 'receipt-sub'),
    el('hr'),
    line('Maquininha', terminal.label || '-'),
    line('Data', dateTime.format(new Date(payment.createdAt))),
    el('hr'),
    el('p', 'APROVADO', 'receipt-status'),
    el('p', money.format(Number(payment.amount)), 'receipt-total'),
    line('Forma', METHOD_NAMES[payment.method] || payment.method),
    line('Entrada', ENTRY_NAMES[payment.entryMode] || payment.entryMode),
    line('Cartão', `${payment.cardBrand || '-'} •••• ${payment.cardLast4 || '----'}`),
    line('Autorização', payment.authCode || '-'),
    el('hr'),
    el('p', 'Simulação. Nenhum valor foi cobrado.', 'receipt-note')
  );
}

// ---------- Historico ----------

async function openHistory() {
  show('history');
  $('history-list').replaceChildren();
  $('history-empty').hidden = true;
  $('history-error').hidden = true;
  $('history-loading').hidden = false;

  try {
    const data = await api('history', { query: { limit: '20' } });
    state.history = data.payments || [];
    renderHistory();
  } catch (err) {
    $('history-error').textContent = err.message;
    $('history-error').hidden = false;
  } finally {
    $('history-loading').hidden = true;
  }
}

function renderHistory() {
  const list = $('history-list');
  $('history-empty').hidden = state.history.length > 0;

  list.replaceChildren(...state.history.map((payment) => {
    const approved = payment.status === 'approved';
    const item = el('li');
    item.append(
      el('span', money.format(Number(payment.amount)), 'h-amount'),
      el('span', approved ? 'Aprovado' : 'Recusado', `h-status ${approved ? 'ok' : 'bad'}`),
      el('span', [
        METHOD_NAMES[payment.method] || payment.method,
        ENTRY_NAMES[payment.entryMode] || payment.entryMode,
        dateTime.format(new Date(payment.createdAt))
      ].join(' · '), 'h-meta')
    );
    return item;
  }));
}

async function refreshLast() {
  const box = $('idle-last');
  try {
    const data = await api('history', { query: { limit: '1' } });
    const last = (data.payments || [])[0];
    if (!last) {
      box.hidden = true;
      return;
    }
    box.textContent = `Última cobrança: ${money.format(Number(last.amount))} · ` +
      `${last.status === 'approved' ? 'aprovada' : 'recusada'} · ` +
      dateTime.format(new Date(last.createdAt));
    box.hidden = false;
  } catch (err) {
    box.hidden = true;
  }
}

// ---------- Eventos ----------

$('pair-form').addEventListener('submit', pair);
$('pair-code').addEventListener('input', (event) => {
  event.target.value = event.target.value.replace(/\D/g, '').slice(0, 6);
  showPairError('');
});

$('new-charge').addEventListener('click', startCharge);
$('open-history').addEventListener('click', openHistory);
$('unpair').addEventListener('click', unpair);

$('keypad').addEventListener('click', (event) => {
  const key = event.target.closest('.key');
  if (key) amountKey(key.dataset.key);
});
$('pin-keypad').addEventListener('click', (event) => {
  const key = event.target.closest('.key');
  if (key) pinKey(key.dataset.key);
});

$('amount-cancel').addEventListener('click', () => show('idle'));
$('amount-next').addEventListener('click', () => {
  if (state.amountCents < 1) return;
  $('method-amount').textContent = brl(state.amountCents);
  show('method');
});

for (const button of document.querySelectorAll('[data-method]')) {
  button.addEventListener('click', () => {
    state.method = button.dataset.method;
    $('entry-amount').textContent = brl(state.amountCents);
    $('entry-hint').textContent = state.method === 'credit'
      ? 'Crédito selecionado. Aproxime o cartão ou insira no chip.'
      : 'Débito selecionado. Aproxime o cartão ou insira no chip.';
    show('entry');
  });
}

$('method-cancel').addEventListener('click', () => show('amount'));

for (const button of document.querySelectorAll('[data-entry]')) {
  button.addEventListener('click', () => {
    state.entry = button.dataset.entry;
    state.pin = '';
    renderPin();
    show('pin');
  });
}

$('entry-cancel').addEventListener('click', () => show('method'));
$('pin-cancel').addEventListener('click', () => show('entry'));
$('pin-confirm').addEventListener('click', submitCharge);

$('result-receipt').addEventListener('click', () => {
  if (!state.payment) return;
  renderReceipt(state.payment);
  show('receipt');
});

$('result-again').addEventListener('click', () => {
  if (state.payment && state.payment.status === 'error') {
    // Mesmo pedido: o servidor devolve o resultado ja gravado, se houver.
    submitCharge();
    return;
  }
  state.pin = '';
  renderPin();
  show('entry');
});

$('result-home').addEventListener('click', () => {
  show('idle');
  refreshLast();
});

$('receipt-back').addEventListener('click', () => show('result'));
$('receipt-print').addEventListener('click', () => window.print());

$('history-back').addEventListener('click', () => {
  show('idle');
  refreshLast();
});

// Teclado fisico: digitos, Enter e Escape.
document.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.altKey || event.metaKey) return;
  const typing = ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName);

  if (event.key === 'Escape') {
    if (state.screen === 'amount') show('idle');
    else if (state.screen === 'method') show('amount');
    else if (state.screen === 'entry') show('method');
    else if (state.screen === 'pin') show('entry');
    else if (state.screen === 'receipt') show('result');
    else if (state.screen === 'history') { show('idle'); refreshLast(); }
    return;
  }

  if (typing) return;

  if (state.screen === 'amount' && /^\d$/.test(event.key)) {
    event.preventDefault();
    amountKey(event.key);
    return;
  }

  if (state.screen === 'pin' && /^\d$/.test(event.key)) {
    event.preventDefault();
    pinKey(event.key);
    return;
  }

  if (event.key === 'Backspace') {
    if (state.screen === 'amount') { event.preventDefault(); amountKey('back'); }
    if (state.screen === 'pin') { event.preventDefault(); pinKey('back'); }
    return;
  }

  if (event.key === 'Enter') {
    if (state.screen === 'amount' && state.amountCents > 0) { event.preventDefault(); $('amount-next').click(); }
    else if (state.screen === 'pin' && state.pin.length === 4) { event.preventDefault(); submitCharge(); }
    else if (state.screen === 'idle') { event.preventDefault(); startCharge(); }
  }
});

// ---------- Inicio ----------

async function boot() {
  const params = new URLSearchParams(location.search);
  const code = (params.get('pair') || '').replace(/\D/g, '').slice(0, 6);
  state.token = localStorage.getItem(TOKEN_KEY) || '';

  if (!state.token) {
    if (code) $('pair-code').value = code;
    show('pair');
    return;
  }

  try {
    const data = await api('session');
    state.terminal = data.terminal;
    state.store = data.store;
    renderStore();
    show('idle');
    refreshLast();
  } catch (err) {
    if (err.status === 401) {
      localStorage.removeItem(TOKEN_KEY);
      state.token = '';
      if (code) $('pair-code').value = code;
      show('pair');
      return;
    }
    show('pair');
    showPairError(err.message);
  }
}

boot();
