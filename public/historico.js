'use strict';

const amount = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });
const TYPE = { entry: ['Entrada', 'active'], exit: ['Saída', 'paused'], adjustment: ['Ajuste', 'pending'] };

let store = null;
let page = 1;
let request = 0;

const picker = productPicker($('h-search'), $('h-product'), { all: true, first: 'Todos os produtos' });

function element(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function row(m) {
  const [label, style] = TYPE[m.movement_type];
  const type = element('td');
  type.append(element('span', label, `badge ${style}`));
  const unit = m.product.unit;
  const signed = `${Number(m.quantity) > 0 ? '+' : ''}${amount.format(m.quantity)} ${unit}`;
  const product = element('td', m.product.name, 'strong');
  product.append(element('div', m.product.barcode, 'tag'));

  const tr = element('tr');
  tr.append(element('td', new Date(m.created_at).toLocaleString('pt-BR')), product, type,
    element('td', signed, 'num'),
    element('td', `${amount.format(m.qty_before)} ${unit}`, 'num'),
    element('td', `${amount.format(m.qty_after)} ${unit}`, 'num'),
    element('td', m.reason || '-'), element('td', m.created_by_name || '-'));
  return tr;
}

// Inicio do dia no fuso do navegador; "ate" inclui o dia inteiro.
function day(value, add) {
  if (!value) return '';
  const date = new Date(`${value}T00:00:00`);
  date.setDate(date.getDate() + add);
  return date.toISOString();
}

async function load() {
  const current = ++request;
  const from = $('h-from').value;
  const to = $('h-to').value;
  if (from && to && from > to) throw new Error('A data inicial é posterior à data final.');

  const params = new URLSearchParams({ supermarketId: store.id, view: 'history', page,
    product: $('h-product').value, type: $('h-type').value, from: day(from, 0), to: day(to, 1) });
  setTableBusy($('table-wrap'), true);
  let data;
  try {
    data = await api(`/api/stock?${params}`);
  } finally {
    if (current === request) setTableBusy($('table-wrap'), false);
  }
  if (current !== request) return;

  const last = Math.max(1, Math.ceil(data.total / data.pageSize));
  if (page > last) { page = last; return load(); }

  showMessage('');
  $('rows').replaceChildren(...data.movements.map(row));
  $('empty').hidden = data.total > 0;
  $('empty').textContent = $('h-product').value || $('h-type').value || from || to
    ? 'Nenhuma movimentação nesse filtro.' : 'Nenhuma movimentação registrada.';
  $('count').textContent = `${data.total} movimentação(ões) - página ${page} de ${last}`;
  $('prev').disabled = page <= 1;
  $('next').disabled = page >= last;
}

function reload() {
  load().catch((err) => showMessage(err.message));
}

for (const id of ['h-product', 'h-type', 'h-from', 'h-to']) {
  $(id).addEventListener('change', () => { page = 1; reload(); });
}
$('prev').addEventListener('click', () => { page -= 1; reload(); });
$('next').addEventListener('click', () => { page += 1; reload(); });

const start = () => openStorePage(async (sm) => { store = sm; await picker.load(); await load(); });
$('retry').addEventListener('click', start);
start();
