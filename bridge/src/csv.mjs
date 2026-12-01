// Small CSV reader / writer (RFC 4180: quoted fields, "" escapes, line breaks inside quotes)
import { createReadStream } from 'node:fs';

// Async generator of rows (arrays of strings). Streams, so large SIGTAS extracts are fine.
export async function* readCsv(file, delimiter = ',') {
  let field = '', row = [], inQuotes = false, pendingQuote = false;
  const stream = createReadStream(file, { encoding: 'utf8' });
  let first = true;
  for await (let chunk of stream) {
    if (first) { chunk = chunk.replace(/^﻿/, ''); first = false; }   // strip BOM
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i];
      if (pendingQuote) {                       // previous char was a quote inside a quoted field
        pendingQuote = false;
        if (c === '"') { field += '"'; continue; }
        inQuotes = false;
      }
      if (inQuotes) { if (c === '"') pendingQuote = true; else field += c; continue; }
      if (c === '"' && field === '') { inQuotes = true; continue; }
      if (c === delimiter) { row.push(field); field = ''; continue; }
      if (c === '\r') continue;
      if (c === '\n') { row.push(field); field = ''; if (row.length > 1 || row[0] !== '') yield row; row = []; continue; }
      field += c;
    }
  }
  if (pendingQuote) inQuotes = false;
  if (field !== '' || row.length) { row.push(field); if (row.length > 1 || row[0] !== '') yield row; }
}

export function toCsv(rows, delimiter = ',') {
  const q = v => {
    const s = v === null || v === undefined ? '' : String(v);
    return /["\r\n]/.test(s) || s.includes(delimiter) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return rows.map(r => r.map(q).join(delimiter)).join('\r\n') + '\r\n';
}

// Accepts YYYY-MM-DD, YYYYMMDD, DD/MM/YYYY, DD-MM-YYYY, DD-MON-YYYY, DD-MON-YY, and ISO timestamps
const MON = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
export function normDate(v) {
  const s = String(v ?? '').trim().toUpperCase();
  if (!s) return '';
  let m;
  const out = (y, mo, d) => `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) return out(m[1], m[2], m[3]);
  if ((m = s.match(/^(\d{4})(\d{2})(\d{2})$/))) return out(m[1], m[2], m[3]);
  if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/))) return out(m[3], m[2], m[1]);
  if ((m = s.match(/^(\d{1,2})-([A-Z]{3})-(\d{2,4})/)) && MON[m[2]]) {
    let y = +m[3]; if (y < 100) y += y > 50 ? 1900 : 2000;
    return out(y, MON[m[2]], m[1]);
  }
  return '';
}
