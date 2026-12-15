'use strict';

// Formularios de entrada, saida e ajuste. Usa store, amount e load de estoque.js.
const MOVES = {
  entry: { title: 'Entrada de mercadoria', quantity: 'Quantidade recebida *', detail: 'Observação (opcional)', done: 'Entrada registrada.' },
  exit: { title: 'Saída de estoque', quantity: 'Quantidade retirada *', detail: 'Detalhes (opcional)', done: 'Saída registrada.' },
  adjustment: { title: 'Ajuste de estoque', quantity: 'Quantidade física real *', detail: 'Justificativa *', done: 'Ajuste registrado.' }
};

const picker = productPicker($('m-search'), $('m-product'), { first: 'Escolha o produto' });
let moveType = 'entry';
let requestId = '';
let saving = false;

function preview() {
  const p = picker.selected();
  $('m-balance').textContent = p ? `Saldo atual: ${amount.format(p.stock_qty)} ${p.unit}` : '';
  // Apenas uma previa: o calculo que vale e o do banco.
  const typed = $('m-quantity').value.trim();
  const real = Number(typed.replace(',', '.'));
  const show = moveType === 'adjustment' && p && typed && Number.isFinite(real);
  const diff = show ? Math.round((real - Number(p.stock_qty)) * 1000) / 1000 : 0;
  $('m-difference').textContent = show ? `Diferença: ${diff > 0 ? '+' : ''}${amount.format(diff)} ${p.unit}` : '';
}

async function openMove(type) {
  showMessage('');
  showMessage('', false, $('m-message'));
  moveType = type;
  requestId = crypto.randomUUID();
  $('m-form').reset();
  $('m-product').replaceChildren();
  $('m-title').textContent = MOVES[type].title;
  $('m-quantity-label').textContent = MOVES[type].quantity;
  $('m-detail-label').textContent = MOVES[type].detail;
  $('m-reason-field').hidden = type !== 'exit';
  busyButton($('m-save'), true, 'Carregando...');
  try {
    await picker.load();
  } catch (err) {
    busyButton($('m-save'), false);
    return showMessage(err.message);
  }
  busyButton($('m-save'), false);
  preview();
  if (!$('m-dialog').open) $('m-dialog').showModal();
}

for (const button of document.querySelectorAll('[data-move]')) {
  button.addEventListener('click', () => openMove(button.dataset.move));
}
$('m-product').addEventListener('change', preview);
$('m-product').addEventListener('refresh', preview);
$('m-quantity').addEventListener('input', preview);
$('m-cancel').addEventListener('click', () => $('m-dialog').close());

// Leitura de codigo dentro do formulario: busca e seleciona o produto.
let lastMoveRead = { code: '', at: 0 };
async function selectByCode(raw) {
  const code = String(raw || '').trim();
  if (!code) return;
  const now = Date.now();
  if (lastMoveRead.code === code && now - lastMoveRead.at < 1500) return;
  lastMoveRead = { code, at: now };
  $('m-search').value = code;
  try {
    await picker.load();
    const match = picker.byBarcode(code);
    if (match) {
      $('m-product').value = match.id;
      preview();
      if (window.Bipe) Bipe.play('ok');
      showMessage('', false, $('m-message'));
    } else {
      if (window.Bipe) Bipe.play('erro');
      showMessage(`Nenhum produto com o código "${code}".`, false, $('m-message'));
    }
  } catch (err) {
    if (window.Bipe) Bipe.play('erro');
    showMessage(err.message, false, $('m-message'));
  }
}

Leitor.configure({
  onCode: (code) => ($('m-dialog').open ? selectByCode(code) : scanEstoque(code))
});
$('reader').addEventListener('click', () => Leitor.openCamera());
$('m-reader').addEventListener('click', () => Leitor.openCamera());

$('m-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (saving) return;
  const product = picker.selected();
  if (!product) return showMessage('Selecione o produto.', false, $('m-message'));
  saving = true;
  busyButton($('m-save'), true, 'Registrando...');
  showMessage('', false, $('m-message'));
  const type = moveType;
  try {
    await api('/api/stock', {
      supermarketId: store.id, productId: product.id, type, requestId,
      quantity: $('m-quantity').value, reason: $('m-reason').value, detail: $('m-detail').value,
      expected: product.stock_qty
    });
    $('m-dialog').close();
    await load().catch(() => {});
    if (window.Bipe) Bipe.play('add');
    showMessage(MOVES[type].done, true);
  } catch (err) {
    if (window.Bipe) Bipe.play('erro');
    showMessage(err.message, false, $('m-dialog').open ? $('m-message') : $('message'));
    await picker.load().catch(() => {}); // mostra o saldo atualizado
  }
  saving = false;
  busyButton($('m-save'), false);
});
