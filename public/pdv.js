'use strict';

// Tela do PDV. O carrinho guarda apenas { id, quantity }; nomes, precos,
// estoque, subtotais e total vem do servidor a cada alteracao.

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const amount = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });
const PROBLEMS = {
  not_found: 'Produto não existe mais neste supermercado. Remova o item.',
  inactive: 'Produto inativo. Remova o item.',
  out: 'Sem estoque. Remova o item.',
  fraction: 'Esta unidade só aceita quantidade inteira.',
  insufficient: 'Quantidade maior que o estoque disponível.'
};

let store = null;
let storageKey = '';
let lines = []; // ultima resposta do servidor
let found = [];
let busy = false; // uma alteracao do carrinho por vez
let searchRequest = 0;
let timer = null;

function element(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}

const cartMessage = (text, ok) => showMessage(text, ok, $('cart-message'));
const round = (value) => Math.round(value * 1000) / 1000;
const items = () => lines.map(({ id, quantity }) => ({ id, quantity }));
const inCart = (id) => (lines.find((line) => line.id === id) || {}).quantity || 0;

// ---------- Venda em andamento (sobrevive a navegar e atualizar) ----------

function readSale() {
  try {
    const value = JSON.parse(sessionStorage.getItem(storageKey));
    return Array.isArray(value) ? value : null;
  } catch (err) {
    return null;
  }
}

function writeSale() {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(items()));
  } catch (err) {
    // Sem armazenamento: o carrinho vale enquanto a tela estiver aberta.
  }
}

// ---------- Carrinho ----------

// Confere o carrinho no servidor e redesenha. Devolve true se deu certo.
async function sync(next) {
  if (busy) return false;
  busy = true;
  $('pdv-sale').setAttribute('aria-busy', 'true');
  const before = new Map(lines.map((line) => [line.id, line.price]));
  let ok = false;
  try {
    const cart = await api('/api/products', { action: 'cart', supermarketId: store.id, items: next });
    lines = cart.lines;
    writeSale();
    const repriced = lines.filter((line) => before.get(line.id) !== undefined &&
      line.price !== undefined && line.price !== before.get(line.id));
    cartMessage(repriced.length ? `Preço atualizado: ${repriced.map((l) => l.name).join(', ')}.` : '', true);
    $('total').textContent = money.format(cart.total);
    ok = true;
  } catch (err) {
    cartMessage(err.message);
  }
  busy = false;
  $('pdv-sale').removeAttribute('aria-busy');
  renderCart();
  renderFound();
  return ok;
}

// Recusa o aumento que o servidor nao aceita (o estoque pode ter mudado).
async function change(id, next) {
  const previous = items();
  const was = inCart(id);
  if (!await sync(next)) return false;
  const line = lines.find((l) => l.id === id);
  if (!line || !line.problem || line.quantity <= was) return true;
  await sync(previous);
  cartMessage(`${line.name || 'Produto'}: não adicionado. ${PROBLEMS[line.problem]}`);
  await search().catch(showError);
  return false;
}

function setQuantity(id, quantity) {
  return change(id, items().map((item) => (item.id === id ? { id, quantity } : item)));
}

async function add(product) {
  if (busy) return false;
  const current = inCart(product.id);
  const free = round(product.stock - current);
  // Unidades inteiras nunca recebem fracao de um saldo quebrado.
  const step = product.fractional ? Math.min(1, free) : (free >= 1 ? 1 : 0);
  if (step <= 0) {
    cartMessage(`Não há mais estoque disponível de ${product.name}.`);
    return false;
  }
  const next = current
    ? items().map((item) => (item.id === product.id ? { id: item.id, quantity: round(current + step) } : item))
    : [...items(), { id: product.id, quantity: step }];
  return change(product.id, next);
}

// Quantidade digitada: aceita virgula; recusa o que o estoque nao cobre.
function typed(line, text) {
  const clean = text.trim().replace(',', '.');
  const value = /^\d+(\.\d{1,3})?$/.test(clean) ? Number(clean) : NaN;
  let error = '';
  if (!(value > 0)) error = 'Informe uma quantidade maior que zero, com até 3 casas.';
  else if (!line.fractional && !Number.isInteger(value)) error = `${line.name} só aceita quantidade inteira.`;
  else if (value > line.stock) error = `Estoque disponível de ${line.name}: ${amount.format(line.stock)} ${line.unit}.`;
  if (error) {
    cartMessage(error);
    return renderCart(); // volta a quantidade anterior
  }
  return setQuantity(line.id, value);
}

function button(label, className, name, action, disabled) {
  const el = element('button', label, className);
  el.type = 'button';
  el.setAttribute('aria-label', name);
  el.disabled = Boolean(disabled);
  el.addEventListener('click', action);
  return el;
}

function renderLine(line) {
  const li = element('li');
  const gone = ['not_found', 'inactive', 'out'].includes(line.problem);
  const title = line.name || 'Produto indisponível';
  const head = element('div', undefined, 'pdv-line-head');
  head.append(element('strong', title),
    element('strong', money.format(line.subtotal), 'num'));

  const tools = element('div', undefined, 'pdv-qty');
  if (!gone) {
    const input = document.createElement('input');
    input.value = String(line.quantity).replace('.', ',');
    input.inputMode = line.fractional ? 'decimal' : 'numeric';
    input.autocomplete = 'off';
    input.setAttribute('aria-label', `Quantidade de ${title}`);
    input.addEventListener('change', () => typed(line, input.value));

    // Se o estoque caiu, diminuir ja ajusta para o que existe.
    const available = line.fractional ? line.stock : Math.floor(line.stock);
    const lower = Math.min(round(line.quantity - 1), available);
    tools.append(
      button('−', 'ghost small', `Diminuir ${title}`, () => setQuantity(line.id, lower), lower <= 0),
      input,
      button('+', 'ghost small', `Aumentar ${title}`, () => add(line), line.quantity >= available));
  }
  if (line.price !== undefined) {
    tools.append(element('span', `${line.unit} x ${money.format(line.price)}`, 'meta'));
  }
  tools.append(button('Remover', 'ghost small danger', `Remover ${title}`,
    () => sync(items().filter((item) => item.id !== line.id))));

  li.append(head, tools);
  if (line.problem) li.append(element('p', PROBLEMS[line.problem], 'low'));
  return li;
}

function renderCart() {
  $('lines').replaceChildren(...lines.map(renderLine));
  $('cart-empty').hidden = lines.length > 0;
  $('clear').disabled = !lines.length;
  $('pay').disabled = !lines.length || lines.some((line) => line.problem);
  $('count').textContent = `${lines.length} ${lines.length === 1 ? 'item' : 'itens'}`;
}

// ---------- Busca ----------

function renderFound() {
  $('found').replaceChildren(...found.map((p) => {
    const free = round(p.stock - inCart(p.id));
    const none = p.fractional ? free <= 0 : free < 1;
    const li = element('li');
    const info = element('div');
    info.append(element('strong', p.name), element('span', p.barcode, 'meta'),
      element('span', p.stock > 0 ? `Disponível: ${amount.format(Math.max(free, 0))} ${p.unit}` : 'Sem estoque',
        none ? 'low' : 'meta'));
    li.append(info, element('strong', money.format(p.price), 'num'),
      button('Adicionar', 'small', `Adicionar ${p.name}`, () => add(p), none));
    return li;
  }));
}

async function search() {
  clearTimeout(timer);
  const current = ++searchRequest;
  const params = new URLSearchParams({ supermarketId: store.id, view: 'pdv', q: $('q').value });
  const data = await api(`/api/products?${params}`);
  if (current !== searchRequest) return null;
  found = data.products;
  $('found-note').textContent = found.length
    ? (found.length >= 30 ? 'Mostrando os primeiros resultados. Refine a busca.' : '')
    : ($('q').value.trim() ? 'Nenhum produto ativo corresponde à pesquisa.' : 'Nenhum produto ativo neste supermercado.');
  renderFound();
  return data;
}

const showError = (err) => cartMessage(err.message);

$('q').addEventListener('input', () => {
  clearTimeout(timer);
  timer = setTimeout(() => search().catch(showError), 300);
});

// Enter (ou leitor de codigo de barras): codigo exato vai direto ao carrinho.
$('search-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const data = await search();
    if (!data || !data.exactId) return;
    if (await add(data.products.find((p) => p.id === data.exactId))) {
      $('q').value = '';
      await search();
    }
  } catch (err) {
    showError(err);
  }
  $('q').focus();
});

// ---------- Venda ----------

function showSale(open) {
  $('pdv-start').hidden = open;
  $('pdv-sale').hidden = !open;
}

async function refresh() {
  if ($('pdv-sale').hidden || busy) return;
  await sync(items());
  await search().catch(showError);
}

$('start').addEventListener('click', async () => {
  showSale(true);
  writeSale();
  renderCart();
  $('q').focus();
  await search().catch(showError);
});

function pay() {
  if (busy || $('pdv-sale').hidden || $('pay').disabled) return;
  location.assign('/pagamento.html');
}

$('pay').addEventListener('click', pay);
document.addEventListener('keydown', (event) => {
  if (event.key !== 'F2') return;
  event.preventDefault();
  pay();
});
$('refresh').addEventListener('click', refresh);
$('clear').addEventListener('click', async () => {
  if (busy || !window.confirm('Limpar todos os itens do carrinho?')) return;
  if (await sync([])) $('q').focus();
});

// Ao voltar para a aba, preco e estoque podem ter mudado.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refresh();
});

const start = () => openStorePage(async (sm) => {
  store = sm;
  const { user } = await api('/api/auth/me');
  storageKey = `sms.pdv.${user.id}.${sm.id}`;
  $('pdv-store').textContent = sm.name;
  $('pdv-operator').textContent = user.username;

  // Venda enviada sem resposta: conferir antes de mexer no carrinho.
  if (sessionStorage.getItem(`${storageKey}.pending`)) return location.replace('/pagamento.html');

  const saved = readSale();
  showSale(Boolean(saved));
  if (!saved) return;
  // Mantem o que estava salvo mesmo se a conferencia falhar agora.
  lines = saved.map((item) => ({ ...item, name: 'Conferindo...', subtotal: 0 }));
  renderCart();
  if (!await sync(saved)) throw new Error('Não foi possível conferir o carrinho.');
  await search();
});
$('retry').addEventListener('click', start);
start();
