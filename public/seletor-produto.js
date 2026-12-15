'use strict';

// Busca + lista de produtos, usada nos formularios e no filtro do historico.
function productPicker(search, select, { all, first }) {
  let found = new Map();
  let request = 0;
  let timer = null;

  async function load() {
    const current = ++request;
    const chosen = select.value;
    const kept = found.get(chosen);
    const params = new URLSearchParams({ supermarketId: store.id, view: 'products', q: search.value });
    if (all) params.set('all', '1');
    const { products } = await api(`/api/stock?${params}`);
    if (current !== request) return;

    // No filtro do historico, a escolha nao some quando a busca muda.
    const list = all && kept && !products.some((p) => p.id === chosen) ? [kept, ...products] : products;
    found = new Map(list.map((p) => [p.id, p]));
    select.replaceChildren(new Option(list.length ? first : 'Nenhum produto encontrado', ''),
      ...list.map((p) => new Option(`${p.name} - ${p.barcode}${p.active ? '' : ' (inativo)'}`, p.id)));
    select.value = found.has(chosen) ? chosen : '';
    select.dispatchEvent(new Event('refresh'));
  }

  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => load().catch((err) => showMessage(err.message)), 300);
  });

  return {
    load,
    selected: () => found.get(select.value) || null,
    byBarcode: (code) => [...found.values()].find((p) => p.barcode === code) || null
  };
}
