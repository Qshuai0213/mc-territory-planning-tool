'use strict';
const fs = require('fs');
const path = require('path');
const DB_FILE = process.env.STOCK_DB_FILE || path.join(__dirname, 'data', 'db.json');
let cache = null;
function load() { if (cache) return cache; if (!fs.existsSync(DB_FILE)) cache = {}; else cache = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); return cache; }
function save() { const dir = path.dirname(DB_FILE); fs.mkdirSync(dir, { recursive: true }); const tmp = DB_FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(cache)); fs.renameSync(tmp, DB_FILE); }
function rows(name) { const db = load(); if (!Array.isArray(db[name])) db[name] = []; return db[name]; }
function parseQuery(query) { return new URLSearchParams(query || ''); }
function pick(row, fields) { if (!fields || fields === '*') return Object.assign({}, row); const out = {}; for (const f of fields.split(',')) { const k = f.trim(); if (k) out[k] = row[k]; } return out; }
function matches(row, key, raw) {
  if (raw === 'is.null') return row[key] === null || row[key] === undefined;
  if (raw === 'not.is.null') return row[key] !== null && row[key] !== undefined;
  if (raw.startsWith('eq.')) return String(row[key]) === raw.slice(3);
  if (raw.startsWith('neq.')) return String(row[key]) !== raw.slice(3);
  if (raw.startsWith('in.(')) { const vals = raw.slice(4, -1).split(',').map(function (x) { return x.replace(/^"|"$/g, ''); }); return vals.indexOf(String(row[key])) >= 0; }
  return true;
}
function applyFilters(list, params) {
  for (const [k, v] of params) { if (k === 'select' || k === 'order' || k === 'limit' || k === 'offset') continue; list = list.filter(function (r) { return matches(r, k, v); }); }
  return list;
}
function select(table, query) {
  const p = parseQuery(query); let list = applyFilters(rows(table).slice(), p);
  const order = p.get('order');
  if (order) { const [col, dir] = order.split('.'); list.sort(function (a, b) { const av = a[col], bv = b[col]; if (av == null && bv == null) return 0; if (av == null) return 1; if (bv == null) return -1; if (typeof av === 'number' && typeof bv === 'number') return dir === 'desc' ? bv - av : av - bv; return dir === 'desc' ? String(bv).localeCompare(String(av)) : String(av).localeCompare(String(bv)); }); }
  const offset = Number(p.get('offset') || 0); if (offset > 0) list = list.slice(offset);
  const limit = p.get('limit'); if (limit != null) list = list.slice(0, Number(limit));
  const fields = p.get('select');
  return list.map(function (r) { return pick(r, fields); });
}
function insert(table, row, prefer) {
  const list = rows(table); const up = String(prefer || '').indexOf('merge-duplicates') >= 0;
  if (up) { const key = row.id !== undefined ? 'id' : (row.code !== undefined ? 'code' : null); const i = key ? list.findIndex(function (r) { return String(r[key]) === String(row[key]); }) : -1; if (i >= 0) { Object.assign(list[i], row); save(); return list[i]; } }
  list.push(Object.assign({}, row)); save(); return row;
}
function patch(table, query, values) { const p = parseQuery(query); const list = applyFilters(rows(table), p); for (const r of list) Object.assign(r, values); save(); return list.length; }
function remove(table, query) { const p = parseQuery(query); const list = rows(table); const keep = []; let n = 0; for (const r of list) { const hit = applyFilters([r], p).length > 0; if (hit) n++; else keep.push(r); } const db = load(); db[table] = keep; save(); return n; }
module.exports = { select: select, insert: insert, patch: patch, delete: remove, file: DB_FILE };