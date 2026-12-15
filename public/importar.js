'use strict';

const KINDS = { new: 'Novos', update: 'Atualizações', error: 'Erros', unchanged: 'Sem alteração' };

let store = null;
let upload = null; // { filename, file }
let preview = null;
let busy = false;

// CSV para o Excel em portugues; neutraliza celulas que virariam formula.
function csvUrl(rows) {
  const cell = (v) => `"${String(v ?? '').replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
  return `data:text/csv;charset=utf-8,${encodeURIComponent('\uFEFF' + rows.map((r) => r.map(cell).join(';')).join('\r\n'))}`;
}

function clearPreview() {
  upload = null;
  preview = null;
  $('preview').hidden = true;
  $('file').value = '';
}

const show = (v) => (v === null || v === '' ? 'vazio' : v);

function renderRows(kind) {
  for (const b of $('tabs').children) b.className = b.dataset.kind === kind ? 'small' : 'ghost small';
  $('rows').replaceChildren(...preview.rows.filter((r) => r.kind === kind).map((r) => {
    const tr = document.createElement('tr');
    const details = [...r.errors, ...r.changes.map((c) => `${c.label}: ${show(c.from)} → ${show(c.to)}`), ...r.warnings];
    for (const text of [r.line, r.barcode, r.name, details.join(' | ') || '-']) {
      const td = document.createElement('td');
      td.textContent = text;
      tr.append(td);
    }
    return tr;
  }));
}

async function send(action, extra) {
  return api('/api/products', { action, supermarketId: store.id, ...upload, ...extra });
}

async function makePreview() {
  preview = await send('preview');
  $('tabs').replaceChildren(...Object.entries(KINDS).map(([kind, label]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.kind = kind;
    const kept = kind === 'unchanged' ? preview.rows.filter((r) => r.kind === kind && r.warnings.length).length : 0;
    button.textContent = `${label} (${preview.summary[kind]})${kept ? ` - ${kept} com aviso` : ''}`;
    button.addEventListener('click', () => renderRows(kind));
    return button;
  }));
  $('ignored').textContent = preview.ignored.length ? `Colunas ignoradas: ${preview.ignored.join(', ')}` : '';
  renderRows(['error', 'update', 'new'].find((k) => preview.summary[k]) || 'unchanged');
  $('confirm').disabled = !(preview.summary.new + preview.summary.update);
  $('preview').hidden = false;
}

async function run(task, button, label) {
  if (busy) return;
  busy = true;
  for (const id of ['file', 'confirm', 'discard']) $(id).disabled = true;
  if (button) busyButton(button, true, label);
  try {
    await task();
  } catch (err) {
    if (window.Bipe) Bipe.play('erro');
    showMessage(err.message);
  }
  busy = false;
  $('file').disabled = false;
  $('discard').disabled = false;
  if (button) busyButton(button, false);
  $('confirm').disabled = !preview || !(preview.summary.new + preview.summary.update);
}

$('file').addEventListener('change', () => run(async () => {
  const file = $('file').files[0];
  if (!file) return;
  showMessage('');
  $('report').hidden = true;
  $('preview').hidden = true;
  preview = null;
  if (file.size > 3 * 1024 * 1024) throw new Error('O arquivo passa de 3 MB.');
  $('file-loading').hidden = false;
  try {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('Não foi possível ler o arquivo.'));
      reader.readAsDataURL(file);
    });
    upload = { filename: file.name, file: dataUrl.split(',')[1] };
    await makePreview();
  } finally {
    $('file-loading').hidden = true;
  }
}));

$('confirm').addEventListener('click', () => run(async () => {
  const { summary, token, rows } = preview;
  if (!window.confirm(`Importar em "${store.name}": ${summary.new} novo(s), ${summary.update} atualização(ões). ${summary.error} linha(s) com erro ficarão de fora. Continuar?`)) return;
  showMessage('');
  let result;
  try {
    result = await send('import', { token });
  } catch (err) {
    await makePreview().catch(() => clearPreview());
    throw err;
  }
  $('report-text').textContent = `Importados: ${result.imported}. Atualizados: ${result.updated}. Rejeitados: ${result.rejected}. Sem alteração: ${result.unchanged}.`;
  $('errors').hidden = !result.rejected;
  $('errors').href = csvUrl([['Linha', 'Código de barras', 'Nome', 'Motivo'],
    ...rows.filter((r) => r.kind === 'error').map((r) => [r.line, r.barcode, r.name, r.errors.join(' | ')])]);
  clearPreview();
  $('report').hidden = false;
  if (window.Bipe) Bipe.play('add');
  showMessage('Importação concluída.', true);
}), $('confirm'), 'Importando...');

$('discard').addEventListener('click', clearPreview);
$('template').href = csvUrl([['Código de barras', 'Nome do produto', 'Preço de venda', 'Código interno', 'Categoria', 'Marca', 'Preço de custo', 'Quantidade inicial', 'Estoque mínimo', 'Unidade', 'Validade']]);

const start = () => openStorePage(async (sm) => { store = sm; });
$('retry').addEventListener('click', start);
start();
