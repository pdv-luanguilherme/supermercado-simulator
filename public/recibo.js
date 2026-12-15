'use strict';

// Comprovante interno de venda: montagem do HTML (tela e impressao), PDF
// gerado no proprio navegador e envio para a impressora. Sem bibliotecas
// externas. O documento e um comprovante interno, nao fiscal.

const Receipt = (() => {
  const METHOD_LABEL = {
    cash: 'Dinheiro', pix: 'PIX (simulado)',
    debit: 'Cartão de débito', credit: 'Cartão de crédito'
  };
  const moneyFormat = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const qtyFormat = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });

  const money = (value) => moneyFormat.format(Number(value) || 0);
  const qty = (value) => qtyFormat.format(Number(value) || 0);
  const methodLabel = (method) => METHOD_LABEL[method] || method || 'Pagamento';
  const dateTime = (iso) => {
    if (!iso) return '-';
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? '-' : date.toLocaleString('pt-BR');
  };

  function normalize(data) {
    const source = data && data.receipt ? data.receipt : (data || {});
    const sm = source.supermarket || {};
    const sale = source.sale || {};
    return {
      supermarket: { name: String(sm.name || 'Supermercado'), slug: String(sm.slug || '') },
      sale: {
        id: String(sale.id || ''), number: Number(sale.number) || 0,
        createdAt: sale.createdAt || null, operator: sale.operator || '-',
        total: Number(sale.total) || 0, received: Number(sale.received) || 0,
        change: Number(sale.change) || 0, discount: Number(sale.discount) || 0
      },
      items: (Array.isArray(source.items) ? source.items : []).map((i) => ({
        name: String(i.name || ''), barcode: String(i.barcode || ''),
        unit: String(i.unit || 'UN'), quantity: Number(i.quantity) || 0,
        price: Number(i.price) || 0, subtotal: Number(i.subtotal) || 0
      })),
      payments: (Array.isArray(source.payments) ? source.payments : []).map((p) => ({
        method: String(p.method || ''), amount: Number(p.amount) || 0,
        received: Number(p.received) || 0, change: Number(p.change) || 0
      })),
      footer: String(source.footer || '').trim()
    };
  }

  function escapeHtml(text) {
    return String(text === undefined || text === null ? '' : text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  const initials = (name) => String(name || '').split(/\s+/).filter(Boolean).slice(0, 2)
    .map((word) => word[0]).join('').toUpperCase() || 'SS';

  // ---------- HTML do comprovante (tela e impressao) ----------

  function thermalHtml(r) {
    const items = r.items.map((i) => `
      <li class="rc-item">
        <div class="rc-item-name">${escapeHtml(i.name)}</div>
        <div class="rc-item-line">
          <span>${escapeHtml(qty(i.quantity))} ${escapeHtml(i.unit)} x ${escapeHtml(money(i.price))}</span>
          <strong>${escapeHtml(money(i.subtotal))}</strong>
        </div>
      </li>`).join('');
    const payments = r.payments.map((p) => `
      <div class="rc-row"><span>${escapeHtml(methodLabel(p.method))}</span><strong>${escapeHtml(money(p.received))}</strong></div>
      ${p.change > 0 ? `<div class="rc-row rc-sub"><span>Troco</span><span>${escapeHtml(money(p.change))}</span></div>` : ''}`).join('');
    return `
      <article class="receipt-paper thermal" data-format="thermal">
        <header class="rc-head">
          <h1 class="rc-store">${escapeHtml(r.supermarket.name)}</h1>
          <p class="rc-doc">COMPROVANTE DE VENDA</p>
          ${r.supermarket.slug ? `<p class="rc-muted">@${escapeHtml(r.supermarket.slug)}</p>` : ''}
        </header>
        <div class="rc-rule"></div>
        <div class="rc-row"><span>Venda</span><strong>nº ${escapeHtml(r.sale.number)}</strong></div>
        <div class="rc-row"><span>Data e hora</span><strong>${escapeHtml(dateTime(r.sale.createdAt))}</strong></div>
        <div class="rc-row"><span>Operador</span><strong>${escapeHtml(r.sale.operator)}</strong></div>
        <div class="rc-row"><span>Partida</span><strong>${escapeHtml(r.supermarket.slug ? '@' + r.supermarket.slug : r.supermarket.name)}</strong></div>
        <div class="rc-rule"></div>
        <ul class="rc-items">${items || '<li class="rc-item"><div>Sem itens.</div></li>'}</ul>
        <div class="rc-rule"></div>
        <div class="rc-row"><span>Itens</span><span>${r.items.length}</span></div>
        ${r.sale.discount > 0 ? `<div class="rc-row"><span>Descontos</span><span>- ${escapeHtml(money(r.sale.discount))}</span></div>` : ''}
        <div class="rc-row rc-total"><span>TOTAL</span><strong>${escapeHtml(money(r.sale.total))}</strong></div>
        <div class="rc-row"><span>Recebido</span><strong>${escapeHtml(money(r.sale.received))}</strong></div>
        ${r.sale.change > 0 ? `<div class="rc-row"><span>Troco</span><strong>${escapeHtml(money(r.sale.change))}</strong></div>` : ''}
        <div class="rc-rule"></div>
        <p class="rc-label">FORMA DE PAGAMENTO</p>
        ${payments || '<div class="rc-row"><span>Pagamento</span><span>-</span></div>'}
        ${r.footer ? `<div class="rc-rule"></div><p class="rc-thanks">${escapeHtml(r.footer)}</p>` : ''}
        <div class="rc-rule"></div>
        <p class="rc-note">Documento interno de venda.<br>Não é NF-e, NFC-e ou documento fiscal.</p>
      </article>`;
  }

  function a4Html(r) {
    const items = r.items.map((i) => `
      <tr>
        <td>
          <strong>${escapeHtml(i.name)}</strong>
          ${i.barcode ? `<span class="rc-code">Cód. ${escapeHtml(i.barcode)}</span>` : ''}
        </td>
        <td class="num">${escapeHtml(qty(i.quantity))}</td>
        <td>${escapeHtml(i.unit)}</td>
        <td class="num">${escapeHtml(money(i.price))}</td>
        <td class="num">${escapeHtml(money(i.subtotal))}</td>
      </tr>`).join('');
    const payments = r.payments.map((p) => `
      <tr>
        <td>${escapeHtml(methodLabel(p.method))}</td>
        <td class="num">${escapeHtml(money(p.amount))}</td>
        <td class="num">${escapeHtml(money(p.received))}</td>
        <td class="num">${p.change > 0 ? escapeHtml(money(p.change)) : '-'}</td>
      </tr>`).join('');
    return `
      <article class="receipt-paper a4" data-format="a4">
        <header class="rc-a4-head">
          <div class="rc-a4-brand">
            <span class="rc-a4-logo" aria-hidden="true">${escapeHtml(initials(r.supermarket.name))}</span>
            <div>
              <h1 class="rc-store">${escapeHtml(r.supermarket.name)}</h1>
              <p class="rc-muted">${r.supermarket.slug ? '@' + escapeHtml(r.supermarket.slug) + ' · ' : ''}Comprovante interno de venda</p>
            </div>
          </div>
          <div class="rc-a4-doc">
            <strong>COMPROVANTE DE VENDA</strong>
            <span>Venda nº ${escapeHtml(r.sale.number)}</span>
          </div>
        </header>
        <div class="rc-a4-rule"></div>
        <dl class="rc-a4-meta">
          <div><dt>Venda</dt><dd>nº ${escapeHtml(r.sale.number)}</dd></div>
          <div><dt>Data e hora</dt><dd>${escapeHtml(dateTime(r.sale.createdAt))}</dd></div>
          <div><dt>Operador</dt><dd>${escapeHtml(r.sale.operator)}</dd></div>
          <div><dt>Partida</dt><dd>${escapeHtml(r.supermarket.name)}${r.supermarket.slug ? ` (@${escapeHtml(r.supermarket.slug)})` : ''}</dd></div>
        </dl>
        <table class="rc-table">
          <thead>
            <tr><th>Produto</th><th class="num">Qtd.</th><th>Un.</th><th class="num">Preço unit.</th><th class="num">Subtotal</th></tr>
          </thead>
          <tbody>${items || '<tr><td colspan="5">Sem itens.</td></tr>'}</tbody>
        </table>
        <div class="rc-a4-bottom">
          <section class="rc-a4-pay">
            <h2>Formas de pagamento</h2>
            <table class="rc-table compact">
              <thead><tr><th>Forma</th><th class="num">Valor</th><th class="num">Recebido</th><th class="num">Troco</th></tr></thead>
              <tbody>${payments || '<tr><td colspan="4">-</td></tr>'}</tbody>
            </table>
          </section>
          <section class="rc-a4-totals">
            <div class="rc-sum-row"><span>Itens</span><span>${r.items.length}</span></div>
            ${r.sale.discount > 0 ? `<div class="rc-sum-row"><span>Descontos</span><span>- ${escapeHtml(money(r.sale.discount))}</span></div>` : ''}
            <div class="rc-sum-row rc-sum-total"><span>Valor total</span><strong>${escapeHtml(money(r.sale.total))}</strong></div>
            <div class="rc-sum-row"><span>Valor recebido</span><span>${escapeHtml(money(r.sale.received))}</span></div>
            <div class="rc-sum-row"><span>Troco</span><span>${escapeHtml(money(r.sale.change))}</span></div>
          </section>
        </div>
        ${r.footer ? `<p class="rc-a4-thanks">${escapeHtml(r.footer)}</p>` : ''}
        <footer class="rc-a4-foot">
          <p>Documento interno de controle de venda, gerado a partir dos dados registrados no sistema.</p>
          <p>Não é NF-e, NFC-e ou documento fiscal. Não possui autorização fiscal nem chave de acesso.</p>
          ${r.sale.id ? `<p class="rc-id">Identificador da venda: ${escapeHtml(r.sale.id)}</p>` : ''}
        </footer>
      </article>`;
  }

  function html(data, format) {
    const r = normalize(data);
    return format === 'a4' ? a4Html(r) : thermalHtml(r);
  }

  // ---------- PDF (gerado no navegador, sem bibliotecas) ----------

  function latin(text) {
    return String(text === undefined || text === null ? '' : text)
      .replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"')
      .replace(/\u2013|\u2014/g, '-').replace(/\u2026/g, '...')
      .replace(/\u00a0/g, ' ')
      .replace(/[^\x00-\xff]/g, '?');
  }

  function pdfString(text) {
    return latin(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  }

  const num = (value) => (Math.round(value * 100) / 100).toString();

  // Largura estimada de texto (suficiente para alinhar e quebrar linhas).
  function textWidth(text, size, font) {
    const s = latin(text);
    if (font === 'F3' || font === 'F4') return s.length * 0.6 * size;
    const bold = font === 'F2';
    let total = 0;
    for (const ch of s) {
      const code = ch.charCodeAt(0);
      if (ch === ' ') total += 0.278;
      else if ('ilI.,:;\'!|'.includes(ch)) total += 0.28;
      else if ('fjrt()-[]/'.includes(ch)) total += 0.36;
      else if ('mwMW@'.includes(ch)) total += 0.86;
      else if (code >= 65 && code <= 90) total += bold ? 0.73 : 0.68;
      else if (code >= 48 && code <= 57) total += 0.556;
      else total += bold ? 0.57 : 0.53;
    }
    return total * size;
  }

  function wrapText(text, maxWidth, size, font) {
    const words = latin(text).split(/\s+/).filter(Boolean);
    if (!words.length) return [''];
    const lines = [];
    let line = '';
    const pushWord = (word) => {
      const probe = line ? `${line} ${word}` : word;
      if (textWidth(probe, size, font) <= maxWidth) { line = probe; return; }
      if (line) { lines.push(line); line = ''; }
      if (textWidth(word, size, font) <= maxWidth) { line = word; return; }
      let chunk = '';
      for (const ch of word) {
        if (textWidth(chunk + ch, size, font) > maxWidth && chunk) {
          lines.push(chunk); chunk = ch;
        } else chunk += ch;
      }
      line = chunk;
    };
    for (const word of words) pushWord(word);
    if (line) lines.push(line);
    return lines;
  }

  function makePage(width, height) {
    return { w: width, h: height, items: [] };
  }
  function putText(page, x, top, text, options) {
    const opts = options || {};
    page.items.push({ t: 'text', x, top, text: latin(text),
      size: opts.size || 10, font: opts.font || 'F1', align: opts.align || 'left',
      gray: opts.gray === undefined ? 0.08 : opts.gray });
  }
  function putLine(page, x1, top1, x2, top2, options) {
    const opts = options || {};
    page.items.push({ t: 'line', x1, top1, x2, top2,
      width: opts.width || 0.5, gray: opts.gray === undefined ? 0.7 : opts.gray,
      dash: opts.dash || null });
  }
  function putRect(page, x, top, w, h, options) {
    const opts = options || {};
    page.items.push({ t: 'rect', x, top, w, h, gray: opts.gray === undefined ? 0.94 : opts.gray });
  }

  function renderStream(page) {
    const out = [];
    for (const it of page.items) {
      if (it.t === 'rect') {
        out.push(`q ${num(it.gray)} g ${num(it.x)} ${num(page.h - it.top - it.h)} ${num(it.w)} ${num(it.h)} re f Q`);
      } else if (it.t === 'line') {
        const dash = it.dash ? ` [${it.dash}] 0 d` : '';
        out.push(`q ${num(it.width)} w ${num(it.gray)} G${dash} ${num(it.x1)} ${num(page.h - it.top1)} m ${num(it.x2)} ${num(page.h - it.top2)} l S Q`);
      } else {
        let x = it.x;
        const width = textWidth(it.text, it.size, it.font);
        if (it.align === 'right') x -= width;
        else if (it.align === 'center') x -= width / 2;
        out.push(`q ${num(it.gray)} g BT /${it.font} ${num(it.size)} Tf 1 0 0 1 ${num(x)} ${num(page.h - it.top - it.size * 0.8)} Tm (${pdfString(it.text)}) Tj ET Q`);
      }
    }
    return out.join('\n');
  }

  function assemblePdf(pages) {
    const fonts = [
      ['F1', 'Helvetica'], ['F2', 'Helvetica-Bold'], ['F3', 'Courier'],
      ['F4', 'Courier-Bold'], ['F5', 'Helvetica-Oblique']
    ];
    const fontRefs = fonts.map(([key, base], i) => `/${key} ${3 + i} 0 R`).join(' ');
    const firstPageObj = 3 + fonts.length;
    const pageObjects = pages.map((_, i) => firstPageObj + i * 2);

    let pdf = '%PDF-1.4\n';
    const offsets = [];
    const add = (number, body) => {
      offsets[number] = pdf.length;
      pdf += `${number} 0 obj\n${body}\nendobj\n`;
    };

    add(1, '<< /Type /Catalog /Pages 2 0 R >>');
    add(2, `<< /Type /Pages /Kids [${pageObjects.map((n) => `${n} 0 R`).join(' ')}] /Count ${pages.length} >>`);
    fonts.forEach(([, base], i) => {
      add(3 + i, `<< /Type /Font /Subtype /Type1 /BaseFont /${base} /Encoding /WinAnsiEncoding >>`);
    });
    pages.forEach((page, i) => {
      const pageObj = pageObjects[i];
      const contentObj = pageObj + 1;
      const content = renderStream(page);
      add(pageObj, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(page.w)} ${num(page.h)}] /Resources << /Font << ${fontRefs} >> >> /Contents ${contentObj} 0 R >>`);
      add(contentObj, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    });

    const size = firstPageObj + pages.length * 2;
    const xref = pdf.length;
    pdf += `xref\n0 ${size}\n0000000000 65535 f \n`;
    for (let n = 1; n < size; n += 1) {
      pdf += `${String(offsets[n] || 0).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

    const bytes = new Uint8Array(pdf.length);
    for (let i = 0; i < pdf.length; i += 1) bytes[i] = pdf.charCodeAt(i) & 0xff;
    return bytes;
  }

  // --- Layout termico (80 mm) ---

  function thermalPdf(r) {
    const W = 226.77;
    const M = 12;
    const CW = W - 2 * M;
    const page = makePage(W, 0);
    let y = M;
    const base = 8.5;
    const step = 11.4;

    const center = (text, size, font, options) => {
      for (const line of wrapText(text, CW, size, font)) {
        putText(page, W / 2, y, line, { size, font, align: 'center', gray: (options || {}).gray });
        y += size + 3.4;
      }
    };
    const row = (label, value, bold) => {
      putText(page, M, y, label, { size: base, font: 'F3' });
      putText(page, W - M, y, value, { size: base, font: bold ? 'F4' : 'F3', align: 'right' });
      y += step;
    };
    const dash = () => {
      putLine(page, M, y + 2, W - M, y + 2, { dash: '2 2', gray: 0.35 });
      y += 8;
    };

    center(r.supermarket.name, 11.5, 'F4');
    center('COMPROVANTE DE VENDA', 8.4, 'F3');
    if (r.supermarket.slug) center(`@${r.supermarket.slug}`, 8, 'F3', { gray: 0.35 });
    y += 2;
    dash();
    row('Venda', `nº ${r.sale.number}`, true);
    row('Data e hora', dateTime(r.sale.createdAt));
    row('Operador', r.sale.operator);
    row('Partida', r.supermarket.slug ? `@${r.supermarket.slug}` : r.supermarket.name);
    dash();

    for (const item of r.items) {
      for (const line of wrapText(item.name, CW, base, 'F3')) {
        putText(page, M, y, line, { size: base, font: 'F3' });
        y += step;
      }
      putText(page, M, y, `${qty(item.quantity)} ${item.unit} x ${money(item.price)}`, { size: base, font: 'F3', gray: 0.25 });
      putText(page, W - M, y, money(item.subtotal), { size: base, font: 'F3', align: 'right' });
      y += step + 1;
    }
    dash();
    row('Itens', String(r.items.length));
    if (r.sale.discount > 0) row('Descontos', `- ${money(r.sale.discount)}`);
    y += 1;
    putText(page, M, y, 'TOTAL', { size: 11, font: 'F4' });
    putText(page, W - M, y, money(r.sale.total), { size: 11, font: 'F4', align: 'right' });
    y += 15;
    row('Recebido', money(r.sale.received), true);
    if (r.sale.change > 0) row('Troco', money(r.sale.change), true);
    dash();
    center('FORMA DE PAGAMENTO', 8.4, 'F4');
    y += 2;
    for (const payment of r.payments) {
      row(methodLabel(payment.method), money(payment.received));
      if (payment.change > 0) {
        putText(page, M + 6, y, 'Troco', { size: base, font: 'F3', gray: 0.35 });
        putText(page, W - M, y, money(payment.change), { size: base, font: 'F3', align: 'right', gray: 0.35 });
        y += step;
      }
    }
    if (r.footer) {
      dash();
      for (const line of wrapText(r.footer, CW, base, 'F4')) {
        putText(page, W / 2, y, line, { size: base, font: 'F4', align: 'center' });
        y += step;
      }
    }
    dash();
    center('Documento interno de venda.', 7.4, 'F3', { gray: 0.4 });
    center('Nao e NF-e, NFC-e ou documento fiscal.', 7.4, 'F3', { gray: 0.4 });
    y += M - 2;
    page.h = y + 4;
    return assemblePdf([page]);
  }

  // --- Layout A4 ---

  function a4Pdf(r) {
    const W = 595.28;
    const H = 841.89;
    const M = 48;
    const CW = W - 2 * M;
    const pages = [];
    let page = makePage(W, H);
    pages.push(page);
    let y = M;

    const newPage = () => {
      page = makePage(W, H);
      pages.push(page);
      y = M;
    };

    // Cabecalho
    putRect(page, M, y, 34, 34, { gray: 0.9 });
    putText(page, M + 17, y + 10, initials(r.supermarket.name), { size: 12, font: 'F2', align: 'center', gray: 0.15 });
    putText(page, M + 46, y + 2, r.supermarket.name, { size: 19, font: 'F2' });
    putText(page, M + 46, y + 24, `${r.supermarket.slug ? '@' + r.supermarket.slug + ' - ' : ''}Comprovante interno de venda`, { size: 9.5, font: 'F1', gray: 0.4 });
    putText(page, W - M, y + 4, 'COMPROVANTE DE VENDA', { size: 10, font: 'F2', align: 'right', gray: 0.25 });
    putText(page, W - M, y + 20, `Venda nº ${r.sale.number}`, { size: 9.5, font: 'F1', align: 'right', gray: 0.4 });
    y += 46;
    putLine(page, M, y, W - M, y, { width: 1.2, gray: 0.2 });
    y += 16;

    // Metadados em duas colunas
    const metaY = y;
    const col1 = [['Venda', `nº ${r.sale.number}`], ['Data e hora', dateTime(r.sale.createdAt)]];
    const col2 = [['Operador', r.sale.operator], ['Partida', `${r.supermarket.name}${r.supermarket.slug ? ` (@${r.supermarket.slug})` : ''}`]];
    let my = metaY;
    for (const [label, value] of col1) {
      putText(page, M, my, label.toUpperCase(), { size: 7.5, font: 'F2', gray: 0.45 });
      putText(page, M, my + 10, value, { size: 10, font: 'F1' });
      my += 28;
    }
    my = metaY;
    for (const [label, value] of col2) {
      putText(page, M + CW / 2, my, label.toUpperCase(), { size: 7.5, font: 'F2', gray: 0.45 });
      putText(page, M + CW / 2, my + 10, value, { size: 10, font: 'F1' });
      my += 28;
    }
    y += 62;

    // Tabela de itens
    const cols = { name: M + 8, qtd: M + 300, unit: M + 328, price: M + 420, sub: W - M - 8 };
    const tableHead = () => {
      putRect(page, M, y, CW, 20, { gray: 0.93 });
      putText(page, cols.name, y + 5.5, 'PRODUTO', { size: 7.6, font: 'F2', gray: 0.3 });
      putText(page, cols.qtd, y + 5.5, 'QTD.', { size: 7.6, font: 'F2', align: 'right', gray: 0.3 });
      putText(page, cols.unit, y + 5.5, 'UN.', { size: 7.6, font: 'F2', gray: 0.3 });
      putText(page, cols.price, y + 5.5, 'PREÇO UNIT.', { size: 7.6, font: 'F2', align: 'right', gray: 0.3 });
      putText(page, cols.sub, y + 5.5, 'SUBTOTAL', { size: 7.6, font: 'F2', align: 'right', gray: 0.3 });
      y += 24;
    };
    tableHead();

    for (const item of r.items) {
      const nameWidth = cols.qtd - cols.name - 70;
      const lines = wrapText(item.name, nameWidth, 9.5, 'F1');
      const rowHeight = Math.max(18, lines.length * 12 + 8);
      if (y + rowHeight > H - 150) {
        newPage();
        tableHead();
      }
      let lineY = y + 5;
      for (const line of lines) {
        putText(page, cols.name, lineY, line, { size: 9.5, font: 'F1' });
        lineY += 12;
      }
      putText(page, cols.qtd, y + 5, qty(item.quantity), { size: 9.5, font: 'F1', align: 'right' });
      putText(page, cols.unit, y + 5, item.unit, { size: 9, font: 'F1', gray: 0.35 });
      putText(page, cols.price, y + 5, money(item.price), { size: 9.5, font: 'F1', align: 'right' });
      putText(page, cols.sub, y + 5, money(item.subtotal), { size: 9.5, font: 'F1', align: 'right' });
      y += rowHeight;
      putLine(page, M, y, W - M, y, { width: 0.4, gray: 0.82 });
    }
    if (!r.items.length) {
      putText(page, cols.name, y + 5, 'Sem itens.', { size: 9.5, font: 'F1', gray: 0.4 });
      y += 22;
    }
    y += 16;

    // Bloco inferior: pagamentos e totais
    const blockHeight = 28 + Math.max(r.payments.length, 1) * 18 + 10 + (r.footer ? 42 : 0) + 70;
    if (y + blockHeight > H - 30) {
      newPage();
    }
    const payWidth = CW * 0.56;
    putText(page, M, y, 'FORMAS DE PAGAMENTO', { size: 8, font: 'F2', gray: 0.35 });
    y += 14;
    const pCols = { method: M + 4, amount: M + payWidth * 0.52, received: M + payWidth * 0.78, change: M + payWidth - 4 };
    putRect(page, M, y, payWidth, 17, { gray: 0.95 });
    putText(page, pCols.method, y + 5, 'Forma', { size: 7.4, font: 'F2', gray: 0.35 });
    putText(page, pCols.amount, y + 5, 'Valor', { size: 7.4, font: 'F2', align: 'right', gray: 0.35 });
    putText(page, pCols.received, y + 5, 'Recebido', { size: 7.4, font: 'F2', align: 'right', gray: 0.35 });
    putText(page, pCols.change, y + 5, 'Troco', { size: 7.4, font: 'F2', align: 'right', gray: 0.35 });
    y += 21;
    for (const payment of r.payments) {
      putText(page, pCols.method, y, methodLabel(payment.method), { size: 9, font: 'F1' });
      putText(page, pCols.amount, y, money(payment.amount), { size: 9, font: 'F1', align: 'right' });
      putText(page, pCols.received, y, money(payment.received), { size: 9, font: 'F1', align: 'right' });
      putText(page, pCols.change, y, payment.change > 0 ? money(payment.change) : '-', { size: 9, font: 'F1', align: 'right' });
      y += 17;
    }
    if (!r.payments.length) y += 17;

    // Totais (a direita)
    const x0 = M + CW * 0.62;
    const x1 = W - M;
    let ty = y - (21 + Math.max(r.payments.length, 1) * 17);
    putRect(page, x0 - 12, ty, x1 - x0 + 12, 26 + (r.sale.discount > 0 ? 20 : 0) + 78, { gray: 0.96 });
    ty += 10;
    const totalRow = (label, value, options) => {
      const opts = options || {};
      putText(page, x0, ty, label, { size: opts.size || 9.2, font: opts.bold ? 'F2' : 'F1', gray: opts.gray });
      putText(page, x1 - 10, ty, value, { size: opts.size || 9.2, font: opts.bold ? 'F2' : 'F1', align: 'right', gray: opts.gray });
      ty += opts.size ? opts.size + 7 : 19;
    };
    putText(page, x0, ty, 'RESUMO DA VENDA', { size: 7.6, font: 'F2', gray: 0.35 });
    putText(page, x1 - 10, ty, `${r.items.length} ${r.items.length === 1 ? 'item' : 'itens'}`, { size: 7.6, font: 'F2', align: 'right', gray: 0.35 });
    ty += 17;
    totalRow('Subtotal dos itens', money(r.sale.total + r.sale.discount));
    if (r.sale.discount > 0) totalRow('Descontos', `- ${money(r.sale.discount)}`);
    putLine(page, x0, ty - 4, x1 - 10, ty - 4, { width: 0.6, gray: 0.6 });
    ty += 4;
    totalRow('VALOR TOTAL', money(r.sale.total), { bold: true, size: 13 });
    totalRow('Valor recebido', money(r.sale.received));
    totalRow('Troco', money(r.sale.change));

    y = Math.max(y, ty) + 16;
    if (r.footer) {
      const lines = wrapText(r.footer, CW - 24, 10.5, 'F5');
      const boxHeight = lines.length * 14 + 18;
      putRect(page, M, y, CW, boxHeight, { gray: 0.96 });
      let fy = y + 10;
      for (const line of lines) {
        putText(page, W / 2, fy, line, { size: 10.5, font: 'F5', align: 'center', gray: 0.2 });
        fy += 14;
      }
      y += boxHeight + 10;
    }

    // Rodape em todas as paginas
    const total = pages.length;
    pages.forEach((p, index) => {
      const footY = H - 54;
      putLine(p, M, footY - 8, W - M, footY - 8, { width: 0.4, gray: 0.8 });
      putText(p, M, footY, 'Documento interno de controle de venda. Não é NF-e, NFC-e ou documento fiscal.', { size: 7.6, font: 'F1', gray: 0.45 });
      putText(p, W - M, footY, `Página ${index + 1} de ${total}`, { size: 7.6, font: 'F1', align: 'right', gray: 0.45 });
      if (index === total - 1 && r.sale.id) {
        putText(p, M, footY + 11, `Identificador da venda: ${r.sale.id}`, { size: 7, font: 'F1', gray: 0.5 });
      }
    });

    return assemblePdf(pages);
  }

  function pdfBytes(data, format) {
    const r = normalize(data);
    return format === 'a4' ? a4Pdf(r) : thermalPdf(r);
  }

  function pdfBlob(data, format) {
    return new Blob([pdfBytes(data, format)], { type: 'application/pdf' });
  }

  function fileName(data, format) {
    const r = normalize(data);
    const number = String(r.sale.number || 0).padStart(6, '0');
    return `comprovante-venda-${number}${format === 'a4' ? '-a4' : '-termico'}.pdf`;
  }

  function downloadPdf(data, format) {
    const blob = pdfBlob(data, format);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName(data, format);
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  // ---------- Impressao (documento proprio, sem menus nem botoes) ----------

  const PRINT_CSS = `
    *{box-sizing:border-box}
    html,body{margin:0;padding:0;background:#fff;color:#111;font-family:Arial,Helvetica,sans-serif}
    .receipt-paper{color:#111;background:#fff}
    .receipt-paper.thermal{width:80mm;max-width:80mm;margin:0 auto;padding:4mm 3mm;font-family:'Courier New',Courier,monospace;font-size:9.5pt;line-height:1.35}
    .receipt-paper.a4{width:100%;max-width:190mm;margin:0 auto;padding:0;font-size:10.5pt}
    .rc-head{text-align:center;margin-bottom:6px}
    .rc-store{margin:0 0 2px;font-size:1.15em;line-height:1.2}
    .receipt-paper.thermal .rc-store{font-size:1.22em;text-transform:uppercase;letter-spacing:.02em}
    .rc-doc{margin:0;font-size:.92em;font-weight:700;letter-spacing:.06em}
    .rc-muted{margin:0;color:#555;font-size:.85em}
    .rc-rule{border-top:1px dashed #555;margin:6px 0}
    .rc-row{display:flex;justify-content:space-between;gap:8px;margin:2px 0}
    .rc-row span:first-child{color:#333}
    .rc-total{font-size:1.15em;font-weight:700;margin-top:4px}
    .rc-sub{font-size:.9em;color:#444}
    .rc-label{font-weight:700;text-align:center;margin:2px 0 4px;letter-spacing:.04em}
    .rc-items{list-style:none;margin:0;padding:0}
    .rc-item{padding:3px 0}
    .rc-item-name{font-weight:600;overflow-wrap:anywhere}
    .rc-item-line{display:flex;justify-content:space-between;gap:8px}
    .rc-thanks{text-align:center;font-weight:700;margin:4px 0}
    .rc-note{text-align:center;color:#555;font-size:.82em;margin:4px 0 0}
    .rc-a4-head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;margin-bottom:10px}
    .rc-a4-brand{display:flex;align-items:center;gap:12px}
    .rc-a4-logo{display:inline-flex;align-items:center;justify-content:center;width:42px;height:42px;border:2px solid #111;border-radius:6px;font-weight:700;font-size:15px}
    .rc-a4-head .rc-store{font-size:21px}
    .rc-a4-doc{text-align:right}
    .rc-a4-doc strong{display:block;font-size:11px;letter-spacing:.06em}
    .rc-a4-doc span{font-size:10px;color:#444}
    .rc-a4-rule{border-top:2px solid #111;margin:0 0 12px}
    .rc-a4-meta{display:grid;grid-template-columns:1fr 1fr;gap:8px 28px;margin:0 0 16px}
    .rc-a4-meta dt{font-size:8px;letter-spacing:.06em;text-transform:uppercase;color:#555;margin:0 0 2px}
    .rc-a4-meta dd{margin:0;font-size:10.5pt;font-weight:600}
    .rc-table{width:100%;border-collapse:collapse;margin-bottom:14px}
    .rc-table th{background:#eee;text-align:left;font-size:8.5px;letter-spacing:.04em;text-transform:uppercase;padding:6px 8px;border-bottom:1px solid #999}
    .rc-table td{padding:7px 8px;border-bottom:1px solid #ddd;vertical-align:top}
    .rc-table .num{text-align:right;white-space:nowrap}
    .rc-table.compact th,.rc-table.compact td{padding:5px 6px;font-size:9pt}
    .rc-code{display:block;font-size:8pt;color:#555}
    .rc-a4-bottom{display:grid;grid-template-columns:1.1fr .9fr;gap:18px;align-items:start}
    .rc-a4-pay h2{font-size:9px;letter-spacing:.05em;text-transform:uppercase;margin:0 0 6px;color:#333}
    .rc-summary-box,.rc-a4-totals{background:#f4f4f4;border-radius:6px;padding:10px 12px}
    .rc-sum-row{display:flex;justify-content:space-between;gap:10px;padding:3px 0;font-size:10pt}
    .rc-sum-total{border-top:1px solid #999;margin-top:4px;padding-top:6px;font-size:12.5pt;font-weight:700}
    .rc-a4-thanks{margin:14px 0 0;padding:10px;border:1px dashed #999;border-radius:6px;text-align:center;font-style:italic}
    .rc-a4-foot{margin-top:22px;padding-top:8px;border-top:1px solid #bbb;color:#555;font-size:8pt;text-align:center}
    .rc-a4-foot p{margin:2px 0}
    .rc-id{font-size:7.5pt}
    @page{margin:4mm}
    @media print{html,body{width:auto;height:auto}}
  `;

  function print(data, format) {
    const style = format === 'a4'
      ? `${PRINT_CSS}\n@page{size:A4;margin:12mm}`
      : `${PRINT_CSS}\n@page{size:80mm auto;margin:2mm}\n.receipt-paper.thermal{width:auto;max-width:none;padding:0}`;
    const doc = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">
      <title>Comprovante de venda</title><style>${style}</style></head>
      <body>${html(data, format)}</body></html>`;

    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.appendChild(frame);
    const win = frame.contentWindow;
    const cleanup = () => setTimeout(() => frame.remove(), 1000);
    frame.addEventListener('load', () => {
      try {
        win.focus();
        win.print();
      } catch (err) {
        // Navegador sem suporte: o comprovante continua disponivel no PDF.
      }
      cleanup();
    }, { once: true });
    const frameDoc = win.document;
    frameDoc.open();
    frameDoc.write(doc);
    frameDoc.close();
  }

  return { normalize, html, pdfBytes, pdfBlob, fileName, downloadPdf, print,
    money, qty, dateTime, methodLabel, methodLabelMap: METHOD_LABEL };
})();
