'use strict';

// Historico de comprovantes da partida atual. A lista e os comprovantes vem
// do banco, sempre filtrados pelo supermarket_id da sessao.

const MONEY = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const METHOD_NAMES = { cash: 'Dinheiro', pix: 'PIX', debit: 'Débito', credit: 'Crédito' };

let store = null;
let page = 1;
let request = 0;
let timer = null;

function element(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}

const dateTime = (iso) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '-' : date.toLocaleString('pt-BR');
};

// Inicio do dia no fuso do navegador; "ate" inclui o dia inteiro.
function day(value, add) {
  if (!value) return '';
  const date = new Date(`${value}T00:00:00`);
  date.setDate(date.getDate() + add);
  return date.toISOString();
}

function row(receipt) {
  const tr = element('tr');
  const number = element('td');
  number.append(element('strong', `nº ${receipt.number}`));
  const methods = element('td');
  const chips = element('div', undefined, 'chips');
  const list = Array.isArray(receipt.methods) ? receipt.methods : [];
  for (const method of list) chips.append(element('span', METHOD_NAMES[method] || method, 'chip'));
  if (!list.length) chips.append(element('span', '-', 'meta-cell'));
  methods.append(chips);

  const actions = element('td');
  const link = element('a', undefined, 'btn primary-btn small');
  link.href = `/comprovante.html?venda=${encodeURIComponent(receipt.number)}`;
  link.innerHTML = `${Shell.icon('receipt')}<span>Ver comprovante</span>`;
  actions.append(link);

  tr.append(
    number,
    element('td', dateTime(receipt.createdAt)),
    element('td', receipt.operator || '-'),
    element('td', String(receipt.itemCount), 'num'),
    methods,
    element('td', MONEY.format(Number(receipt.total)), 'num strong'),
    element('td', Number(receipt.change) > 0 ? MONEY.format(Number(receipt.change)) : '-', 'num'),
    actions);
  return tr;
}

function setListLoading(on) {
  $('list-loading').hidden = !on;
  $('table-wrap').classList.toggle('is-loading', on);
}

async function load() {
  const current = ++request;
  const from = $('r-from').value;
  const to = $('r-to').value;
  if (from && to && from > to) throw new Error('A data inicial é posterior à data final.');
  setListLoading(true);
  try {
    const params = new URLSearchParams({
      supermarketId: store.id, q: $('r-search').value,
      from: day(from, 0), to: day(to, 1), page: String(page)
    });
    const data = await api(`/api/receipts?${params}`);
    if (current !== request) return;

    const last = Math.max(1, Math.ceil(data.total / data.pageSize));
    if (page > last) { page = last; return load(); }

    showMessage('');
    $('rows').replaceChildren(...data.receipts.map(row));
    $('empty').hidden = data.total > 0;
    $('empty').textContent = $('r-search').value || from || to
      ? 'Nenhum comprovante encontrado com esses filtros.'
      : 'Nenhuma venda concluída nesta partida ainda.';
    $('table-wrap').hidden = data.total === 0;
    $('count').textContent = `${data.total} comprovante(s) - página ${page} de ${last}`;
    $('prev').disabled = page <= 1;
    $('next').disabled = page >= last;
  } finally {
    if (current === request) setListLoading(false);
  }
}

function reload() {
  load().catch((err) => {
    setListLoading(false);
    showMessage(err.message);
  });
}

$('r-search').addEventListener('input', () => {
  clearTimeout(timer);
  timer = setTimeout(() => { page = 1; reload(); }, 300);
});
for (const id of ['r-from', 'r-to']) {
  $(id).addEventListener('change', () => { page = 1; reload(); });
}
$('prev').addEventListener('click', () => { page -= 1; reload(); });
$('next').addEventListener('click', () => { page += 1; reload(); });

// Mensagem final configuravel (somente administradores da partida).
async function loadSettings() {
  try {
    const data = await api(`/api/receipts?${new URLSearchParams({ supermarketId: store.id, view: 'settings' })}`);
    if (!data.canEdit) return;
    $('footer-text').value = data.footer || '';
    $('settings').hidden = false;
  } catch (err) {
    // Sem permissao de leitura ou falha: a lista continua funcionando.
  }
}

$('footer-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('footer-save');
  if (button.disabled) return;
  button.disabled = true;
  const original = button.innerHTML;
  button.innerHTML = `<span class="spinner small" aria-hidden="true"></span><span>Salvando...</span>`;
  showMessage('', false, $('footer-message'));
  try {
    const data = await api('/api/receipts', {
      action: 'footer', supermarketId: store.id, footer: $('footer-text').value
    });
    $('footer-text').value = data.footer || '';
    showMessage('Mensagem salva. Ela vale para os próximos comprovantes.', true, $('footer-message'));
  } catch (err) {
    showMessage(err.message, false, $('footer-message'));
  } finally {
    button.disabled = false;
    button.innerHTML = original;
  }
});

const start = () => openStorePage(async (sm) => {
  store = sm;
  await load();
  loadSettings();
});
$('retry').addEventListener('click', start);
start();
