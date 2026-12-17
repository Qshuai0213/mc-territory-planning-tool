import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const api = require('./api.cjs');
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const BASE = String(process.env.STOCK_BASE_PATH || '/stock').replace(/\/+$/, '') || '/stock';
const PORT = Number(process.env.PORT || 3220);
const HOST = String(process.env.HOST || '127.0.0.1');
const MIME = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'application/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp', '.gif':'image/gif', '.svg':'image/svg+xml', '.ico':'image/x-icon', '.txt':'text/plain; charset=utf-8' };
function sendJson(res, status, obj) { const b = Buffer.from(JSON.stringify(obj)); res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8', 'Content-Length':b.length }); res.end(b); }
const server = http.createServer(async function(req, res) {
  try {
    const u = new URL(req.url || '/', 'http://localhost'); let p; try { p = decodeURIComponent(u.pathname); } catch (e) { res.writeHead(400); res.end('Bad Request'); return; }
    if (p === BASE) { res.writeHead(302, { Location: BASE + '/' }); res.end(); return; }
    if (!p.startsWith(BASE + '/')) { res.writeHead(404, { 'Content-Type':'text/plain; charset=utf-8' }); res.end('Not Found'); return; }
    let rel = p.slice(BASE.length);
    if (rel === '/shares' || rel === '/shares/') { res.writeHead(302, { Location: BASE + '/' }); res.end(); return; }
    if (rel.startsWith('/shares/')) { res.writeHead(302, { Location: BASE + rel.slice('/shares'.length) }); res.end(); return; }
    if (rel === '/api' || rel.startsWith('/api/')) {
      const chunks = []; let total = 0; for await (const c of req) { total += c.length; if (total > 6 * 1024 * 1024) { res.writeHead(413, {'Content-Type':'application/json; charset=utf-8'}); res.end(JSON.stringify({ok:false,error:'请求体过大'})); return; } chunks.push(c); }
      const event = { httpMethod: req.method, path: rel, headers: req.headers, body: Buffer.concat(chunks).toString('utf8'), isBase64Encoded: false, queryStringParameters: Object.fromEntries(u.searchParams) };
      const r = await api.main(event);
      const headers = Object.assign({}, r.headers || {}); let body = r.body == null ? '' : r.body; if (r.isBase64Encoded) body = Buffer.from(String(body), 'base64'); else if (typeof body === 'string') body = Buffer.from(body, 'utf8'); else body = Buffer.from(body); if (!('Content-Length' in headers)) headers['Content-Length'] = body.length; res.writeHead(r.statusCode || 200, headers); res.end(req.method === 'HEAD' ? undefined : body); return;
    }
    if (rel.endsWith('/')) rel += 'index.html';
    const fp = path.normalize(path.join(PUBLIC, rel));
    if (fp !== PUBLIC && !fp.startsWith(PUBLIC + path.sep)) { res.writeHead(403); res.end('Forbidden'); return; }
    let st; try { st = fs.statSync(fp); } catch (e) { st = null; }
    if (!st || !st.isFile()) { const nf = path.join(PUBLIC, '404.html'); if (fs.existsSync(nf)) { const b = fs.readFileSync(nf); res.writeHead(404, {'Content-Type':'text/html; charset=utf-8','Content-Length':b.length}); res.end(req.method === 'HEAD' ? undefined : b); } else { res.writeHead(404, {'Content-Type':'text/plain; charset=utf-8'}); res.end('Not Found'); } return; }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end('Method Not Allowed'); return; }
    const ext = path.extname(fp).toLowerCase(); const b = fs.readFileSync(fp); res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': b.length, 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600', 'X-Content-Type-Options':'nosniff' }); res.end(req.method === 'HEAD' ? undefined : b);
  } catch (e) { console.error('stock server error', e && e.message); if (!res.headersSent) res.writeHead(500, {'Content-Type':'text/plain; charset=utf-8'}); res.end('Internal Server Error'); }
});
server.listen(PORT, HOST, function(){ console.log('paris market listening on ' + HOST + ':' + PORT + ' base ' + BASE); });