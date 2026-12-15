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
let searched = false;
let lastRead = { code: '', at: 0 };

function element(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function iconButton(iconName, label, className, action, disabled) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = className;
  el.innerHTML = `${Shell.icon(iconName)}<span>${label}</span>`;
  el.setAttribute('aria-label', label.replace(/<[^>]*>/g, ''));
  el.title = el.getAttribute('aria-label');
  el.disabled = Boolean(disabled);
  el.addEventListener('click', action);
  return el;
}

function iconOnly(iconName, label, className, action, disabled) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = className;
  el.innerHTML = Shell.icon(iconName);
  el.setAttribute('aria-label', label);
  el.title = label;
  el.disabled = Boolean(disabled);
  el.addEventListener('click', action);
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

// ---------- Barra do PDV: tela cheia, atalho de comprovantes e relogio ----------

function fullscreenElement() {
  return document.fullscreenElement || document.webkitFullscreenElement || null;
}

function setupBar() {
  const tools = $('pdv-bar-tools');
  if (tools) {
    const receipts = document.createElement('a');
    receipts.className = 'btn ghost';
    receipts.href = '/comprovantes.html';
    receipts.innerHTML = `${Shell.icon('receipt')}<span>Comprovantes</span>`;
    receipts.title = 'Consultar comprovantes de venda';
    tools.append(receipts);

    const clock = document.createElement('span');
    clock.className = 'pdv-clock';
    clock.id = 'pdv-clock';
    tools.append(clock);
    const tick = () => {
      clock.textContent = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      clock.title = new Date().toLocaleDateString('pt-BR');
    };
    tick();
    setInterval(tick, 15000);

    const supported = document.documentElement.requestFullscreen ||
      document.documentElement.webkitRequestFullscreen;
    if (supported) {
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.id = 'fs-toggle';
      toggle.className = 'btn ghost';
      const paint = () => {
        const on = Boolean(fullscreenElement());
        toggle.innerHTML = `${Shell.icon(on ? 'minimize' : 'maximize')}<span>${on ? 'Sair da tela cheia' : 'Tela cheia'}</span>`;
        toggle.setAttribute('aria-pressed', String(on));
        toggle.title = on ? 'Sair da tela cheia' : 'Operar em tela cheia';
      };
      toggle.addEventListener('click', async () => {
        try {
          if (fullscreenElement()) {
            await (document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen());
          } else {
            const root = document.documentElement;
            const request = root.requestFullscreen || root.webkitRequestFullscreen;
            await request.call(root);
          }
        } catch (err) {
          cartMessage('Não foi possível mudar para tela cheia. Tente o botão novamente.');
        }
      });
      const onChange = () => {
        document.body.classList.toggle('is-fullscreen', Boolean(fullscreenElement()));
        paint();
      };
      document.addEventListener('fullscreenchange', onChange);
      document.addEventListener('webkitfullscreenchange', onChange);
      paint();
      tools.append(toggle);
    }
  }
  const date = $('pdv-date');
  if (date) {
    date.textContent = new Date().toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }
}

// ---------- Carrinho ----------

function setCatalogLoading(on) {
  const box = $('found-loading');
  const list = $('found');
  if (!box || !list) return;
  box.hidden = !on;
  list.classList.toggle('is-loading', on);
}

function setCartSkeleton(on) {
  const box = $('cart-loading');
  if (!box) return;
  box.hidden = !on;
  if (on) {
    $('lines').hidden = true;
    $('cart-empty').hidden = true;
  } else {
    $('lines').hidden = false;
  }
}

// Confere o carrinho no servidor e redesenha. Devolve true se deu certo.
async function sync(next, options) {
  if (busy) return false;
  busy = true;
  const opts = options || {};
  $('pdv-sale').setAttribute('aria-busy', 'true');
  $('pay').disabled = true;
  if (opts.skeleton) setCartSkeleton(true);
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
  setCartSkeleton(false);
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
    if (window.Bipe) Bipe.play('erro');
    return false;
  }
  const next = current
    ? items().map((item) => (item.id === product.id ? { id: item.id, quantity: round(current + step) } : item))
    : [...items(), { id: product.id, quantity: step }];
  const ok = await change(product.id, next);
  if (ok && window.Bipe) Bipe.play('add');
  return ok;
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

function renderLine(line) {
  const li = element('li', undefined, 'pdv-line');
  const gone = ['not_found', 'inactive', 'out'].includes(line.problem);
  const title = line.name || 'Produto indisponível';
  if (gone) li.classList.add('is-gone');
  if (line.problem) li.classList.add('has-problem');

  const top = element('div', undefined, 'pdv-line-top');
  const nameBox = element('div', undefined, 'pdv-line-name');
  nameBox.append(element('strong', title));
  if (line.price !== undefined) {
    nameBox.append(element('span', `${line.unit} · ${money.format(line.price)} / ${line.unit}`, 'pdv-line-meta'));
  }
  const remove = iconOnly('trash', `Remover ${title}`, 'pdv-icon-btn danger',
    () => sync(items().filter((item) => item.id !== line.id)), busy);
  top.append(nameBox, remove);

  const bottom = element('div', undefined, 'pdv-line-bottom');
  const tools = element('div', undefined, 'pdv-qty');
  if (!gone) {
    const input = document.createElement('input');
    input.value = String(line.quantity).replace('.', ',');
    input.inputMode = line.fractional ? 'decimal' : 'numeric';
    input.autocomplete = 'off';
    input.setAttribute('aria-label', `Quantidade de ${title}`);

    // Se o estoque caiu, diminuir ja ajusta para o que existe.
    const available = line.fractional ? line.stock : Math.floor(line.stock);
    const lower = Math.min(round(line.quantity - 1), available);
    input.addEventListener('change', () => typed(line, input.value));
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); input.blur(); }
    });
    tools.append(
      iconOnly('minus', `Diminuir ${title}`, 'pdv-step', () => setQuantity(line.id, lower), lower <= 0 || busy),
      input,
      iconOnly('plus', `Aumentar ${title}`, 'pdv-step', () => add(line), line.quantity >= available || busy));
  }
  bottom.append(tools);
  if (line.subtotal !== undefined) {
    bottom.append(element('strong', money.format(line.subtotal), 'pdv-line-subtotal'));
  }

  li.append(top, bottom);
  if (line.problem) li.append(element('p', PROBLEMS[line.problem], 'pdv-line-problem'));
  return li;
}

function renderCart() {
  $('lines').replaceChildren(...lines.map(renderLine));
  $('cart-empty').hidden = lines.length > 0;
  $('clear').disabled = !lines.length || busy;
  $('refresh').disabled = busy;
  $('pay').disabled = busy || !lines.length || lines.some((line) => line.problem);
  const count = `${lines.length} ${lines.length === 1 ? 'item' : 'itens'}`;
  $('count').textContent = count;
  $('count-summary').textContent = String(lines.length);
}

// ---------- Busca ----------

function renderFound() {
  $('found').replaceChildren(...found.map((p) => {
    const free = round(p.stock - inCart(p.id));
    const none = p.fractional ? free <= 0 : free < 1;
    const li = element('li', undefined, none ? 'pdv-result is-out' : 'pdv-result');
    const info = element('div', undefined, 'pdv-result-info');
    info.append(element('strong', p.name, 'pdv-result-name'));
    const meta = element('div', undefined, 'pdv-result-meta');
    meta.append(element('span', p.barcode, 'pdv-code'));
    meta.append(element('span', p.unit, 'pdv-unit'));
    if (p.stock > 0) {
      meta.append(element('span', `Disponível: ${amount.format(Math.max(free, 0))} ${p.unit}`,
        none ? 'pdv-stock low' : 'pdv-stock'));
    } else {
      meta.append(element('span', 'Sem estoque', 'pdv-stock low'));
    }
    info.append(meta);
    const side = element('div', undefined, 'pdv-result-side');
    side.append(element('strong', money.format(p.price), 'pdv-result-price'));
    side.append(iconButton('plus', 'Adicionar', 'pdv-add', () => add(p), none || busy));
    side.lastChild.setAttribute('aria-label', `Adicionar ${p.name}`);
    side.lastChild.title = `Adicionar ${p.name}`;
    li.append(info, side);
    return li;
  }));
  const empty = $('found-empty');
  if (!searched) {
    empty.hidden = false;
    empty.textContent = $('q').value.trim()
      ? 'Pressione Enter ou clique em Buscar para pesquisar.'
      : 'Pesquise pelo nome ou leia um código de barras.';
    return;
  }
  if (found.length) {
    empty.hidden = true;
    return;
  }
  empty.hidden = false;
  empty.textContent = $('q').value.trim()
    ? 'Nenhum produto ativo corresponde à pesquisa.'
    : 'Nenhum produto ativo neste supermercado.';
}

async function search() {
  clearTimeout(timer);
  const current = ++searchRequest;
  setCatalogLoading(true);
  const note = $('found-note');
  note.textContent = 'Buscando produtos...';
  try {
    const params = new URLSearchParams({ supermarketId: store.id, view: 'pdv', q: $('q').value });
    const data = await api(`/api/products?${params}`);
    if (current !== searchRequest) return null;
    found = data.products;
    searched = true;
    note.textContent = found.length
      ? (found.length >= 30 ? 'Mostrando os primeiros resultados. Refine a busca.' : '')
      : '';
    renderFound();
    return data;
  } finally {
    if (current === searchRequest) setCatalogLoading(false);
  }
}

const showError = (err) => cartMessage(err.message);

$('q').addEventListener('input', () => {
  clearTimeout(timer);
  timer = setTimeout(() => search().catch(showError), 300);
});

// Codigo reconhecido (leitor fisico ou camera): busca, mostra o produto e adiciona.
async function scan(raw) {
  const code = String(raw || '').trim();
  if (!code || busy) return;
  const now = Date.now();
  if (lastRead.code === code && now - lastRead.at < 1500) return;
  lastRead = { code, at: now };
  if ($('pdv-sale').hidden) {
    showSale(true);
    writeSale();
    renderCart();
  }
  $('q').value = code;
  try {
    const data = await search();
    if (!data) return;
    if (data.exactId) {
      const product = data.products.find((p) => p.id === data.exactId);
      if (window.Bipe) Bipe.play('ok');
      if (product && await add(product)) {
        cartMessage(`Código lido: ${product.name} adicionado ao carrinho.`, true);
      } else if (window.Bipe) {
        Bipe.play('erro');
      }
    } else {
      if (window.Bipe) Bipe.play('erro');
      cartMessage(`Código "${code}" não encontrado neste supermercado.`);
    }
  } catch (err) {
    if (window.Bipe) Bipe.play('erro');
    showError(err);
  }
  $('q').focus();
  $('q').select();
}

// Enter (ou leitor de codigo de barras): codigo exato vai direto ao carrinho.
$('search-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  const text = $('q').value.trim();
  if (!text) { $('q').focus(); return; }
  try {
    const data = await search();
    if (!data) return;
    if (data.exactId) {
      const product = data.products.find((p) => p.id === data.exactId);
      if (window.Bipe) Bipe.play('ok');
      if (product && await add(product)) {
        cartMessage(`Produto adicionado: ${product.name}.`, true);
      } else if (window.Bipe) {
        Bipe.play('erro');
      }
    } else if (!data.products.length && window.Bipe) {
      Bipe.play('erro');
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
  document.body.classList.toggle('pdv-active', open);
}

async function refresh() {
  if ($('pdv-sale').hidden || busy) return;
  await sync(items());
  if (searched) await search().catch(showError);
}

$('start').addEventListener('click', () => {
  showSale(true);
  writeSale();
  renderCart();
  renderFound();
  $('q').focus();
});

$('reader-toggle').addEventListener('click', () => Leitor.openCamera());
Leitor.configure({ onCode: (code) => scan(code) });

function pay() {
  if (busy || $('pdv-sale').hidden || $('pay').disabled) return;
  $('pay').disabled = true;
  location.assign('/pagamento.html');
}

$('pay').addEventListener('click', pay);
document.addEventListener('keydown', (event) => {
  if (event.key === 'F2' && !$('pdv-sale').hidden) {
    event.preventDefault();
    pay();
  } else if (event.key === 'F3' && !$('pdv-sale').hidden) {
    event.preventDefault();
    $('q').focus();
    $('q').select();
  }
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

setupBar();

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
  if (!saved) {
    renderFound();
    return;
  }
  // Mantem o que estava salvo mesmo se a conferencia falhar agora.
  lines = saved.map((item) => ({ ...item, name: 'Conferindo...', subtotal: 0, unit: '' }));
  renderCart();
  if (!await sync(saved, { skeleton: true })) throw new Error('Não foi possível conferir o carrinho.');
  renderFound();
});
$('retry').addEventListener('click', start);
start();
