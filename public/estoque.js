'use strict';

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const amount = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });
const SITUATION = { ok: ['Disponível', 'active'], low: ['Estoque baixo', 'paused'], out: ['Sem estoque', 'blocked'] };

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

function row(p) {
  const name = element('td', p.name, 'strong');
  if (!p.active) name.append(' ', element('span', 'Inativo', 'badge closed'));
  const [label, style] = SITUATION[p.situation];
  const state = element('td');
  state.append(element('span', label, `badge ${style}`));

  const tr = element('tr');
  tr.append(name, element('td', p.barcode), element('td', p.category || '-'),
    element('td', `${amount.format(p.stock_qty)} ${p.unit}`, 'num'),
    element('td', `${amount.format(p.min_stock)} ${p.unit}`, 'num'),
    element('td', p.cost_price === null ? '-' : money.format(p.cost_price), 'num'),
    state);
  return tr;
}

function showSummary(s) {
  for (const key of ['total', 'available', 'low', 'out']) $(`s-${key}`).textContent = amount.format(s[key]);
  $('s-value').textContent = money.format(s.value);

  const notes = ['Os totais consideram todo o catálogo. "Disponível" inclui os produtos com estoque baixo.'];
  if (s.inactive) notes.push(`Produtos inativos incluídos: ${s.inactive}.`);
  if (s.no_cost) notes.push(`Produtos com saldo e sem preço de custo, fora do valor estimado: ${s.no_cost}.`);
  $('note').textContent = notes.join(' ');
}

async function load() {
  const current = ++request;
  const params = new URLSearchParams({ supermarketId: store.id, q: $('q').value, page });
  setTableBusy($('table-wrap'), true);
  let data;
  try {
    data = await api(`/api/stock?${params}`);
  } finally {
    if (current === request) setTableBusy($('table-wrap'), false);
  }
  if (current !== request) return null;

  const last = Math.max(1, Math.ceil(data.total / data.pageSize));
  if (page > last) { page = last; return load(); }

  showMessage('');
  showSummary(data.summary);
  $('rows').replaceChildren(...data.products.map(row));
  $('empty').hidden = data.total > 0;
  $('empty').textContent = $('q').value
    ? 'Nenhum produto corresponde à pesquisa.' : 'Nenhum produto cadastrado neste supermercado.';
  $('count').textContent = `${data.total} produto(s) - página ${page} de ${last}`;
  $('prev').disabled = page <= 1;
  $('next').disabled = page >= last;
  return data;
}

// Leitura por leitor fisico ou camera fora do dialogo de movimentacao.
let lastRead = { code: '', at: 0 };
async function scanEstoque(raw) {
  const code = String(raw || '').trim();
  if (!code) return;
  const now = Date.now();
  if (lastRead.code === code && now - lastRead.at < 1500) return;
  lastRead = { code, at: now };
  $('q').value = code;
  page = 1;
  try {
    const data = await load();
    if (!data) return;
    if (data.total) {
      if (window.Bipe) Bipe.play('ok');
      showMessage(data.total === 1 ? `Produto encontrado: ${data.products[0].name}.` : `${data.total} produtos encontrados para o código lido.`, true);
    } else {
      if (window.Bipe) Bipe.play('erro');
      showMessage(`Nenhum produto com o código "${code}".`);
    }
  } catch (err) {
    if (window.Bipe) Bipe.play('erro');
    showMessage(err.message);
  }
}

function reload() {
  load().catch((err) => showMessage(err.message));
}

$('q').addEventListener('input', () => {
  clearTimeout(timer);
  timer = setTimeout(() => { page = 1; reload(); }, 300);
});
$('prev').addEventListener('click', () => { page -= 1; reload(); });
$('next').addEventListener('click', () => { page += 1; reload(); });

const start = () => openStorePage(async (sm) => { store = sm; await load(); });
$('retry').addEventListener('click', start);
start();
