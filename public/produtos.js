'use strict';

const FIELDS = ['barcode', 'internal_code', 'name', 'category', 'brand', 'cost_price', 'sale_price', 'stock_qty', 'min_stock', 'unit', 'expires_on'];
const NUMBERS = ['cost_price', 'sale_price', 'stock_qty', 'min_stock'];
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const amount = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3, useGrouping: false });

let store = null;
let page = 1;
let request = 0;
let product = null;
let saving = false;
let timer = null;

function element(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function options(select, values, first) {
  const chosen = select.value;
  select.replaceChildren(...(first ? [new Option(first, '')] : []), ...values.map((v) => new Option(v, v)));
  select.value = chosen;
}

async function load() {
  const current = ++request;
  const params = new URLSearchParams({ supermarketId: store.id, q: $('q').value, category: $('category').value, status: $('status').value, page });
  setTableBusy($('table-wrap'), true);
  let data;
  try {
    data = await api(`/api/products?${params}`);
  } finally {
    if (current === request) setTableBusy($('table-wrap'), false);
  }
  if (current !== request) return null;

  const last = Math.max(1, Math.ceil(data.total / data.pageSize));
  if (page > last) { page = last; return load(); }

  options($('category'), data.categories, 'Todas as categorias');
  $('category-list').replaceChildren(...data.categories.map((c) => new Option(c)));
  if (!$('f-unit').options.length) options($('f-unit'), data.units);

  $('rows').replaceChildren(...data.products.map((p) => {
    const tr = element('tr');
    const low = p.active && Number(p.stock_qty) <= Number(p.min_stock) && Number(p.min_stock) > 0;
    const state = element('td');
    state.append(element('span', p.active ? 'Ativo' : 'Inativo', `badge ${p.active ? 'active' : 'closed'}`));
    const actions = element('td');
    const tools = element('div', undefined, 'row-tools');
    for (const [label, editing] of [['Visualizar', false], ['Editar', true]]) {
      const button = element('button', label, 'ghost small');
      button.type = 'button';
      button.addEventListener('click', () => open(p.id, editing));
      tools.append(button);
    }
    actions.append(tools);
    tr.append(element('td', p.name, 'strong'), element('td', p.barcode),
      element('td', money.format(p.sale_price), 'num'),
      element('td', `${amount.format(p.stock_qty)} ${p.unit}${low ? ' (baixo)' : ''}`, low ? 'num low' : 'num'),
      state, actions);
    return tr;
  }));

  $('empty').hidden = data.total > 0;
  $('empty').textContent = $('q').value || $('category').value || $('status').value
    ? 'Nenhum produto corresponde à pesquisa.' : 'Nenhum produto cadastrado. Cadastre o primeiro ou importe uma planilha.';
  $('count').textContent = `${data.total} produto(s) - página ${page} de ${last}`;
  $('prev').disabled = page <= 1;
  $('next').disabled = page >= last;
  return data;
}

// Leitura por leitor fisico ou camera: busca o codigo e mostra o resultado.
let lastRead = { code: '', at: 0 };
async function scan(raw) {
  const code = String(raw || '').trim();
  if (!code) return;
  const now = Date.now();
  if (lastRead.code === code && now - lastRead.at < 1500) return;
  lastRead = { code, at: now };
  $('q').value = code;
  $('category').value = '';
  $('status').value = '';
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

$('reader').addEventListener('click', () => Leitor.openCamera());
Leitor.configure({ onCode: (code) => { if (!$('dialog').open) scan(code); } });

function reload() {
  load().catch((err) => showMessage(err.message));
}

function setMode(editing) {
  for (const name of FIELDS) $(`f-${name}`).disabled = !editing || (name === 'stock_qty' && Boolean(product));
  $('save').hidden = !editing;
  $('edit').hidden = editing;
  $('toggle').hidden = !product;
  $('title').textContent = !product ? 'Novo produto' : editing ? 'Editar produto' : 'Produto';
  $('subtitle').textContent = product && editing
    ? 'O estoque não é editado aqui: use Entrada, Saída ou Ajuste na tela Estoque.' : '';
  document.querySelector('label[for=f-stock_qty]').textContent = product ? 'Estoque atual' : 'Quantidade inicial';
}

function fill() {
  for (const name of FIELDS) {
    const value = product ? product[name] : name === 'unit' ? 'UN' : '';
    $(`f-${name}`).value = value === null ? '' : value !== '' && NUMBERS.includes(name) ? amount.format(value) : value;
  }
}

async function open(id, editing) {
  showMessage('');
  showMessage('', false, $('form-message'));
  $('f-more').open = false;
  try {
    product = id ? (await api(`/api/products?supermarketId=${store.id}&id=${id}`)).product : null;
  } catch (err) {
    return showMessage(err.message);
  }
  fill();
  setMode(editing);
  if (product) $('toggle').textContent = product.active ? 'Inativar' : 'Reativar';
  $('dialog').showModal();
}

$('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (saving || $('save').hidden) return;
  saving = true;
  busyButton($('save'), true, 'Salvando...');
  const values = Object.fromEntries(FIELDS.map((name) => [name, $(`f-${name}`).value]));
  try {
    await api('/api/products', { action: product ? 'update' : 'create', supermarketId: store.id,
      id: product?.id, updatedAt: product?.updated_at, product: values });
    $('dialog').close();
    if (window.Bipe) Bipe.play('add');
    showMessage(product ? 'Produto atualizado.' : 'Produto cadastrado.', true);
    reload();
  } catch (err) {
    if (window.Bipe) Bipe.play('erro');
    showMessage(err.message, false, $('form-message'));
  }
  saving = false;
  busyButton($('save'), false);
});

$('toggle').addEventListener('click', async () => {
  const active = !product.active;
  const unsaved = $('save').hidden ? '' : ' Alterações não salvas no formulário serão perdidas.';
  if (!window.confirm(`${active ? 'Reativar' : 'Inativar'} "${product.name}"?${unsaved}`)) return;
  busyButton($('toggle'), true, 'Aguarde...');
  try {
    await api('/api/products', { action: 'set_status', supermarketId: store.id, id: product.id, active });
    $('dialog').close();
    showMessage(active ? 'Produto reativado.' : 'Produto inativado.', true);
    reload();
  } catch (err) {
    showMessage(err.message, false, $('form-message'));
  }
  busyButton($('toggle'), false);
});

$('edit').addEventListener('click', () => setMode(true));
$('cancel').addEventListener('click', () => $('dialog').close());
$('new').addEventListener('click', () => open(null, true));
$('q').addEventListener('input', () => {
  clearTimeout(timer);
  timer = setTimeout(() => { page = 1; reload(); }, 300);
});
for (const id of ['category', 'status']) $(id).addEventListener('change', () => { page = 1; reload(); });
$('prev').addEventListener('click', () => { page -= 1; reload(); });
$('next').addEventListener('click', () => { page += 1; reload(); });

const start = () => openStorePage(async (sm) => { store = sm; await load(); });
$('retry').addEventListener('click', start);
start();
