'use strict';

// Estrutura comum das telas privadas: cabeçalho, menu lateral, navegação e
// janelas. Carregado antes do script de cada página.

const Shell = (() => {
  const HOME = '/app.html';
  const SELECT = '/supermercados.html';
  const USERS = '/usuarios.html';
  const PRODUCTS = '/produtos.html';
  const IMPORT = '/importar.html';
  const STOCK = '/estoque.html';
  const HISTORY = '/historico.html';
  const PDV = '/pdv.html';
  const PAY = '/pagamento.html';
  const KEY = 'sms.nav';

  const PAGES = { [HOME]: 'Painel', [SELECT]: 'Supermercados', [USERS]: 'Usuários',
    [PRODUCTS]: 'Produtos', [IMPORT]: 'Importar planilha', [STOCK]: 'Estoque', [HISTORY]: 'Histórico de estoque',
    [PDV]: 'PDV - Frente de caixa', [PAY]: 'Recebimento' };
  const PARENT = { [HOME]: SELECT, [USERS]: SELECT, [PRODUCTS]: HOME, [IMPORT]: PRODUCTS, [STOCK]: HOME, [HISTORY]: STOCK, [PDV]: HOME, [PAY]: PDV };
  const ROLE_LABEL = { global_admin: 'Administrador Global', user: 'Usuário' };

  const path = location.pathname;
  let leaving = false;
  let hasStore = null; // null = ainda não se sabe
  let currentRequest = 0;

  // ---------- Histórico da sessão (sobrevive a atualizar a página) ----------

  function read() {
    try {
      const value = JSON.parse(sessionStorage.getItem(KEY));
      return Array.isArray(value) ? value.filter((item) => Object.hasOwn(PAGES, item)) : [];
    } catch (err) {
      return [];
    }
  }

  function write(stack) {
    try {
      sessionStorage.setItem(KEY, JSON.stringify(stack.slice(-20)));
    } catch (err) {
      // Sem armazenamento, o Voltar usa a tela "pai".
    }
  }

  function record() {
    const stack = read();
    const entry = performance.getEntriesByType('navigation')[0];
    // Voltar do próprio navegador: desfaz um passo em vez de empilhar.
    if (entry && entry.type === 'back_forward' && stack[stack.length - 2] === path) stack.pop();
    else if (stack[stack.length - 1] !== path) stack.push(path);
    write(stack);
  }

  function backTarget() {
    const stack = read();
    const previous = stack[stack.length - 2];
    return (previous !== path && previous) || PARENT[path] || null;
  }

  // Tira do histórico uma tela que deixou de ser acessível (evita ir e voltar sem fim).
  function drop(page) {
    write(read().filter((item, i, all) => item !== page && item !== all[i - 1]));
    updateBack();
  }

  // Chamado ao encerrar a sessão: limpa o histórico e libera a saída.
  function reset() {
    leaving = true;
    try {
      sessionStorage.removeItem(KEY);
      sessionStorage.removeItem('sms.usersSearch');
      // Carrinhos do PDV nao passam para o proximo operador.
      for (const key of Object.keys(sessionStorage)) {
        if (key.startsWith('sms.pdv.')) sessionStorage.removeItem(key);
      }
    } catch (err) { /* sem armazenamento */ }
  }

  // ---------- Marcação ----------

  const ICONS = {
    menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
    home: '<path d="M3 11l9-8 9 8v10h-6v-6H9v6H3z"/>',
    store: '<path d="M4 10v10h16V10M3 4h18l1 6H2zM9 20v-6h6v6"/>',
    users: '<circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-6 7-6s7 2 7 6M16 4a4 4 0 010 8M18 15c3 1 4 3 4 6"/>',
    exit: '<path d="M10 4H4v16h6M15 8l5 4-5 4M20 12H9"/>',
    box: '<path d="M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10"/>'
  };
  const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
  const current = (page) => (page === path ? ' aria-current="page"' : '');
  const soon = (label) =>
    `<span class="nav-item soon" aria-disabled="true">${icon('box')}${label}<small>Em breve</small></span>`;

  document.body.insertAdjacentHTML('afterbegin', `
    <header class="topbar">
      <button id="menu-toggle" class="ghost menu-toggle" type="button" aria-controls="sidebar" aria-expanded="false">${icon('menu')}<span>Menu</span></button>
      <button id="back" class="ghost" type="button" hidden>← VOLTAR</button>
      <div class="crumb">
        <span class="crumb-label" id="crumb-page">${PAGES[path] || ''}</span>
        <strong id="crumb-name">Nenhum supermercado selecionado</strong>
      </div>
      <nav class="actions" aria-label="Ações da sessão">
        <a class="btn ghost" id="go-home" href="${HOME}">${icon('home')}<span>INÍCIO</span></a>
        <a class="btn ghost" id="switch" href="${SELECT}">${icon('store')}<span>TROCAR SUPERMERCADO</span></a>
        <button id="logout" class="ghost danger" type="button">${icon('exit')}<span>SAIR</span></button>
      </nav>
    </header>
    <aside class="sidebar" id="sidebar" aria-label="Menu lateral">
      <div class="store">
        <div class="sm-logo" id="logo" aria-hidden="true">SS</div>
        <div class="store-text">
          <strong id="store-name">Supermercado Simulator</strong>
          <span id="store-slug"></span>
        </div>
      </div>
      <nav class="nav" aria-label="Módulos">
        <a href="${HOME}" id="nav-home"${current(HOME)}>${icon('home')}Painel</a>
        <a href="${SELECT}"${current(SELECT)}>${icon('store')}Supermercados</a>
        <a href="${USERS}" id="nav-users"${current(USERS)} hidden>${icon('users')}Usuários</a>
        <p class="side-title">Operação</p>
        <a href="${PDV}" id="nav-pdv"${current(PDV) || current(PAY)}>${icon('box')}PDV - Frente de caixa</a><a href="${PRODUCTS}" id="nav-products"${current(IMPORT) || current(PRODUCTS)}>${icon('box')}Produtos</a><a href="${STOCK}" id="nav-stock"${current(STOCK) || current(HISTORY)}>${icon('box')}Estoque</a>${soon('Compras')}
        <p class="side-title">Gestão</p>
        ${soon('Financeiro')}${soon('Relatórios')}
      </nav>
      <div class="who"><span id="who">Carregando...</span></div>
    </aside>
    <div class="scrim" id="scrim" hidden></div>
  `);

  const $ = (id) => document.getElementById(id);

  function updateBack() {
    $('back').hidden = !backTarget();
  }

  // ---------- Menu (tablet e celular) ----------

  function menu(open) {
    document.body.classList.toggle('menu-open', open);
    $('scrim').hidden = !open;
    $('menu-toggle').setAttribute('aria-expanded', String(open));
  }

  $('menu-toggle').addEventListener('click', () => menu(!document.body.classList.contains('menu-open')));
  $('scrim').addEventListener('click', () => menu(false));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') menu(false);
  });

  // ---------- Ações ----------

  function notify(text) {
    const box = $('message');
    box.textContent = text;
    box.classList.remove('ok');
    box.hidden = false;
    box.scrollIntoView({ block: 'nearest' });
  }

  $('back').addEventListener('click', () => {
    const target = backTarget();
    if (!target) return;
    const stack = read();
    stack.pop();
    if (stack[stack.length - 1] !== target) stack.push(target);
    write(stack);
    location.assign(target);
  });

  for (const id of ['go-home', 'nav-home', 'nav-pdv', 'nav-products', 'nav-stock']) {
    $(id).addEventListener('click', (event) => {
      if (hasStore !== false) return;
      event.preventDefault();
      menu(false);
      notify('Para abrir o painel e os módulos, escolha um supermercado ativo e clique em ENTRAR.');
    });
  }

  $('logout').addEventListener('click', async () => {
    const button = $('logout');
    if (!confirmDiscard()) return;
    button.disabled = true;
    try {
      const res = await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      button.disabled = false;
      notify('Não foi possível sair. Verifique a conexão e tente de novo.');
      return;
    }
    reset();
    location.replace('/');
  });

  // ---------- Identificação ----------

  function initials(text) {
    return String(text || '').split(/\s+/).filter(Boolean).slice(0, 2)
      .map((word) => word[0]).join('').toUpperCase();
  }

  function fillLogo(box, sm) {
    box.textContent = initials(sm.name);
    if (!sm.logoUrl) return;
    const img = document.createElement('img');
    img.src = sm.logoUrl;
    img.alt = '';
    img.addEventListener('error', () => { box.textContent = initials(sm.name); });
    box.replaceChildren(img);
  }

  function setSupermarket(sm) {
    currentRequest += 1;
    hasStore = Boolean(sm);
    for (const id of ['go-home', 'nav-home', 'nav-pdv', 'nav-products', 'nav-stock']) $(id).classList.toggle('off', !sm);
    $('crumb-name').textContent = sm ? sm.name : 'Nenhum supermercado selecionado';
    $('store-name').textContent = sm ? sm.name : 'Supermercado Simulator';
    $('store-slug').textContent = sm ? `@${sm.slug}` : '';
    if (sm) {
      fillLogo($('logo'), sm);
      document.body.style.setProperty('--p', sm.primaryColor);
      document.body.style.setProperty('--s', sm.secondaryColor);
    } else {
      $('logo').textContent = 'SS';
      document.body.style.removeProperty('--p');
      document.body.style.removeProperty('--s');
    }
  }

  // Nas telas fora do painel: mostra qual é o supermercado atual.
  async function refreshCurrent() {
    const request = ++currentRequest;
    try {
      const res = await fetch('/api/supermarkets/current', { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (request === currentRequest) setSupermarket(data.supermarket);
    } catch (err) {
      // Só o cabeçalho fica sem o nome; a tela mostra os próprios erros.
    }
  }

  function setUser(user) {
    $('who').textContent = `${user.username} - ${ROLE_LABEL[user.role] || user.role}`;
    $('nav-users').hidden = user.role !== 'global_admin';
  }

  // ---------- Janelas (dialogs) ----------

  const baselines = new WeakMap();

  // Campos que só são gravados ao salvar (ou ao adicionar).
  function snapshot(dialog) {
    return [...dialog.querySelectorAll('input, .field select')].map((field) => field.value).join('\u0000');
  }

  function markClean(dialog) {
    baselines.set(dialog, snapshot(dialog));
  }

  function isDirty(dialog) {
    return dialog.open && baselines.has(dialog) && baselines.get(dialog) !== snapshot(dialog);
  }

  function confirmDiscard() {
    const dirty = [...document.querySelectorAll('dialog')].some(isDirty);
    return !dirty || window.confirm('Há alterações não salvas. Descartar e voltar?');
  }

  function setupDialogs() {
    for (const dialog of document.querySelectorAll('dialog')) {
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'ghost small dialog-back';
      back.textContent = '← VOLTAR';
      back.addEventListener('click', () => dialog.close());
      dialog.prepend(back);

      // Captura: pergunta antes de o botão Voltar/Cancelar/Fechar agir.
      dialog.addEventListener('click', (event) => {
        if (!event.target.closest('.dialog-back, [data-dismiss]')) return;
        if (confirmDiscard()) return;
        event.preventDefault();
        event.stopPropagation();
      }, true);
      dialog.addEventListener('cancel', (event) => {
        if (!confirmDiscard()) event.preventDefault();
      });

      new MutationObserver(() => { if (dialog.open) markClean(dialog); })
        .observe(dialog, { attributes: true, attributeFilter: ['open'] });
    }
  }

  window.addEventListener('beforeunload', (event) => {
    if (leaving || ![...document.querySelectorAll('dialog')].some(isDirty)) return;
    event.preventDefault();
    event.returnValue = '';
  });

  // Tela restaurada do cache do navegador: recarrega para revalidar a sessão.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) location.reload();
  });

  record();
  updateBack();
  setupDialogs();

  return { drop, reset, setUser, setSupermarket, refreshCurrent, fillLogo, markClean };
})();
