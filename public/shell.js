'use strict';

// Estrutura comum das telas privadas: cabeçalho, menu lateral, navegacao e
// janelas. Carregado antes do script de cada pagina.
// No modulo de caixa (body.shell-pdv) a barra lateral nao e criada: as telas
// usam uma barra compacta propria com VOLTAR, INICIO, TROCAR SUPERMERCADO e SAIR.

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
  const RECEIPTS = '/comprovantes.html';
  const RECEIPT = '/comprovante.html';
  const KEY = 'sms.nav';
  const COLLAPSE_KEY = 'sms.nav.collapsed';
  const MINIMAL = document.body.classList.contains('shell-pdv');

  const PAGES = { [HOME]: 'Painel', [SELECT]: 'Supermercados', [USERS]: 'Usuários',
    [PRODUCTS]: 'Produtos', [IMPORT]: 'Importar planilha', [STOCK]: 'Estoque', [HISTORY]: 'Histórico de estoque',
    [PDV]: 'PDV - Frente de caixa', [PAY]: 'Recebimento',
    [RECEIPTS]: 'Comprovantes de venda', [RECEIPT]: 'Comprovante de venda' };
  const PARENT = { [HOME]: SELECT, [USERS]: SELECT, [PRODUCTS]: HOME, [IMPORT]: PRODUCTS, [STOCK]: HOME,
    [HISTORY]: STOCK, [PDV]: HOME, [PAY]: PDV, [RECEIPTS]: HOME, [RECEIPT]: RECEIPTS };
  const ROLE_LABEL = { global_admin: 'Administrador Global', user: 'Usuário' };
  // Telas do ambiente administrativo (somente Administrador Global).
  const ADMIN_PAGES = [SELECT, USERS];
  const ADMIN_PAGE_LABEL = { [SELECT]: 'Partidas', [USERS]: 'Usuários' };
  // Caminho da tela: subtelas mostram o modulo de origem (ex.: Produtos › Importar planilha).
  function trail(page) {
    const parts = [PAGES[page]];
    for (let up = PARENT[page]; up && up !== HOME && up !== SELECT; up = PARENT[up]) parts.unshift(PAGES[up]);
    return parts.join(' › ');
  }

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

  // ---------- Ícones (traço único, 24x24, mesma espessura) ----------

  const ICONS = {
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    back: '<path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/>',
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M9.5 21v-6h5v6"/>',
    store: '<path d="M3.5 9 5 4h14l1.5 5"/><path d="M4.5 9v11h15V9"/><path d="M9 20v-6h6v6"/><path d="M8 4l-1 5M12 4v5M16 4l1 5"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-5.5 6.5-5.5s6.5 1.9 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c2.1.8 3.5 2.5 3.5 5.2"/>',
    exit: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>',
    box: '<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/>',
    cart: '<circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2.5 3.5h2.6l2.6 12.2a1.8 1.8 0 0 0 1.8 1.4h8.9a1.8 1.8 0 0 0 1.8-1.4L21.5 7H6"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20.5 20.5l-4.2-4.2"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.5-4.5L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.5 4.5L20 16"/><path d="M20 20v-4h-4"/>',
    receipt: '<path d="M5 3h14v18l-2.3-1.6L14.4 21 12 19.4 9.6 21l-2.3-1.6L5 21z"/><path d="M8.5 8h7M8.5 12h7M8.5 16h4"/>',
    printer: '<path d="M7 8V3h10v5"/><rect x="3" y="8" width="18" height="9" rx="2"/><path d="M7 14h10v7H7z"/>',
    download: '<path d="M12 3v12"/><path d="M7 11l5 5 5-5"/><path d="M4 20h16"/>',
    upload: '<path d="M12 16V4"/><path d="M7 8l5-5 5 5"/><path d="M4 20h16"/>',
    eye: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.7"/>',
    maximize: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    minimize: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
    history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 4v4h4"/><path d="M12 7.5V12l3 2"/>',
    check: '<path d="M4 12.5l5 5L20 6.5"/>',
    alert: '<path d="M12 3.5 2.5 20h19z"/><path d="M12 10v4.5M12 17.3v.2"/>',
    barcode: '<path d="M4 5v14M7 5v14M10 5v14M14 5v14M17 5v14M20 5v14"/>',
    camera: '<path d="M4 7h3l2-2.5h6L17 7h3v12H4z"/><circle cx="12" cy="13" r="3.2"/>',
    edit: '<path d="M4 20h4l10-10-4-4L4 16z"/><path d="M14 6l4 4"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
    keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.2M10 10h.2M14 10h.2M18 10h.2M7 14h10"/>',
    wallet: '<path d="M20 7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h15V7"/><path d="M16 13.5h2"/>',
    card: '<rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M2.5 9.5h19M6 15h4"/>',
    banknote: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.7"/><path d="M6 9.5v.2M18 14.5v.2"/>',
    qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3M20 14v.2M14 20v.2M20 17v4h-3"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>',
    functions: '<path d="M17 4h-4a3 3 0 0 0-3 3v13a2 2 0 0 1-2 2H6"/><path d="M8 11h8"/>',
    file: '<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4"/><path d="M9 12h6M9 16h6"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    admin: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>'
  };
  const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name] || ''}</svg>`;
  const soon = (label) =>
    `<span class="nav-item soon" aria-disabled="true">${icon('box')}${label}<small>Em breve</small></span>`;

  // Barra de progresso exibida ao trocar de tela.
  document.body.insertAdjacentHTML('afterbegin', '<div class="route-progress" id="route-progress" aria-hidden="true"></div>');
  const progress = () => $('route-progress');
  function startRoute() {
    if (progress()) progress().classList.add('is-active');
  }
  function stopRoute() {
    if (progress()) progress().classList.remove('is-active');
  }
  document.addEventListener('click', (event) => {
    const link = event.target.closest && event.target.closest('a[href]');
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
    if (hasStore === false && link.matches('a[data-store]')) return;
    if (link.hasAttribute('download') || link.target === '_blank') return;
    const href = link.getAttribute('href') || '';
    if (!href || href.startsWith('#') || href.startsWith('javascript:') || href.startsWith('mailto:')) return;
    let url;
    try { url = new URL(link.href, location.href); } catch (err) { return; }
    if (url.origin !== location.origin) return;
    if (url.pathname === location.pathname && url.search === location.search) return;
    if (link.classList.contains('off') || link.getAttribute('aria-disabled') === 'true') return;
    startRoute();
    setTimeout(stopRoute, 6000);
  }, true);
  window.addEventListener('pageshow', stopRoute);

  // Coloca um botao em estado de carregamento sem perder o rotulo original.
  function busy(button, on, label) {
    if (!button) return;
    if (on) {
      if (!button.dataset.originalHtml) button.dataset.originalHtml = button.innerHTML;
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      button.innerHTML = `<span class="spinner small" aria-hidden="true"></span><span>${label || 'Aguarde...'}</span>`;
    } else {
      button.disabled = false;
      button.removeAttribute('aria-busy');
      if (button.dataset.originalHtml) {
        button.innerHTML = button.dataset.originalHtml;
        delete button.dataset.originalHtml;
      }
    }
  }


  if (MINIMAL) {
    document.body.insertAdjacentHTML('afterbegin', `
      <header class="pdv-bar" id="pdv-bar">
        <div class="pdv-brand">
          <div class="sm-logo" id="logo" aria-hidden="true">SS</div>
          <div class="store-text">
            <strong id="store-name">Supermercado Simulator</strong>
            <span id="store-slug"></span>
          </div>
        </div>
        <span class="pdv-tag" id="crumb-label">${PAGES[path] ? trail(path) : 'PDV'}</span>
        <div class="pdv-bar-tools" id="pdv-bar-tools"></div>
        <nav class="pdv-nav" aria-label="Ações da sessão">
          <button id="back" class="btn ghost" type="button" hidden>${icon('back')}<span>VOLTAR</span></button>
          <a class="btn ghost" id="go-home" href="${HOME}" data-store>${icon('home')}<span>INÍCIO</span></a>
          <a class="btn ghost" id="switch" href="${SELECT}">${icon('store')}<span>TROCAR SUPERMERCADO</span></a>
          <button id="logout" class="btn ghost danger" type="button">${icon('exit')}<span>SAIR</span></button>
        </nav>
      </header>
    `);
  } else {
    document.body.insertAdjacentHTML('afterbegin', `
      <header class="topbar">
        <button id="menu-toggle" class="menu-toggle icon-btn" type="button" aria-controls="sidebar"
                aria-expanded="true" aria-label="Abrir ou fechar menu" title="Abrir ou fechar menu">${icon('menu')}</button>
        <button id="back" class="ghost small back-btn" type="button" hidden aria-label="Voltar">${icon('back')}<span>Voltar</span></button>
        <div class="crumb">
          <span class="crumb-label" id="crumb-page">${trail(path)}</span>
          <strong id="crumb-name">Nenhum supermercado selecionado</strong>
        </div>
        <div class="topbar-right">
          <span class="env-tag" id="env-tag" hidden></span>
          <div class="user-chip" title="Usuário conectado">
            <span class="user-avatar" id="user-avatar" aria-hidden="true">SS</span>
            <span class="user-info">
              <span class="user-name" id="who">Carregando...</span>
              <span class="user-role" id="who-role"></span>
            </span>
          </div>
          <nav class="actions" aria-label="Ações da sessão">
            <a class="btn quick-pdv" id="quick-pdv" href="${PDV}" data-store aria-label="Nova venda no PDV" title="Nova venda no PDV">${icon('cart')}<span>Nova venda</span></a>
            <a class="btn ghost" id="go-home" href="${HOME}" data-store aria-label="Início" title="Início">${icon('home')}<span>Início</span></a>
            <a class="btn ghost" id="switch" href="${SELECT}" aria-label="Trocar supermercado" title="Trocar supermercado">${icon('store')}<span>Trocar</span></a>
            <button id="logout" class="ghost danger" type="button" aria-label="Sair" title="Sair">${icon('exit')}<span>Sair</span></button>
          </nav>
        </div>
      </header>
      <aside class="sidebar" id="sidebar" aria-label="Menu lateral">
        <div class="sidebar-head">
          <div class="store">
            <div class="sm-logo" id="logo" aria-hidden="true">SS</div>
            <div class="store-text">
              <strong id="store-name">Supermercado Simulator</strong>
              <span id="store-slug"></span>
            </div>
          </div>
          <button id="menu-close" class="sidebar-close" type="button" aria-label="Fechar menu" title="Fechar menu">${icon('close')}</button>
        </div>
        <nav class="nav" id="shell-nav" aria-label="Menu"></nav>
      </aside>
      <div class="scrim" id="scrim" hidden></div>
    `);
  }

  const $ = (id) => document.getElementById(id);

  // ---------- Menu por ambiente (ADMIN e USER) ----------

  function navLink(href, id, label, iconName, opts = {}) {
    const active = opts.active ? opts.active.includes(path) : href === path;
    const attrs = [`href="${href}"`, id ? `id="${id}"` : '', opts.store ? 'data-store' : '',
      active ? 'aria-current="page"' : ''].filter(Boolean).join(' ');
    return `<a ${attrs}>${icon(iconName)}${label}</a>`;
  }

  function renderNav(user, adminEnv) {
    const nav = $('shell-nav');
    if (!nav) return;
    const isAdmin = Boolean(user && user.role === 'global_admin');
    const groups = [];

    if (adminEnv) {
      // Ambiente administrativo: somente funções de administração do sistema.
      groups.push({ title: 'Administração', admin: true, items: [
        navLink(SELECT, 'nav-partidas', 'Partidas', 'store'),
        navLink(USERS, 'nav-users', 'Usuários', 'users')
      ] });
    } else {
      // Ambiente operacional da partida.
      const partida = [navLink(HOME, 'nav-home', 'Painel', 'home', { store: true })];
      if (!isAdmin) partida.push(navLink(SELECT, 'nav-select', 'Supermercados', 'store'));
      groups.push({ title: 'Partida', items: partida });
      groups.push({ title: 'Vendas', items: [
        navLink(PDV, 'nav-pdv', 'PDV - Frente de caixa', 'cart', { store: true, active: [PDV, PAY] }),
        navLink(RECEIPTS, 'nav-receipts', 'Comprovantes', 'receipt', { store: true, active: [RECEIPTS, RECEIPT] })
      ] });
      groups.push({ title: 'Catálogo e estoque', items: [
        navLink(PRODUCTS, 'nav-products', 'Produtos', 'box', { store: true, active: [PRODUCTS, IMPORT] }),
        navLink(STOCK, 'nav-stock', 'Estoque', 'refresh', { store: true, active: [STOCK, HISTORY] })
      ] });
      groups.push({ title: 'Em breve', items: [
        soon('Compras'), soon('Financeiro'), soon('Relatórios')
      ] });
      if (isAdmin) {
        groups.push({ title: 'Administração', admin: true, items: [
          navLink(SELECT, 'nav-admin-partidas', 'Partidas', 'store'),
          navLink(USERS, 'nav-admin-users', 'Usuários', 'users')
        ] });
      }
    }

    nav.innerHTML = groups.map((group) =>
      `<div class="nav-group${group.admin ? ' nav-group-admin' : ''}">` +
      (group.title ? `<p class="side-title">${group.title}</p>` : '') +
      group.items.join('') + '</div>').join('');
    applyStoreLock();
  }

  function applyStoreLock() {
    for (const el of document.querySelectorAll('a[data-store]')) {
      el.classList.toggle('off', hasStore === false);
    }
  }

  function showAdminBrand() {
    if ($('store-name')) $('store-name').textContent = 'Supermercado Simulator';
    if ($('store-slug')) $('store-slug').textContent = 'Administração do sistema';
    if ($('logo')) $('logo').textContent = 'SS';
    document.body.style.removeProperty('--p');
    document.body.style.removeProperty('--s');
  }

  // Preenche botões marcados com data-icon="nome" (HTML das páginas).
  for (const el of document.querySelectorAll('[data-icon]')) {
    if (!el.querySelector('svg')) el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon));
  }

  function updateBack() {
    const back = $('back');
    if (back) back.hidden = !backTarget();
  }

  // ---------- Menu lateral: recolhivel no computador, sobreposto no celular ----------

  const smallScreen = () => window.matchMedia('(max-width: 1024px)').matches;

  function readCollapsed() {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === '1';
    } catch (err) {
      return false;
    }
  }

  function saveCollapsed(value) {
    try {
      localStorage.setItem(COLLAPSE_KEY, value ? '1' : '0');
    } catch (err) {
      // Sem armazenamento: a escolha vale so enquanto a tela estiver aberta.
    }
  }

  function updateMenuButton() {
    const toggle = $('menu-toggle');
    if (!toggle) return;
    const open = smallScreen()
      ? document.body.classList.contains('menu-open')
      : !document.body.classList.contains('nav-collapsed');
    toggle.setAttribute('aria-expanded', String(open));
    const label = open ? 'Fechar menu' : 'Abrir menu';
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
  }

  function menu(open) {
    const sidebar = $('sidebar');
    if (smallScreen()) {
      const wasOpen = document.body.classList.contains('menu-open');
      document.body.classList.toggle('menu-open', open);
      if ($('scrim')) $('scrim').hidden = !open;
      if (open) {
        const target = $('menu-close') || (sidebar && sidebar.querySelector('a, button'));
        if (target) target.focus();
      } else if (wasOpen && sidebar && sidebar.contains(document.activeElement) && $('menu-toggle')) {
        $('menu-toggle').focus();
      }
    } else {
      const collapsed = !open;
      document.body.classList.toggle('nav-collapsed', collapsed);
      saveCollapsed(collapsed);
      if (collapsed && sidebar && sidebar.contains(document.activeElement) && $('menu-toggle')) {
        $('menu-toggle').focus();
      }
    }
    updateMenuButton();
  }

  if (!MINIMAL) {
    if (readCollapsed()) document.body.classList.add('nav-collapsed');
    updateMenuButton();
    $('menu-toggle').addEventListener('click', () => {
      const open = smallScreen()
        ? !document.body.classList.contains('menu-open')
        : document.body.classList.contains('nav-collapsed');
      menu(open);
    });
    $('scrim').addEventListener('click', () => menu(false));
    if ($('menu-close')) $('menu-close').addEventListener('click', () => menu(false));
    if ($('sidebar')) {
      $('sidebar').addEventListener('click', (event) => {
        if (smallScreen() && event.target.closest('a[href]')) menu(false);
      });
    }
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && document.body.classList.contains('menu-open')) menu(false);
    });
    const media = window.matchMedia('(max-width: 1024px)');
    const onBreakpoint = () => {
      document.body.classList.remove('menu-open');
      if ($('scrim')) $('scrim').hidden = true;
      updateMenuButton();
    };
    if (media.addEventListener) media.addEventListener('change', onBreakpoint);
    else if (media.addListener) media.addListener(onBreakpoint);
  }

  // ---------- Ações ----------

  function notify(text) {
    const box = $('message');
    if (!box) return;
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

  document.addEventListener('click', (event) => {
    const link = event.target.closest && event.target.closest('a[data-store]');
    if (!link || hasStore !== false) return;
    event.preventDefault();
    menu(false);
    notify('Para abrir o painel e os módulos, escolha um supermercado ativo e clique em ENTRAR.');
  }, true);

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
    if (!box) return;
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
    applyStoreLock();
    // No ambiente administrativo o supermercado selecionado não aparece:
    // a administração cuida de todas as partidas.
    if (document.body.classList.contains('env-admin')) {
      showAdminBrand();
      if ($('crumb-name')) $('crumb-name').textContent = 'Administração';
      return;
    }
    if ($('crumb-name')) $('crumb-name').textContent = sm ? sm.name : 'Nenhum supermercado selecionado';
    if ($('store-name')) $('store-name').textContent = sm ? sm.name : 'Supermercado Simulator';
    if ($('store-slug')) $('store-slug').textContent = sm ? `@${sm.slug}` : '';
    if (sm) {
      fillLogo($('logo'), sm);
      document.body.style.setProperty('--p', sm.primaryColor);
      document.body.style.setProperty('--s', sm.secondaryColor);
    } else {
      if ($('logo')) $('logo').textContent = 'SS';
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
    const isAdmin = Boolean(user && user.role === 'global_admin');
    const adminEnv = isAdmin && ADMIN_PAGES.includes(path);
    const roleLabel = ROLE_LABEL[user.role] || user.role;
    document.body.classList.toggle('env-admin', adminEnv);
    document.body.classList.toggle('env-user', !adminEnv);
    if ($('who')) $('who').textContent = user.username;
    if ($('who-role')) $('who-role').textContent = roleLabel;
    if ($('user-avatar')) $('user-avatar').textContent = initials(user.username);

    if (!MINIMAL) {
      renderNav(user, adminEnv);
      const goHome = $('go-home');
      if (goHome) {
        if (adminEnv) {
          goHome.href = SELECT;
          goHome.removeAttribute('data-store');
          goHome.classList.remove('off');
          goHome.setAttribute('aria-label', 'Partidas');
        } else {
          goHome.href = HOME;
          goHome.setAttribute('data-store', '');
          goHome.setAttribute('aria-label', 'Início');
        }
      }
      applyStoreLock();
      if ($('switch')) $('switch').hidden = adminEnv;
      if ($('quick-pdv')) $('quick-pdv').hidden = adminEnv;
      if ($('env-tag')) {
        $('env-tag').hidden = false;
        $('env-tag').textContent = adminEnv ? 'Ambiente administrativo' : 'Ambiente operacional';
        $('env-tag').className = `env-tag ${adminEnv ? 'admin' : 'user'}`;
      }
      if ($('crumb-page')) {
        $('crumb-page').textContent = adminEnv
          ? `Administração › ${ADMIN_PAGE_LABEL[path] || PAGES[path] || 'Partidas'}`
          : trail(path);
      }
      if (adminEnv) {
        if ($('crumb-name')) $('crumb-name').textContent = 'Administração';
        showAdminBrand();
      }
    }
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
      back.innerHTML = `${icon('back')}<span>VOLTAR</span>`;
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

  return { drop, reset, setUser, setSupermarket, refreshCurrent, fillLogo, markClean, icon, busy, startRoute, stopRoute };
})();
