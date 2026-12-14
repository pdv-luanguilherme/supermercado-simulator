'use strict';

// Leitura de .xlsx (primeira aba) e .csv, sem dependencias externas.

const zlib = require('zlib');

const MAX_ROWS = 5000;
const MAX_XML = 25 * 1024 * 1024;

class SheetError extends Error {}

function unzip(buf) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new SheetError('O arquivo não é um .xlsx válido.');

  const entries = new Map();
  let pos = buf.readUInt32LE(end + 16);
  for (let i = buf.readUInt16LE(end + 10); i > 0; i -= 1) {
    const method = buf.readUInt16LE(pos + 10);
    const size = buf.readUInt32LE(pos + 20);
    const nameLength = buf.readUInt16LE(pos + 28);
    const local = buf.readUInt32LE(pos + 42);
    const name = buf.toString('utf8', pos + 46, pos + 46 + nameLength);
    entries.set(name, { method, size, local });
    pos += 46 + nameLength + buf.readUInt16LE(pos + 30) + buf.readUInt16LE(pos + 32);
  }

  let total = 0;
  return (name) => {
    const entry = entries.get(name);
    if (!entry) return '';
    const start = entry.local + 30 + buf.readUInt16LE(entry.local + 26) + buf.readUInt16LE(entry.local + 28);
    const data = buf.subarray(start, start + entry.size);
    const out = entry.method === 0 ? data : zlib.inflateRawSync(data, { maxOutputLength: MAX_XML });
    total += out.length;
    if (total > MAX_XML) throw new SheetError('Planilha grande demais.');
    return out.toString('utf8');
  };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (text) => text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e) => {
  if (e[0] !== '#') return ENTITIES[e] || all;
  return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
});

// Conteudo de cada <tag>, com ou sem prefixo de namespace.
function elements(xml, tag) {
  const re = new RegExp(`<(?:\\w+:)?${tag}(?=[\\s/>])([^>]*?)(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${tag}>)`, 'g');
  return [...xml.matchAll(re)].map((m) => ({ attrs: m[1], body: m[2] || '' }));
}
const attr = (attrs, name) => (new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs) || [])[1];
const textOf = (xml) => elements(xml.replace(/<(?:\w+:)?rPh[\s\S]*?<\/(?:\w+:)?rPh>/g, ''), 't')
  .map((t) => decode(t.body)).join('');

function readXlsx(buf) {
  const file = unzip(buf);
  const workbook = file('xl/workbook.xml');
  const sheet = elements(workbook, 'sheet')[0];
  if (!sheet) throw new SheetError('Nenhuma aba encontrada na planilha.');

  const relId = attr(sheet.attrs, 'r:id');
  const rel = elements(file('xl/_rels/workbook.xml.rels'), 'Relationship').find((r) => attr(r.attrs, 'Id') === relId);
  const target = rel ? attr(rel.attrs, 'Target') : 'worksheets/sheet1.xml';
  const xml = file(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  const shared = elements(file('xl/sharedStrings.xml'), 'si').map((si) => textOf(si.body));

  const rows = [];
  let line = 0;
  for (const row of elements(xml, 'row')) {
    line = Number(attr(row.attrs, 'r')) || line + 1;
    const cells = [];
    let column = 0;
    for (const cell of elements(row.body, 'c')) {
      const ref = /^[A-Z]+/.exec(attr(cell.attrs, 'r') || '');
      if (ref) column = [...ref[0]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      const type = attr(cell.attrs, 't');
      const raw = (elements(cell.body, 'v')[0] || {}).body;
      let value = '';
      if (type === 'inlineStr') value = textOf(cell.body);
      else if (raw !== undefined && type === 's') value = shared[Number(raw)] || '';
      else if (raw !== undefined && (type === 'str' || type === 'e' || type === 'b')) value = decode(raw);
      else if (raw !== undefined) value = Number(raw);
      if (column < 100) cells[column] = value;
      column += 1;
    }
    rows.push({ line, cells });
  }
  return { rows, date1904: /date1904="(1|true)"/.test(workbook) };
}

function readCsv(buf) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch (err) {
    text = new TextDecoder('windows-1252').decode(buf); // CSV salvo pelo Excel
  }
  text = text.replace(/^\uFEFF/, '');
  const header = text.split(/\r?\n/, 1)[0];
  const sep = [';', '\t', ','].find((s) => header.includes(s)) || ';';

  const rows = [];
  let cells = [];
  let value = '';
  let quoted = false;
  let line = 1;
  let start = 1;
  for (let i = 0; i <= text.length; i += 1) {
    const ch = text[i];
    if (quoted && ch !== undefined) {
      if (ch === '"' && text[i + 1] === '"') { value += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else { value += ch; if (ch === '\n') line += 1; }
    } else if (ch === '"' && value === '') quoted = true;
    else if (ch === sep) { cells.push(value); value = ''; }
    else if (ch === '\n' || ch === undefined) {
      cells.push(value.replace(/\r$/, ''));
      rows.push({ line: start, cells });
      cells = []; value = ''; line += 1; start = line;
    } else value += ch;
  }
  if (quoted) throw new SheetError('CSV inválido: há aspas sem fechamento.');
  return { rows, date1904: false };
}

function readSheet(filename, buf) {
  const ext = String(filename).toLowerCase().split('.').pop();
  if (ext !== 'xlsx' && ext !== 'csv') throw new SheetError('Envie um arquivo .xlsx ou .csv.');
  let out;
  try {
    out = ext === 'xlsx' ? readXlsx(buf) : readCsv(buf);
  } catch (err) {
    if (err instanceof SheetError) throw err;
    throw new SheetError('Não foi possível ler o arquivo. Ele pode estar corrompido.');
  }
  out.rows = out.rows.filter((r) => r.cells.some((c) => c !== undefined && String(c).trim() !== ''));
  if (out.rows.length < 2) throw new SheetError('O arquivo não tem linhas de produtos.');
  if (out.rows.length - 1 > MAX_ROWS) throw new SheetError(`Limite de ${MAX_ROWS} produtos por arquivo. Divida a planilha.`);
  return out;
}

module.exports = { readSheet, SheetError };
