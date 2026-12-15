'use strict';

// Visualizacao do comprovante interno de uma venda registrada.

let store = null;
let receipt = null;
let format = 'thermal';
let pdfUrl = null;

const saleNumber = new URLSearchParams(location.search).get('venda') || '';

function paint() {
  if (!receipt) return;
  const data = Receipt.normalize(receipt);
  $('receipt-paper-host').innerHTML = Receipt.html(data, format);
  $('receipt-heading').textContent = `Comprovante da venda nº ${data.sale.number}`;
  $('fmt-thermal').setAttribute('aria-pressed', String(format === 'thermal'));
  $('fmt-a4').setAttribute('aria-pressed', String(format === 'a4'));
  document.title = `Comprovante nº ${data.sale.number} - Supermercado Simulator`;
}

function setPaperLoading(open) {
  $('receipt-loading').hidden = !open;
  $('receipt-paper-host').hidden = open;
  for (const id of ['print', 'preview-pdf', 'download-pdf']) $(id).disabled = open || !receipt;
}

function setToolsBusy(on) {
  for (const id of ['print', 'preview-pdf', 'download-pdf']) {
    $(id).disabled = Boolean(on) || !receipt;
  }
  $('preview-pdf').setAttribute('aria-busy', String(on));
}

async function load() {
  if (!/^\d{1,15}$/.test(saleNumber)) {
    $('to-history').hidden = false;
    throw new Error('Número da venda não informado ou inválido.');
  }
  setPaperLoading(true);
  showMessage('');
  try {
    const params = new URLSearchParams({ supermarketId: store.id, sale: saleNumber });
    const data = await api(`/api/receipts?${params}`);
    receipt = data.receipt;
  } catch (err) {
    $('to-history').hidden = false;
    receipt = null;
    throw err;
  } finally {
    setPaperLoading(false);
  }
  paint();
}

function closePdf() {
  const dialog = $('pdf-dialog');
  if (dialog.open) dialog.close();
  if (pdfUrl) {
    URL.revokeObjectURL(pdfUrl);
    pdfUrl = null;
  }
  $('pdf-frame').removeAttribute('src');
}

async function previewPdf() {
  if (!receipt) return;
  setToolsBusy(true);
  try {
    // Deixa o navegador pintar o estado de carregamento antes de montar o PDF.
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    pdfUrl = URL.createObjectURL(Receipt.pdfBlob(receipt, format));
    $('pdf-frame').src = pdfUrl;
    $('pdf-dialog').showModal();
  } catch (err) {
    showMessage('Não foi possível gerar o PDF. Tente de novo.');
  } finally {
    setToolsBusy(false);
  }
}

$('fmt-thermal').addEventListener('click', () => { format = 'thermal'; paint(); });
$('fmt-a4').addEventListener('click', () => { format = 'a4'; paint(); });

$('print').addEventListener('click', () => {
  if (!receipt) return;
  Receipt.print(receipt, format);
});
$('preview-pdf').addEventListener('click', previewPdf);
$('download-pdf').addEventListener('click', () => {
  if (!receipt) return;
  setToolsBusy(true);
  Receipt.downloadPdf(receipt, format);
  setToolsBusy(false);
});
$('pdf-download').addEventListener('click', () => {
  if (receipt) Receipt.downloadPdf(receipt, format);
});
$('pdf-dialog').addEventListener('close', closePdf);

const start = () => openStorePage(async (sm) => {
  store = sm;
  await load();
});
$('retry').addEventListener('click', start);
start().catch(() => { $('to-history').hidden = !$('message').hidden; });
