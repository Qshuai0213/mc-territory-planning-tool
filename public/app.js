/* 东北小巴黎规划台 — 多用户规划地图前端
 * 使用：原生 ES5 风格脚本 + three.js r149（vendor/three.min.js 全局 THREE）
 */
(function () {
'use strict';

const MAP_W = 2296, MAP_H = 1400;
const FONT_SANS = '"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Segoe UI", sans-serif';
const FONT_MONO = '"Cascadia Mono", "JetBrains Mono", Consolas, "SFMono-Regular", monospace';
const FOCUS_BOUNDS = { x: 300, y: 10, w: 1790, h: 1300 };
const MIN_SCALE = 0.15, MAX_SCALE = 5, CAM_DIST = 6000, ANN_SCALE = 1.5;
const CAL = { centerX: 2232, centerZ: 1200, pxPerBlock: 4.32 };

const STATUS = {
  pending: { label: '待审批', color: '#eab04d' },
  rejected: { label: '已驳回', color: '#ff8a78' },
  in_progress: { label: '建设中…', color: '#7fd7c6' },
  acceptance_pending: { label: '待验收', color: '#f0c660' },
  completed: { label: '已建成', color: '#9edca9' },
  imported: { label: '已导入', color: '#c2c3b1' },
  zoning: { label: '区域规划', color: '#8fd3c7' }
};
const STATUS_KEYS = ['pending', 'rejected', 'in_progress', 'acceptance_pending', 'completed'];
const TARGET_CATEGORY_IDS = ['living', 'service', 'agriculture', 'commerce', 'public', 'wonder'];
const TYPE_LABEL = { building: '建筑', road: '道路', zone: '区域规划' };
const TYPE_KICKER = { building: 'BUILDING PIN', road: 'ROAD', zone: 'ZONE' };
const STATUS_DESC = {
  pending: '等待管理员审批。通过后会进入「建设中…」。',
  rejected: '这次申请被驳回了，可以根据原因修改后重新提交。',
  in_progress: '审批已通过，正在建设中… 完工后可以申请建设完毕验收。',
  acceptance_pending: '已经申请竣工，等待管理员验收。',
  completed: '管理员已确认验收通过，这个规划已建成。',
  imported: '从旧工程导入的历史设计，保留原来的名称、用途、图例颜色和排版。管理员可以直接设置状态。',
  zoning: '独立的区域规划，由管理员直接绘制和管理，不参与建设或验收流程。'
};

let server = { rev: -1, me: null, users: [], items: [], tasks: [] };
let usersById = new Map();
let activeTab = 'all';
let selectedId = null;
let mapView = 'items'; // 'items' 查看地标 | 'tasks' 查看任务
let selectedTaskId = null;
let currentTool = 'pan';
let roadDraft = null;
let measureDraft = null, measureResult = null;
let spaceDown = false;
let view = { cx: MAP_W / 2, cy: MAP_H / 2, scale: 0.55, tilt: 0, tiltTarget: 0 };
let toastTimer = 0;
let pollTimer = 0;
let pollBusy = false;
let lastSyncAt = null;
let itemDialogCtx = null;
let itemDialogImageFile = null, itemDialogImageObjectUrl = '', detailImageTargetId = '';
let taskDialogCtx = null, taskDialogImageFile = null, taskDialogImageObjectUrl = '', taskImageTargetId = '';
let noteCtx = null;
let currentHoverMap = null;
let gridVisible = true;
const QN_EXTRA_KEYS = { likes: 'likesOther', roles: 'rolesOther', civ: 'civExtra', social: 'socialExtra' };
let qReview = { loaded: false, loading: false, error: '', items: [], schema: [] };

/* 图例类别专属 SVG 图标（同一套路径也用于画布图钉） */
const LEGEND_ICONS = {
  planning: { paths: ['M6 3.2h8.2l3.6 3.6v14H6z', 'M14.2 3.2v3.6h3.6', 'M9 11.2h6', 'M9 14.8h4.2'] },
  construction: { paths: ['M4 17a8 8 0 0 1 16 0', 'M3 17h18v3H3z', 'M12 5.2v4', 'M6.6 8.6 8.4 10.4', 'M17.4 8.6l-1.8 1.8'] },
  living: { paths: ['M12 2.8 15.3 8l-1 8.8h-4.6L8.7 8z', 'M7.5 16.8h9', 'M5 20.6h14', 'M10 20.6v-3.8h4v3.8', 'M18.7 4.2v2.6', 'M17.4 5.5h2.6'] },
  service: { paths: ['M3.5 11.4 12 4l8.5 7.4', 'M5.6 10v9.6h12.8V10', 'M9.8 19.6v-5.3h4.4v5.3'] },
  agriculture: { paths: ['M12 21v-9', 'M12 12.2C8.2 12.2 6.3 10 6.3 6.6c3.2 0 5.4 1.5 5.7 5.6z', 'M12 15.2c3.8 0 5.7-2.2 5.7-5.6-3.2 0-5.4 1.5-5.7 5.6z', 'M12 10.8c-2.2-3.2-2.2-5.8 0-8 2.2 2.2 2.2 4.8 0 8z'] },
  commerce: { paths: ['M4.3 9.4 6 4.2h12l1.7 5.2z', 'M4.3 9.4h15.4', 'M5.8 9.4v10.2h12.4V9.4', 'M9.4 19.6v-5.2h5.2v5.2', 'M8.1 4.2 7.3 9.4', 'M12 4.2v5.2', 'M15.9 4.2l.8 5.2'] },
  public: { paths: ['M3.6 9.4 12 4l8.4 5.4z', 'M5.4 9.4v8', 'M9.6 9.4v8', 'M14.4 9.4v8', 'M18.6 9.4v8', 'M3.6 20.6h16.8', 'M5.3 17.4h13.4'] },
  wonder: { paths: [], circles: [[6.2, 12, 1.35], [12, 12, 1.35], [17.8, 12, 1.35]] }
};
const glyphPathCache = Object.create(null);
function legendIconSvg(id) {
  const spec = LEGEND_ICONS[id] || LEGEND_ICONS.wonder;
  return '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + spec.paths.map(function (d) { return '<path d="' + d + '"/>'; }).join('') +
    (spec.circles || []).map(function (c) { return '<circle cx="' + c[0] + '" cy="' + c[1] + '" r="' + c[2] + '" fill="currentColor" stroke="none"/>'; }).join('') + '</svg>';
}
function legendBadgeHtml(cat, extraClass) {
  const c = typeof cat === 'string' ? legendEntry(cat) : cat;
  return '<span class="legend-badge ' + (extraClass || '') + '" style="--cat-color:' + esc(c.color) + '" aria-hidden="true">' + legendIconSvg(c.id) + '</span>';
}
function drawLegendGlyph(ctx, id, cx, cy, size, color, lineWidth) {
  const spec = LEGEND_ICONS[id] || LEGEND_ICONS.wonder;
  ctx.save();
  ctx.translate(cx, cy); ctx.scale(size / 24, size / 24); ctx.translate(-12, -12);
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = lineWidth * 24 / size; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (let i = 0; i < spec.paths.length; i++) {
    const d = spec.paths[i];
    if (!glyphPathCache[d]) glyphPathCache[d] = new Path2D(d);
    ctx.stroke(glyphPathCache[d]);
  }
  const circles = spec.circles || [];
  for (let i = 0; i < circles.length; i++) {
    const c = circles[i]; ctx.beginPath(); ctx.arc(c[0], c[1], c[2], 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

/* ————————————————————— 小工具 ————————————————————— */
function byId(id) { return document.getElementById(id); }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function esc(s) {
  return String(s == null ? '' : s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}
function pad2(n) { return String(n).padStart(2, '0'); }
function fmtNum(n, digits) { if (!Number.isFinite(n)) return '—'; return Number(n.toFixed(digits == null ? 1 : digits)).toString(); }
function hexToRgba(hex, alpha) {
  const h = String(hex || '').replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(function (c) { return c + c; }).join('') : h, 16);
  if (!Number.isFinite(n)) return 'rgba(255,255,255,' + alpha + ')';
  return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + alpha + ')';
}
function fmtDateTime(iso) {
  const d = new Date(iso); if (isNaN(d.getTime())) return '—';
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}
function fmtShort(iso) {
  const d = new Date(iso); if (isNaN(d.getTime())) return '—';
  return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}
function fmtClock(d) { return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
function roleIsAdmin(role) { return role === 'admin' || role === 'superadmin'; }
function roleLabel(role) { return role === 'superadmin' ? '超级管理员' : role === 'admin' ? '管理员' : '普通用户'; }
function isAdmin() { return !!(server.me && roleIsAdmin(server.me.role)); }
function isGuest() { return !!(server.me && server.me.role === 'guest'); }
function isMine(item) { return !!(server.me && item.createdBy === server.me.id); }
function isPublicStatus(s) { return s === 'in_progress' || s === 'acceptance_pending' || s === 'completed' || s === 'imported' || s === 'zoning'; }
function getUser(id) { return usersById.get(id) || { id: id, username: 'unknown', displayName: '未知用户', role: 'user' }; }
function itemById(id) { return server.items.find(function (i) { return i.id === id; }) || null; }
function taskById(id) { return (server.tasks || []).find(function (t) { return t.id === id; }) || null; }
function taskClaimant(task) { return task && task.claimedBy ? getUser(task.claimedBy) : null; }
function taskIsMine(task) { return !!(task && task.claimedBy && server.me && server.me.id === task.claimedBy); }
function chosenItem() { return selectedId ? itemById(selectedId) : null; }
function toBlock(px, py) {
  return { x: CAL.centerX + (px - MAP_W / 2) / CAL.pxPerBlock, z: CAL.centerZ + (py - MAP_H / 2) / CAL.pxPerBlock };
}
function blocksOf(px) { return px / CAL.pxPerBlock; }
function statusPill(item) {
  if (item.type === 'zone') return '';
  const st = STATUS[item.status] || STATUS.pending;
  return '<span class="status-pill status-' + item.status + '">' + esc(st.label) + '</span>';
}
function targetCategoryChipHtml(item) {
  if (item.type !== 'building' || !item.targetCategoryId || item.targetCategoryId === item.categoryId) return '';
  const tc = legendEntry(item.targetCategoryId);
  return '<span class="cat-chip target-chip" title="想成为的建筑类别">→ ' + legendBadgeHtml(tc) + '<span>' + esc(tc.name) + '</span></span>';
}
function legendEntry(id) {
  const list = server.legend || [];
  return list.find(function (e) { return e.id === id; }) || list.find(function (e) { return e.id === 'planning'; }) || list[0] || { id: 'planning', name: '规划中', color: '#f5efe0' };
}
function categoryChipHtml(item, big) {
  const cat = legendEntry(item.categoryId);
  return '<span class="cat-chip' + (big ? ' big' : '') + '">' + legendBadgeHtml(cat) + '<span>' + esc(cat.name) + '</span></span>';
}
function firstChar(name) { const arr = Array.from(String(name || '?').trim()); return arr.length ? arr[0] : '?'; }

/* ————————————————————— API ————————————————————— */
async function api(path, opts) {
  opts = opts || {};
  const method = opts.method || 'GET';
  const init = { method: method, credentials: 'same-origin', headers: {} };
  if (opts.body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
  let res;
  try { res = await fetch('/api' + path, init); }
  catch (e) { const err = new Error('无法连接服务器，请确认网站服务正在运行'); err.network = true; throw err; }
  let data = null;
  try { data = await res.json(); } catch (e) {}
  if (!res.ok) {
    const err = new Error((data && data.error) || ('请求失败（' + res.status + '）'));
    err.status = res.status; err.data = data; throw err;
  }
  return data;
}
function itemImageUrl(item) {
  return item && item.image ? '/api/items/' + encodeURIComponent(item.id) + '/image?v=' + encodeURIComponent(item.image.version || 0) : '';
}
function canManageItemImage(item) {
  if (!item || item.type !== 'building' || !item.id) return false;
  if (isAdmin()) return true;
  return isMine(item) && (item.status === 'pending' || item.status === 'rejected');
}
function validateItemImageFile(file) {
  if (!file) return '请选择一张建筑情况图片';
  const type = String(file.type || '').toLowerCase();
  const name = String(file.name || '').toLowerCase();
  const typeOk = type === 'image/png' || type === 'image/jpeg' || type === 'image/jpg' || type === 'image/webp' || (type === '' && /\.(png|jpe?g|webp)$/.test(name));
  if (!typeOk) return '只支持 PNG、JPG 或 WebP 图片';
  if (file.size > 12 * 1024 * 1024) return '图片不能超过 12 MB，请压缩或换一张';
  if (!(file.size > 0)) return '图片内容为空';
  return '';
}
function isFileDragEvent(e) {
  const dt = e && e.dataTransfer; if (!dt) return false;
  const types = dt.types; if (!types) return false;
  for (let i = 0; i < types.length; i++) { if (types[i] === 'Files') return true; }
  return false;
}
function fileSizeLabel(n) {
  const size = Number(n) || 0;
  if (size >= 1024 * 1024) return (size / 1024 / 1024).toFixed(1) + ' MB';
  return Math.max(1, Math.round(size / 1024)) + ' KB';
}
async function apiUploadItemImage(itemId, file) {
  let res;
  try { res = await fetch('/api/items/' + encodeURIComponent(itemId) + '/image', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name || '建筑情况图片') }, body: file }); }
  catch (e) { const err = new Error('无法连接服务器，请确认网站服务正在运行'); err.network = true; throw err; }
  let data = null; try { data = await res.json(); } catch (e) {}
  if (!res.ok) { const err = new Error((data && data.error) || ('图片上传失败（' + res.status + '）')); err.status = res.status; err.data = data; throw err; }
  return data;
}
function taskImageUrl(task) {
  return task && task.image ? '/api/tasks/' + encodeURIComponent(task.id) + '/image?v=' + encodeURIComponent(task.image.version || 0) : '';
}
function validateTaskImageFile(file) {
  if (!file) return '请选择一张任务配图';
  const type = String(file.type || '').toLowerCase();
  const name = String(file.name || '').toLowerCase();
  const typeOk = type === 'image/png' || type === 'image/jpeg' || type === 'image/jpg' || type === 'image/webp' || (type === '' && /\.(png|jpe?g|webp)$/.test(name));
  if (!typeOk) return '任务配图只支持 PNG、JPG 或 WebP 图片';
  if (file.size > 12 * 1024 * 1024) return '任务配图不能超过 12 MB，请压缩或换一张';
  if (!(file.size > 0)) return '图片内容为空';
  return '';
}
async function apiUploadTaskImage(taskId, file) {
  let res;
  try { res = await fetch('/api/tasks/' + encodeURIComponent(taskId) + '/image', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name || '任务配图') }, body: file }); }
  catch (e) { const err = new Error('无法连接服务器，请确认网站服务正在运行'); err.network = true; throw err; }
  let data = null; try { data = await res.json(); } catch (e) {}
  if (!res.ok) { const err = new Error((data && data.error) || ('配图上传失败（' + res.status + '）')); err.status = res.status; err.data = data; throw err; }
  return data;
}
function openImageViewer(item, kind) {
  if (!item || !item.image) return;
  const d = byId('imageViewerDialog'); if (!d) return;
  const isTask = kind === 'task';
  const fallback = isTask ? '任务配图' : '建筑情况图片';
  const eyebrow = byId('imageViewerEyebrow'); if (eyebrow) eyebrow.textContent = isTask ? 'TASK IMAGE · 任务配图' : 'BUILDING PHOTO';
  d.setAttribute('aria-label', fallback);
  byId('imageViewerTitle').textContent = (isTask ? (item.title || '任务配图') : (item.name || fallback));
  const img = item.image;
  byId('imageViewerMeta').textContent = (img.originalName || fallback) + ' · ' + fileSizeLabel(img.size) + ' · 上传者 ' + (img.uploadedByName || img.uploadedBy || '—') + ' · ' + fmtDateTime(img.uploadedAt || item.updatedAt || '');
  const el = byId('imageViewerImg'); el.src = isTask ? taskImageUrl(item) : itemImageUrl(item); el.alt = isTask ? ((item.title || '任务') + ' 的配图') : ((item.name || '建筑') + ' 的情况图片');
  if (d.open) d.close(); d.showModal();
}
function setSyncState(kind, text) {
  const chip = byId('syncChip'); const t = byId('syncText');
  if (chip) { chip.classList.toggle('is-error', kind === 'error'); chip.classList.toggle('is-warn', kind === 'warn'); }
  if (t) t.textContent = text;
}

/* ————————————————————— 状态切换 & 侧栏列表 ————————————————————— */
function ensureTab() {
  if (isAdmin()) { if (activeTab !== 'queue' && activeTab !== 'all' && activeTab !== 'accounts' && activeTab !== 'questionnaires') activeTab = 'queue'; }
  else if (activeTab !== 'all' && activeTab !== 'mine') activeTab = 'all';
}
function queueCount() { return server.items.filter(function (i) { return i.status === 'pending' || i.status === 'acceptance_pending'; }).length; }
function myCount() { return server.items.filter(isMine).length; }
function listForTab() {
  let arr = server.items.slice();
  if (isAdmin()) {
    if (activeTab === 'queue') arr = arr.filter(function (i) { return i.status === 'pending' || i.status === 'acceptance_pending'; });
    return arr.sort(function (a, b) { return String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')); });
  }
  if (activeTab === 'mine') arr = arr.filter(isMine);
  return arr.sort(function (a, b) { return String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')); });
}
function itemCardHtml(item) {
  const creator = getUser(item.createdBy);
  const meta = [];
  if (isAdmin()) meta.push('<span>提交人 <b>' + esc(creator.displayName) + '</b> @' + esc(creator.username) + '</span>');
  else if (isMine(item)) meta.push('<span>我的提交</span>');
  else meta.push('<span>提交人 ' + esc(creator.displayName) + '</span>');
  meta.push('<span>' + esc(fmtShort(item.updatedAt || item.createdAt)) + '</span>');
  const title = (item.name && String(item.name).trim()) ? item.name : ('未命名' + (TYPE_LABEL[item.type] || '标注'));
  return '<button type="button" class="item-card" data-item-id="' + esc(item.id) + '">' +
    '<div class="item-main"><div class="item-top"><span class="item-kind"><span class="item-type">' + TYPE_LABEL[item.type] + '</span>' + categoryChipHtml(item) + targetCategoryChipHtml(item) + '</span>' + statusPill(item) + '</div>' +
    '<div class="item-name">' + esc(title) + '</div>' +
    '<div class="item-purpose">' + (item.purpose ? esc(item.purpose) : '未填写用途') + '</div>' +
    '<div class="item-meta">' + meta.join('') + '</div></div>' +
    '<span class="item-chev">›</span></button>';
}
function tabBtnHtml(value, label, count) {
  return '<button type="button" class="side-tab' + (activeTab === value ? ' is-active' : '') + '" data-tab="' + value + '">' + label + ' <span class="tab-n">' + count + '</span></button>';
}
function adminTabsHtml() {
  return tabBtnHtml('queue', '待我处理', queueCount()) + tabBtnHtml('all', '全部事项', server.items.length) + tabBtnHtml('accounts', '账号', server.users.length) + tabBtnHtml('questionnaires', '新人问卷', qReview.loaded ? (qReview.items.length || 0) : '···');
}

function renderAccounts() {
  const rank = { superadmin: 0, admin: 1, user: 2 };
  const users = (server.users || []).slice().sort(function (a, b) {
    const ra = rank[a.role] === undefined ? 3 : rank[a.role], rb = rank[b.role] === undefined ? 3 : rank[b.role];
    if (ra !== rb) return ra - rb;
    return String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || String(a.username).localeCompare(String(b.username));
  });
  const isSuper = !!(server.me && server.me.role === 'superadmin');
  let html = '<div class="side-head"><div><div class="eyebrow">ACCOUNTS</div><h2>账号管理</h2></div></div>';
  html += '<div class="side-tabs">' + adminTabsHtml() + '</div>';
  html += '<p class="side-desc">' + (isSuper ? '你是超级管理员，可以调整其他人的身份：普通用户、管理员或超级管理员。自己的身份不能自己改。' : '目前所有账号都在这里。新建账号时，游戏内 ID 就是登录账号，初始密码由管理员设置。') + '</p>';
  html += '<button type="button" class="account-new-btn" data-account-action="new">＋ 新建账号</button>';
  html += '<div class="account-list">';
  for (let i = 0; i < users.length; i++) {
    const u = users[i];
    const isMe = !!(server.me && server.me.id === u.id);
    const count = server.items.filter(function (it) { return it.createdBy === u.id; }).length;
    const created = u.createdAt ? fmtDateTime(u.createdAt) : '—';
    const roleClass = u.role === 'superadmin' ? ' is-super' : (u.role === 'admin' ? ' is-admin' : '');
    let roleControls = '';
    if (isSuper && !isMe) {
      roleControls = '<div class="account-role-edit"><label for="roleSel-' + esc(u.id) + '">身份</label><select id="roleSel-' + esc(u.id) + '" data-role-select data-user-id="' + esc(u.id) + '">' +
        ['user', 'admin', 'superadmin'].map(function (r) { return '<option value="' + r + '"' + (u.role === r ? ' selected' : '') + '>' + roleLabel(r) + '</option>'; }).join('') +
        '</select><button type="button" class="account-reset-btn" data-account-action="role" data-user-id="' + esc(u.id) + '">保存身份</button></div>';
    }
    let resetBtn = '';
    if (!isMe && (isSuper || !roleIsAdmin(u.role))) resetBtn = '<button type="button" class="account-reset-btn" data-account-action="reset" data-user-id="' + esc(u.id) + '">重置密码</button>';
    html += '<div class="account-card">' +
      '<div class="account-avatar">' + esc(firstChar(u.displayName || u.username)) + '</div>' +
      '<div class="account-main"><div class="account-top"><b class="account-name">' + esc(u.username) + '</b>' +
      '<span class="account-role' + roleClass + '">' + roleLabel(u.role) + '</span>' +
      (isMe ? '<span class="account-you">当前登录</span>' : '') + '</div>' +
      '<div class="account-sub">' + (u.displayName && u.displayName !== u.username ? '显示名：' + esc(u.displayName) : '游戏内 ID') + '</div>' +
      '<div class="account-meta">创建 ' + esc(created) + ' · 规划标注 ' + count + ' 条</div>' + roleControls + resetBtn +
      '</div></div>';
  }
  html += '</div>';
  html += '<p class="side-tip">' + (isSuper ? '超级管理员可调整所有人的身份（不能改自己）；身份调整即时生效。普通管理员不能调整身份或创建管理员账号。' : '账号由管理员统一开通。玩家登录后，可以用右上角的钥匙修改自己的密码。') + '</p>';
  byId('sidebarBody').innerHTML = html;
}

async function submitAccountRole(btn) {
  if (!(server.me && server.me.role === 'superadmin')) return;
  const card = btn.closest ? btn.closest('.account-card') : null;
  const sel = card ? card.querySelector('[data-role-select]') : null;
  if (!sel) return;
  const uid = btn.dataset.userId || sel.dataset.userId;
  const role = sel.value;
  btn.disabled = true;
  try {
    const st = await api('/users/' + encodeURIComponent(uid) + '/role', { method: 'POST', body: { role: role } });
    applyServerState(st);
    const name = st.roleChanged && st.roleChanged.username ? '@' + st.roleChanged.username : '账号';
    showToast('已把 ' + name + ' 的身份改为「' + roleLabel(role) + '」');
  } catch (err) {
    btn.disabled = false;
    showToast(err.message || '身份没有改成', true);
  }
}

function qnFieldsHtml(it) {
  const a = it.answers || {};
  let h = '';
  (qReview.schema || []).forEach(function (q, i) {
    if (q.kind === 'text') return;
    const val = Array.isArray(a[q.id]) ? a[q.id].join('、') : (a[q.id] || '');
    const extra = a[QN_EXTRA_KEYS[q.id] || ''] || '';
    h += '<div class="qn-field"><div class="qn-label"><span>' + String(i).padStart(2, '0') + '</span>' + esc(q.title) + '</div><div class="qn-value">' +
      (val ? esc(val) : '<span class="qn-missing">未填写</span>') +
      (extra ? '<span class="qn-extra">补充：' + esc(extra) + '</span>' : '') + '</div></div>';
  });
  return h;
}
function renderQuestionnaires() {
  const A = qReview;
  let html = '<div class="side-head"><div><div class="eyebrow">NEWCOMER FORMS</div><h2>新人问卷</h2></div></div>';
  html += '<div class="side-tabs">' + adminTabsHtml() + '</div>';
  html += '<p class="side-desc">' + (A.loaded ? '共 ' + A.items.length + ' 份答卷 · 点游戏 ID 展开全部回答。' : '看看新人怎么答的。') + '</p>';
  html += '<div class="qn-tools"><button type="button" class="btn-act" data-qrefresh>刷新</button></div>';
  if (!A.loaded || A.loading) {
    html += '<div class="empty-note"><h3>' + (A.loading ? '正在读入问卷…' : '还没有读取问卷') + '</h3></div>';
    byId('sidebarBody').innerHTML = html; return;
  }
  if (A.error) {
    html += '<div class="empty-note"><h3>问卷没读出来</h3>' + esc(A.error) + '</div>';
    byId('sidebarBody').innerHTML = html; return;
  }
  if (!A.items.length) {
    html += '<div class="empty-note"><h3>还没有人交问卷</h3>新人填写问卷后会出现在这里。</div>';
  } else {
    html += '<div class="qn-list">';
    A.items.forEach(function (it) {
      html += '<details class="qn-card" data-rid="' + esc(it.id) + '"><summary class="qn-summary"><span class="qn-id">' + esc(it.gameId) + '</span><span class="qn-time">' + esc(fmtDateTime(it.createdAt)) + '</span></summary><div class="qn-body">' +
        '<div class="qn-fields">' + qnFieldsHtml(it) + '</div>' +
        '<div class="qn-actions qn-actions-end"><button type="button" class="btn-act" data-qcopy data-rid="' + esc(it.id) + '">复制这份问卷</button><button type="button" class="btn-act danger" data-qdelete data-rid="' + esc(it.id) + '">删除这份答卷</button></div>' +
        '</div></details>';
    });
    html += '</div>';
  }
  html += '<p class="side-tip">删除后不可恢复。账号仍去「账号」里统一开通。</p>';
  byId('sidebarBody').innerHTML = html;
}
function loadQuestionnaireReview(force) {
  if (!isAdmin()) return;
  if (qReview.loading) return;
  qReview.loading = true;
  Promise.all([api('/questionnaires'), api('/questionnaire')]).then(function (res) {
    const d = res[0] || {}, s = res[1] || {};
    qReview.items = Array.isArray(d.items) ? d.items : [];
    qReview.schema = Array.isArray(s.questions) ? s.questions : [];
    qReview.loaded = true;
    qReview.error = '';
  }).catch(function (err) {
    qReview.loaded = true;
    qReview.error = (err && err.message) || '读取失败';
  }).then(function () {
    qReview.loading = false;
    if (isAdmin() && !selectedId) renderSidebar();
  });
}
function questionnaireCopyText(it) {
  const a = (it && it.answers) || {};
  const lines = ['新人问卷 · ' + (it.gameId || '')];
  if (it.createdAt) lines.push('提交时间：' + fmtDateTime(it.createdAt));
  lines.push('');
  (qReview.schema || []).forEach(function (q, i) {
    lines.push(String(i).padStart(2, '0') + '. ' + q.title);
    let val = '';
    if (q.kind === 'text') val = it.gameId || '';
    else if (Array.isArray(a[q.id])) val = a[q.id].join('、');
    else val = a[q.id] || '';
    lines.push(val || '（未填写）');
    const extra = a[QN_EXTRA_KEYS[q.id] || ''] || '';
    if (extra) lines.push('补充：' + extra);
    lines.push('');
  });
  return lines.join('\n').replace(/\n+$/, '') + '\n';
}
function legacyCopyText(text) {
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.top = '-9999px'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.focus(); ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (e) {}
  ta.remove();
  return ok;
}
async function copyQuestionnaire(id, btn) {
  if (!isAdmin() || !id) return;
  const it = qReview.items.find(function (x) { return x.id === id; });
  if (!it) return;
  const text = questionnaireCopyText(it);
  let ok = false;
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); ok = true; }
  } catch (e) { ok = false; }
  if (!ok) ok = legacyCopyText(text);
  if (ok) {
    showToast('已复制全部问题与答案');
    if (btn) { const old = btn.textContent; btn.textContent = '已复制'; setTimeout(function () { if (btn.isConnected) btn.textContent = old; }, 1600); }
  } else {
    showToast('复制失败，请检查浏览器剪贴板权限后重试', true);
  }
}
async function deleteQuestionnaire(id, btn) {
  if (!isAdmin() || !id) return;
  const idx = qReview.items.findIndex(function (x) { return x.id === id; });
  if (idx < 0) return;
  const it = qReview.items[idx];
  if (!window.confirm('删除「' + it.gameId + '」的这份问卷？删除后不可恢复。')) return;
  if (btn) btn.disabled = true;
  try {
    await api('/questionnaires/' + encodeURIComponent(id), { method: 'DELETE' });
    qReview.items.splice(idx, 1);
    renderSidebar();
    showToast('已删除「' + it.gameId + '」的问卷');
  } catch (err) {
    if (btn) btn.disabled = false;
    showToast(err.message || '删除失败', true);
  }
}

function renderList() {
  const admin = isAdmin();
  const guest = !admin && isGuest();
  if (admin && activeTab === 'accounts') { renderAccounts(); return; }
  if (admin && activeTab === 'questionnaires') { renderQuestionnaires(); return; }
  const items = listForTab();
  let html = '<div class="side-head"><div><div class="eyebrow">' + (admin ? 'REVIEW DESK' : (guest ? 'READ ONLY' : 'PLANNING NOTES')) + '</div><h2>' + (admin ? '审批与验收' : (guest ? '规划概览' : '规划清单')) + '</h2></div></div>';
  if (admin) {
    html += '<div class="side-tabs">' + adminTabsHtml() + '</div>';
    html += '<p class="side-desc">' + (activeTab === 'queue' ? '待审批和待验收的申请都会出现在这里。点条目查看提交人，并通过、驳回、验收或直接设置。' : '服务器上的全部规划与历史记录。点条目查看提交人、经过，也可以修改或删除。') + '</p>';
  } else if (guest) {
    html += '<p class="side-desc">访客阅览模式：可查看全部规划、区域与建筑情况图片；不能提交、编辑、上传、审批或管理账号。</p>';
  } else {
    html += '<div class="side-tabs">' + tabBtnHtml('all', '规划总览', server.items.length) + tabBtnHtml('mine', '我的提交', myCount()) + '</div>';
    html += '<p class="side-desc">' + (activeTab === 'mine' ? '你提交过的规划，以及对应的审批 / 验收进度。驳回后可修改并重新提交。' : '地图上所有玩家提交的规划都能看到（包括待审批、已驳回的规划）。点左侧「规划建筑」工具，按住鼠标拖动圈出大概位置，即可提交新建筑规划。') + '</p>';
  }
  if (items.length === 0) {
    let emptyTitle = '', emptyText = '';
    if (admin) { emptyTitle = activeTab === 'queue' ? '暂时没有待处理的申请' : '还没有任何事项'; emptyText = activeTab === 'queue' ? '普通用户提交规划或申请验收后，会出现在这里。' : '在「账号」里开一个普通用户账号，让他提交第一份规划吧。'; }
    else if (guest) { emptyTitle = '地图上还没有规划'; emptyText = '访客只能浏览，暂时没有可查看的规划内容。'; }
    else if (activeTab === 'mine') { emptyTitle = '你还没有提交过规划'; emptyText = '选左侧「规划建筑」工具，在地图上按住拖动圈出范围、选择想成为的建筑类别后提交。'; }
    else { emptyTitle = '地图上还没有任何规划'; emptyText = '成为第一个提交规划的人吧——用左侧「规划建筑」工具圈出第一处规划的大概位置。'; }
    html += '<div class="empty-note"><h3>' + emptyTitle + '</h3>' + emptyText + '</div>';
  } else if (admin && activeTab === 'queue') {
    const pending = items.filter(function (i) { return i.status === 'pending'; });
    const accepting = items.filter(function (i) { return i.status === 'acceptance_pending'; });
    if (pending.length) html += '<div class="queue-title">待审批 <small>' + pending.length + ' 项 · 通过后进入建设中</small></div><div class="items-list">' + pending.map(itemCardHtml).join('') + '</div>';
    if (accepting.length) html += '<div class="queue-title">待验收 <small>' + accepting.length + ' 项 · 用户已申请建设完毕验收</small></div><div class="items-list">' + accepting.map(itemCardHtml).join('') + '</div>';
  } else {
    html += '<div class="items-list">' + items.map(itemCardHtml).join('') + '</div>';
  }
  html += '<p class="side-tip">' + (admin ? '管理员可以审批、验收、直接设置状态或删除；所有操作都会写入经过记录。' : (guest ? '访客模式为只读浏览：工具、提交、编辑、上传、审批和账号管理均已关闭，服务端也会拒绝写操作。' : '普通用户提交默认「规划中」；审批通过后变「建设中…」，圈选范围标为施工区域；验收完成后变成所选建筑类别，施工区域消失。')) + '</p>';
  byId('sidebarBody').innerHTML = html;
}

/* ————————————————————— 侧栏详情 ————————————————————— */
function historyLabel(ev) {
  switch (ev.action) {
    case 'submit': return '提交规划';
    case 'approve': return '审批通过，进入建设中';
    case 'reject': return '驳回申请';
    case 'edit': return '修改了内容或样式';
    case 'move': return '移动了位置';
    case 'resubmit': return '重新提交审批';
    case 'acceptance_request': return '申请建设完毕验收';
    case 'acceptance_pass': return '验收通过，已建成';
    case 'acceptance_fail': return '验收未通过，退回建设中';
    case 'admin_set_status': return '管理员直接设为「' + ((STATUS[ev.to] && STATUS[ev.to].label) || ev.to || '—') + '」';
    case 'import': return '从旧工程 JSON 导入';
    case 'resize': return '调整了区域大小';
    case 'image_upload': return '上传了建筑情况图片';
    case 'image_remove': return '移除了建筑情况图片';
    default: return ev.action || '更新';
  }
}
function lastEventOf(item, actions) {
  for (let i = item.history.length - 1; i >= 0; i--) if (actions.indexOf(item.history[i].action) >= 0) return item.history[i];
  return null;
}
function rejectionInfo(item) {
  if (item.status === 'rejected') {
    const ev = lastEventOf(item, ['reject', 'admin_set_status']);
    if (ev && (ev.action === 'reject' || ev.to === 'rejected')) return { title: '驳回原因', note: ev.note || '管理员未填写原因' };
  }
  if (item.status === 'in_progress' && item.history.length) {
    const last = item.history[item.history.length - 1];
    if (last.action === 'acceptance_fail') return { title: '验收未通过', note: last.note || '请继续完善后重新申请验收' };
  }
  return null;
}
function historyHtml(item) {
  let h = '<div class="detail-card"><div class="detail-label">ACTIVITY · 经过记录</div><ul class="history-list">';
  for (let i = item.history.length - 1; i >= 0; i--) {
    const ev = item.history[i];
    h += '<li class="history-item"><b>' + esc(ev.byName || '系统') + '</b> · ' + esc(historyLabel(ev)) +
      '<time>' + esc(fmtDateTime(ev.at)) + '</time>' +
      (ev.note ? '<span class="history-note">' + esc(ev.note) + '</span>' : '') + '</li>';
  }
  return h + '</ul></div>';
}

function detailActionHtml(item) {
  const admin = isAdmin(); const mine = isMine(item);
  let h = '';
  if (admin) {
    const isZone = item.type === 'zone';
    if (!isZone && item.status === 'pending') {
      h += '<div class="action-section"><div class="action-title">审批操作</div><div class="action-row">' +
        '<button type="button" class="btn-act primary wide" data-act="approve">✓ 通过 · 进入建设中</button>' +
        '<button type="button" class="btn-act danger" data-act="reject">驳回申请…</button></div></div>';
    } else if (!isZone && item.status === 'acceptance_pending') {
      h += '<div class="action-section"><div class="action-title">竣工验收</div><div class="action-row">' +
        '<button type="button" class="btn-act primary wide" data-act="accept_completion">✓ 验收通过 · 已建成</button>' +
        '<button type="button" class="btn-act danger" data-act="reject_completion">验收不通过 · 退回建设中…</button></div></div>';
    }
    let statusOpts = '';
    if (!isZone) {
      for (let i = 0; i < STATUS_KEYS.length; i++) {
        const s = STATUS_KEYS[i]; if (s === item.status) continue;
        statusOpts += '<option value="' + s + '">' + STATUS[s].label + '</option>';
      }
    }
    h += '<div class="admin-box"><div class="action-title">' + (isZone ? '区域规划管理' : '管理员直接设置') + '</div><div class="action-row">' +
      (!isZone && item.status !== 'completed' ? '<button type="button" class="btn-act gold" data-act="quick-complete">直接设为已建成</button>' : '') +
      '<button type="button" class="btn-act" data-act="edit">' + (isZone ? '编辑区域内容 / 样式' : '编辑内容 / 样式') + '</button>' +
      '<button type="button" class="btn-act danger" data-act="delete">删除这条规划</button></div>' +
      (statusOpts ? '<div class="direct-row"><label for="adminStatus">状态改为</label><select id="adminStatus">' + statusOpts + '</select><button type="button" class="btn-act" data-act="admin-apply-status">应用</button></div>' : '') +
      '<div class="direct-hint">' + (isZone ? '区域规划由管理员直接绘制和管理，不参与审批、建设或验收状态；可以拖动、编辑或删除。' : '管理员可以直接修改状态、编辑内容或删除规划；所有操作都会写入经过记录。') + '</div></div>';
  } else if (mine) {
    if (item.status === 'pending') {
      h += '<div class="action-section"><div class="action-title">我的申请 · 待审批</div><div class="action-row">' +
        '<button type="button" class="btn-act" data-act="edit">编辑名称 / 用途 / 目标类别</button>' +
        '<button type="button" class="btn-act danger" data-act="delete">撤回并删除</button></div></div>';
    } else if (item.status === 'rejected') {
      h += '<div class="action-section"><div class="action-title">修改后可以再次提交</div><div class="action-row">' +
        '<button type="button" class="btn-act" data-act="edit">编辑内容</button>' +
        '<button type="button" class="btn-act primary" data-act="resubmit">重新提交审批</button>' +
        '<button type="button" class="btn-act danger" data-act="delete">删除申请</button></div></div>';
    } else if (item.status === 'in_progress') {
      h += '<div class="action-section"><div class="action-title">建设完成后</div><div class="action-row">' +
        '<button type="button" class="btn-act primary wide" data-act="request_acceptance">我已建完 · 申请建设完毕验收…</button></div>' +
        '<div class="direct-hint">提交后会进入「待验收」，等待管理员确认。</div></div>';
    } else if (item.status === 'acceptance_pending') {
      h += '<p class="readonly-note">验收申请已提交，正在等待管理员确认。管理员验收通过后会变为「已建成」。</p>';
    } else if (item.status === 'completed') {
      h += '<p class="readonly-note">这个规划已经通过验收，建设完毕。</p>';
    }
  } else if (isGuest()) {
    h += '<p class="readonly-note">访客阅览模式：仅可查看规划详情和建筑情况图片，不能编辑、上传、审批或删除。</p>';
  } else {
    h += '<p class="readonly-note">这是其他人的规划，只有提交人和管理员可以操作。</p>';
  }
  return h;
}

function itemImageSectionHtml(item) {
  if (!item || item.type !== 'building') return '';
  const img = item.image, manage = canManageItemImage(item);
  let h = '<div class="detail-card detail-photo-card" data-image-drop="' + (manage ? '1' : '0') + '" data-item-id="' + esc(item.id) + '"><div class="detail-label">BUILDING PHOTO · 建筑情况图片</div>';
  if (img) {
    h += '<button type="button" class="detail-photo-btn" data-action="view-image" title="点击查看大图" aria-label="查看建筑情况大图"><img src="' + esc(itemImageUrl(item)) + '" alt="' + esc((item.name || '建筑') + ' 的情况图片') + '" loading="lazy"></button>';
    h += '<div class="detail-photo-meta"><span>' + esc(img.originalName || '建筑情况图片') + ' · ' + esc(fileSizeLabel(img.size)) + '</span><span>上传：' + esc(img.uploadedByName || img.uploadedBy || '管理员') + ' · ' + esc(fmtDateTime(img.uploadedAt || item.updatedAt || '')) + '</span></div>';
  } else {
    h += '<div class="detail-photo-empty">' + (manage ? '还没有建筑情况图片：把图片拖到这里，或点击下方按钮上传 1 张。' : '还没有建筑情况图片。') + '</div>';
  }
  if (manage) {
    h += '<div class="detail-photo-actions"><button type="button" class="btn-act" data-act="image-upload">' + (img ? '更换图片' : '上传图片') + '</button>' + (img ? '<button type="button" class="btn-act danger" data-act="image-remove">移除图片</button>' : '') + '</div>';
    h += '<div class="direct-hint">支持 PNG / JPG / WebP，单张不超过 12 MB；每个建筑只保留 1 张情况图片。' + (img ? '可直接把新图片拖到这里替换。' : '可直接把图片拖到这里上传。') + '</div>';
  }
  h += '</div>';
  return h;
}
function renderDetail(item) {
  const creator = getUser(item.createdBy);
  const admin = isAdmin();
  const cat = legendEntry(item.categoryId);
  let html = '<div class="back-row"><button type="button" class="insp-back" data-action="back">← 返回清单</button>' + (item.type === 'zone' ? '<span class="status-pill status-zoning">区域规划</span>' : statusPill(item)) + '</div>';
  html += '<div class="detail-head"><div class="eyebrow">' + TYPE_KICKER[item.type] + ' · 规划详情</div>' +
    '<h2 class="detail-title">' + esc(item.name) + '</h2>' +
    '<p class="side-desc" style="margin:7px 0 0">' + esc(STATUS_DESC[item.status] || '') + '</p></div>';

  const rej = rejectionInfo(item);
  if (rej) html += '<div class="reason-box"><b>' + esc(rej.title) + '</b>' + esc(rej.note) + '</div>';

  let targetRow = '';
  if (item.type === 'building' && item.targetCategoryId && item.targetCategoryId !== item.categoryId) {
    const tc = legendEntry(item.targetCategoryId);
    targetRow = '<div class="detail-target-row"><span class="detail-target-lead">→ 想成为的建筑类别</span>' + legendBadgeHtml(tc, 'legend-badge-sm') + '<b>' + esc(tc.name) + '</b></div>';
  }
  html += '<div class="detail-card"><div class="detail-label">图例类别 · COLOR LEGEND</div><div class="detail-category">' + legendBadgeHtml(cat, 'legend-badge-lg') + '<b>' + esc(cat.name) + '</b><span>' + esc(cat.color) + '</span></div>' + targetRow + (item.type === 'zone' ? '<div class="detail-coords" style="margin-top:7px">区域规划由管理员直接绘制和管理，没有建设中或已建成状态。</div>' : '') + '</div>';
  html += itemImageSectionHtml(item);

  let stats = '';
  if (item.type === 'building') {
    const b = toBlock(item.x, item.y);
    const lsPct = Math.round((Number(item.labelScale) || 1) * 100);
    const sideLabel = item.labelSide === 'left' ? '在左' : (item.labelSide === 'right' ? '在右' : '自动');
    const isConstructionArea = item.status === 'in_progress' || item.status === 'acceptance_pending';
    const rangeText = item.range && item.range.rx > 0 && item.range.ry > 0 ? ' · ' + (isConstructionArea ? '施工区域约 ' : '规划范围约 ') + fmtNum(item.range.rx * 2 / CAL.pxPerBlock, 1) + ' × ' + fmtNum(item.range.ry * 2 / CAL.pxPerBlock, 1) + ' 格' : '';
    const styleText = admin ? ' · 标签 ' + lsPct + '% · ' + sideLabel : (lsPct === 40 ? ' · 图钉固定 40%' : '');
    stats = '<div class="detail-coords">图钉位置：约 X ' + Math.round(b.x) + ' · Z ' + Math.round(b.z) + ' · 底图 ' + Math.round(item.x) + ', ' + Math.round(item.y) + rangeText + styleText + '</div>';
  } else if (item.type === 'zone') {
    const area = polygonArea(item.points) / (CAL.pxPerBlock * CAL.pxPerBlock);
    stats = '<div class="detail-coords">区域 · 面积约 ' + fmtNum(area, 0) + ' 格² · ' + item.points.length + ' 个边界点</div>';
  } else {
    const len = blocksOf(polylineLength(item.points));
    stats = '<div class="detail-coords">道路 · 路线长约 ' + fmtNum(len, 1) + ' 格 · ' + item.points.length + ' 个拐点' + (admin ? ' · 路宽 ' + fmtNum(Number(item.width) || 24, 0) + ' px' : '') + '</div>';
  }
  html += '<div class="detail-card"><div class="detail-label">用途 / 说明</div>' +
    '<div class="detail-purpose' + (item.purpose ? '' : ' is-empty') + '">' + (item.purpose ? esc(item.purpose) : '未填写用途') + '</div>' + stats + '</div>';

  html += '<div class="detail-card"><div class="detail-label">SUBMITTED BY · 提交人</div>' +
    '<div class="person-line"><span class="person-avatar">' + esc(firstChar(creator.displayName)) + '</span>' +
    '<div class="person-info"><b>' + esc(creator.displayName) + '</b><small>@' + esc(creator.username) + (creator.role === 'superadmin' ? ' · 超级管理员' : (creator.role === 'admin' ? ' · 管理员' : '')) + '</small></div>' +
    '<div class="person-time">' + esc(fmtDateTime(item.createdAt)) + '<br>提交</div></div>' +
    '<div class="detail-coords">最近更新：' + esc(fmtDateTime(item.updatedAt)) + '</div></div>';

  html += detailActionHtml(item);
  html += historyHtml(item);
  html += '<p class="side-tip">' + (admin ? (item.type === 'zone' ? '管理员视角：区域规划可直接编辑、拖动或删除，不参与审批、建设和验收状态。' : '管理员视角：可以看到提交人，并直接审批、设置状态或删除。') : '图例颜色表示当前阶段或建筑类别；其他玩家提交的规划也可以在地图和清单中查看。') + '</p>';
  byId('sidebarBody').innerHTML = html;
}
function updateMapViewUI() {
  if (isGuest() && mapView === 'tasks') { mapView = 'items'; selectedTaskId = null; }
  const tasksView = mapView === 'tasks';
  document.body.classList.toggle('is-task-view', tasksView);
  const tabs = document.querySelectorAll('[data-map-view]');
  for (let i = 0; i < tabs.length; i++) {
    const active = tabs[i].dataset.mapView === mapView;
    tabs[i].classList.toggle('is-active', active);
    tabs[i].setAttribute('aria-selected', active ? 'true' : 'false');
  }
  const ic = byId('mvItemCount'); if (ic) ic.textContent = String((server.items || []).length);
  const tc = byId('mvTaskCount'); if (tc) tc.textContent = String((server.tasks || []).length);
}
function setMapView(view) {
  const next = view === 'tasks' ? 'tasks' : 'items';
  if (next === 'tasks' && isGuest()) { updateMapViewUI(); return; }
  if (next === mapView) { updateMapViewUI(); return; }
  mapView = next;
  selectedId = null; selectedTaskId = null;
  roadDraft = null; areaDraft = null; zoneResizeDrag = null; measureDraft = null; measureResult = null;
  currentTool = 'select';
  updateMapViewUI();
  syncToolButtons(); updateOptionsBar(); renderSidebar(); scrollSidebarTop(); scheduleOverlay(); updateCursor(currentHoverMap);
}
function revealTask(task) {
  if (!task || !camera) return;
  const st = byId('stage');
  const w = st.clientWidth, h = st.clientHeight;
  const halfX = Math.max(80, (w / 2 - 100) / view.scale);
  const halfY = Math.max(80, (h / 2 - 90) / (view.scale * Math.max(0.35, Math.cos(view.tilt))));
  if (Math.abs(task.x - view.cx) > halfX || Math.abs(task.y - view.cy) > halfY) {
    view.cx = clamp(task.x, 0, MAP_W); view.cy = clamp(task.y, 0, MAP_H);
    syncCamera(); scheduleRender();
  }
}
function selectTask(id, opts) {
  if (isGuest()) return;
  const task = taskById(id); if (!task) return;
  if (roadDraft) roadDraft = null;
  if (mapView !== 'tasks') { mapView = 'tasks'; updateMapViewUI(); }
  if (currentTool !== 'select') { currentTool = 'select'; syncToolButtons(); updateOptionsBar(); }
  selectedId = null; selectedTaskId = task.id;
  if (opts && opts.reveal) revealTask(task);
  renderSidebar(); scrollSidebarTop(); scheduleOverlay(); updateCursor(currentHoverMap);
}
function taskCardHtml(task) {
  const publisher = getUser(task.createdBy);
  const claimant = taskClaimant(task);
  const claimFoot = claimant ? (' · ' + (taskIsMine(task) ? '我已接取' : esc(claimant.displayName) + ' 已接取')) : '';
  const claimPill = claimant ? '<span class="task-claimed-pill">已接取</span>' : '';
  const img = task.image ? '<img class="task-card-thumb" src="' + esc(taskImageUrl(task)) + '" alt="' + esc((task.title || '任务') + ' 的配图') + '" loading="lazy">' : '';
  const desc = String(task.description || '').replace(/\s+/g, ' ').trim();
  return '<button type="button" class="task-card" data-task-id="' + esc(task.id) + '">' +
    '<div class="task-card-top"><div class="task-card-tags"><span class="task-kind">悬赏任务</span>' + claimPill + '</div><span class="task-card-time">' + esc(fmtShort(task.updatedAt || task.createdAt)) + '</span></div>' +
    '<div class="task-card-body"><div class="task-card-copy"><div class="task-card-title">' + esc(task.title) + '</div>' +
    '<div class="task-reward-line"><span>报酬</span><b>' + esc(task.reward) + '</b></div></div>' + img + '</div>' +
    '<div class="task-card-desc">' + esc(desc) + '</div>' +
    '<div class="task-card-foot"><span>' + esc(publisher.displayName) + ' 发布' + claimFoot + '</span><span class="task-card-go">查看详情 ›</span></div></button>';
}
function renderTasks() {
  const tasks = (server.tasks || []).slice().sort(function (a, b) {
    return String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || String(b.id).localeCompare(String(a.id));
  });
  let html = '<div class="side-head"><div><div class="eyebrow">BOUNTY BOARD</div><h2>悬赏任务</h2></div>' +
    (isAdmin() ? '<button type="button" class="task-new-btn" data-task-new>＋ 发布任务</button>' : '') + '</div>';
  html += '<p class="side-desc">管理员在地图上发布的悬赏。点任务卡片或地图标记，查看说明、报酬和配图。</p>';
  if (currentTool === 'task') html += '<div class="task-pick-banner"><b>正在选择任务位置…</b><span>在地图上点击要挂任务的位置，随后填写标题、报酬、说明和配图；Esc 取消。</span></div>';
  if (!tasks.length) {
    html += '<div class="empty-note"><h3>还没有悬赏任务</h3>' +
      (isAdmin() ? '点右上角「＋ 发布任务」，在地图上选个位置发布第一张悬赏令。' : '管理员发布任务后会出现在这里和地图上。') + '</div>';
  } else {
    html += '<div class="task-list">' + tasks.map(taskCardHtml).join('') + '</div>';
  }
  html += '<p class="side-tip">' + (isAdmin() ? '只有管理员可以发布、编辑或删除任务；修改会立即同步给所有玩家。' : (isGuest() ? '任务由管理员发布；登录普通用户账号后可以接取任务，具体交付和报酬和发布人确认。' : '任务由管理员发布；打开任务详情可以接取，接取后按说明完成并和发布人确认交付与报酬。')) + '</p>';
  byId('sidebarBody').innerHTML = html;
}
function taskImageSectionHtml(task) {
  const img = task.image;
  if (!img && !isAdmin()) return '';
  let h = '<div class="detail-card detail-photo-card task-photo-card"><div class="detail-label">TASK IMAGE · 任务配图</div>';
  if (img) {
    h += '<button type="button" class="detail-photo-btn" data-action="task-view-image" title="点击查看大图" aria-label="查看任务配图大图"><img src="' + esc(taskImageUrl(task)) + '" alt="' + esc((task.title || '任务') + ' 的配图') + '" loading="lazy"></button>';
    h += '<div class="detail-photo-meta"><span>' + esc(img.originalName || '任务配图') + ' · ' + esc(fileSizeLabel(img.size)) + '</span><span>上传：' + esc(img.uploadedByName || img.uploadedBy || '管理员') + ' · ' + esc(fmtDateTime(img.uploadedAt || task.updatedAt || '')) + '</span></div>';
  } else {
    h += '<div class="detail-photo-empty">还没有任务配图。上传一张参考图或现场图，让大家更快看懂要做什么。</div>';
  }
  if (isAdmin()) {
    h += '<div class="detail-photo-actions"><button type="button" class="btn-act" data-task-act="image-upload">' + (img ? '更换图片' : '上传配图') + '</button>' + (img ? '<button type="button" class="btn-act danger" data-task-act="image-remove">移除图片</button>' : '') + '</div>';
    h += '<div class="direct-hint">支持 PNG / JPG / WebP，单张不超过 12 MB；每个任务保留 1 张配图。</div>';
  }
  return h + '</div>';
}
function taskClaimSectionHtml(task) {
  const claimant = taskClaimant(task);
  const me = server.me || {};
  const isUser = me.role === 'user';
  const isAdminNow = isAdmin();
  let h = '<div class="detail-card task-claim-card' + (claimant ? ' is-claimed' : '') + '"><div class="detail-label">CLAIM · 接取状态</div>';
  if (claimant) {
    h += '<div class="person-line"><span class="person-avatar">' + esc(firstChar(claimant.displayName)) + '</span><div class="person-info"><b>' + esc(claimant.displayName) + '</b><small>@' + esc(claimant.username) + '</small></div><div class="person-time">' + esc(fmtDateTime(task.claimedAt || task.updatedAt || '')) + '<br>接取</div></div>';
    if (isUser && task.claimedBy === me.id) {
      h += '<div class="task-claim-hint">你已接取这个任务。按说明完成，并和发布人确认交付与报酬。</div><div class="task-claim-actions"><button type="button" class="btn-act danger" data-task-claim="release">取消接取</button></div>';
    } else if (isAdminNow) {
      h += '<div class="task-claim-hint">该任务已被普通用户接取；如需重新开放，可以取消对方的接取。</div><div class="task-claim-actions"><button type="button" class="btn-act" data-task-claim="release">取消接取 · 重新开放</button></div>';
    } else {
      h += '<div class="task-claim-hint">' + (me.role === 'guest' ? '这个任务已经被接取。登录普通用户账号后可以接取其他任务。' : '这个任务已经被其他玩家接取。') + '</div>';
    }
  } else if (isUser) {
    h += '<div class="task-claim-hint">还没人接取。觉得能做，就点下面接取；完成后按说明和发布人确认交付与报酬。</div><div class="task-claim-actions"><button type="button" class="btn-act primary wide" data-task-claim="claim">接取任务</button></div>';
  } else if (isAdminNow) {
    h += '<div class="task-claim-hint">还没有普通用户接取。发布后可等待玩家接取；管理员账号不参与接取。</div>';
  } else {
    h += '<div class="task-claim-hint">还没有人接取。登录普通用户账号后可以接取这个任务。</div>';
  }
  return h + '</div>';
}
function taskActionHtml(task) {
  if (!isAdmin()) {
    let note;
    if (isGuest()) note = '任务由管理员发布；访客只读。登录普通用户账号后可以接取任务，具体交付与报酬和发布人确认。';
    else if (taskIsMine(task)) note = '你已接取这个任务；完成后按说明和发布人确认交付与报酬。';
    else if (task.claimedBy) note = '这个任务已被其他玩家接取，可以先看看别的悬赏。';
    else note = '想接这个任务的话，点上面的「接取任务」；接取后按说明完成，并和发布人确认交付与报酬。';
    return '<p class="readonly-note">' + note + '</p>';
  }
  return '<div class="admin-box"><div class="action-title">管理任务</div><div class="action-row">' +
    '<button type="button" class="btn-act" data-task-act="edit">编辑任务</button>' +
    '<button type="button" class="btn-act danger" data-task-act="delete">删除任务</button></div>' +
    '<div class="direct-hint">管理员可以编辑标题、报酬和说明，也可在配图卡片里上传、更换或移除配图；删除后不可恢复。</div></div>';
}
function renderTaskDetail(task) {
  const publisher = getUser(task.createdBy);
  let html = '<div class="back-row"><button type="button" class="insp-back" data-action="back">← 返回任务</button><span class="task-pill">悬赏任务</span></div>';
  html += '<div class="detail-head"><div class="eyebrow">BOUNTY · 任务详情</div><h2 class="detail-title">' + esc(task.title) + '</h2></div>';
  html += '<div class="detail-card task-reward-card"><div class="detail-label">报酬 · REWARD</div><div class="task-reward-value">' + esc(task.reward) + '</div><div class="task-reward-sub">发布时写明的报酬；具体交付方式与发布人确认。</div></div>';
  html += taskClaimSectionHtml(task);
  html += taskImageSectionHtml(task);
  html += '<div class="detail-card"><div class="detail-label">任务说明 · BRIEF</div><div class="task-desc-text">' + esc(task.description) + '</div></div>';
  html += '<div class="detail-card"><div class="detail-label">PUBLISHED BY · 发布人</div><div class="person-line"><span class="person-avatar">' + esc(firstChar(publisher.displayName)) + '</span><div class="person-info"><b>' + esc(publisher.displayName) + '</b><small>@' + esc(publisher.username) + (publisher.role === 'superadmin' ? ' · 超级管理员' : (publisher.role === 'admin' ? ' · 管理员' : '')) + '</small></div><div class="person-time">' + esc(fmtDateTime(task.createdAt)) + '<br>发布</div></div><div class="detail-coords">最近更新：' + esc(fmtDateTime(task.updatedAt || task.createdAt)) + '</div></div>';
  html += taskActionHtml(task);
  byId('sidebarBody').innerHTML = html;
}
function renderSidebar() {
  if (mapView === 'tasks' && !isGuest()) {
    if (selectedTaskId) {
      const task = taskById(selectedTaskId);
      if (task) { renderTaskDetail(task); return; }
      selectedTaskId = null;
    }
    renderTasks(); return;
  }
  if (selectedId) {
    const item = itemById(selectedId);
    if (item) { renderDetail(item); return; }
    selectedId = null;
  }
  renderList();
}

/* ————————————————————— 用户信息 ————————————————————— */
function renderTopLegend() {
  const el = byId('topLegend'); if (!el) return;
  const legend = server.legend || [];
  let h = legend.map(function (e) {
    return '<span class="top-legend-item" title="' + esc(e.name) + '">' + legendBadgeHtml(e) + '<span class="top-legend-label">' + esc(e.name) + '</span></span>';
  }).join('');
  if (isAdmin()) h += '<button type="button" class="top-legend-edit" id="btnLegendEdit" title="编辑图例名称" aria-label="编辑图例名称">✎</button>';
  el.innerHTML = h;
}
function renderBaseMapDate() {
  const el = byId('baseMapDate'); if (!el) return;
  const bm = server.baseMap || {};
  if (!bm.uploadedAt) { el.textContent = ''; el.title = ''; el.hidden = true; return; }
  const d = new Date(bm.uploadedAt);
  if (isNaN(d.getTime())) { el.textContent = ''; el.title = ''; el.hidden = true; return; }
  const dateText = new Date(d.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  el.hidden = false; el.textContent = '底图更新 ' + dateText; el.title = '底图更新日期：' + dateText;
}

function renderUserChrome() {
  renderBaseMapDate();
  const u = server.me; if (!u) return;
  const guest = u.role === 'guest';
  renderTopLegend();
  byId('userAvatar').textContent = firstChar(u.displayName);
  byId('userDisplay').textContent = u.displayName;
  byId('userHandle').textContent = guest ? '只读浏览' : '@' + u.username;
  const role = byId('roleBadge');
  role.textContent = u.role === 'superadmin' ? '超级管理员' : (u.role === 'admin' ? '管理员' : (guest ? '访客' : '普通用户'));
  role.className = 'role-badge ' + (u.role === 'superadmin' ? 'role-superadmin' : (u.role === 'admin' ? 'role-admin' : (guest ? 'role-guest' : 'role-user')));
  document.body.classList.toggle('is-admin', roleIsAdmin(u.role));
  document.body.classList.toggle('is-guest', guest);
  const lo = byId('btnLogout'); if (lo) { lo.textContent = guest ? '退出访客' : '退出'; lo.title = guest ? '退出访客模式，返回登录页' : '退出登录'; }
}

function applyServerState(st, opts) {
  opts = opts || {};
  if (moveDrag || areaDraft || zoneResizeDrag) return;
  server = st;
  if (!Array.isArray(server.tasks)) server.tasks = [];
  usersById = new Map(st.users.map(function (u) { return [u.id, u]; }));
  if (selectedId && !st.items.some(function (i) { return i.id === selectedId; })) selectedId = null;
  if (selectedTaskId && !server.tasks.some(function (t) { return t.id === selectedTaskId; })) selectedTaskId = null;
  if (opts.resetTab) activeTab = isAdmin() ? 'queue' : 'all';
  ensureTab();
  updateMapViewUI();
  renderUserChrome();
  renderSidebar();
  syncToolButtons();
  updateOptionsBar();
  scheduleOverlay();
  reloadBaseMapIfNeeded();
}

/* ————————————————————— three.js 地图 & 相机 ————————————————————— */
let renderer = null, scene = null, camera = null;
let baseImage = null, baseTexture = null, loadedBaseMapKey = '';
let annotationCanvas = null, annotationCtx = null, annotationTexture = null, annotationPlane = null, shadowPlane = null;
let gridCanvas = null, gridCtx = null, gridTexture = null, gridMesh = null;
let raycaster = null, groundPlane = null, rayHit = null, camNdc = null;
let overlayDirty = true, rafId = 0, mapInitialized = false, mapInitPromise = null;
let panDrag = null, moveDrag = null, areaDraft = null, zoneResizeDrag = null;
const measureCtx = document.createElement('canvas').getContext('2d');
const BUILD = { padX: 24, padTop: 15, topRowH: 26, topGap: 5, nameLH: 41, nameGap: 4, useLH: 32, padBottom: 16, maxText: 292 };
const TOOL_META = {
  select: { title: '选择', hint: '点击图钉、道路或区域查看详情' },
  pan: { title: '平移', hint: '按住地图拖动；滚轮缩放' },
  building: { title: '规划建筑', hint: '在地图上点击，放置图钉、填写信息并选择图例类别' },
  road: { title: '规划道路', hint: '仅管理员：逐点点击画路线；双击或 Enter 完成' },
  zone: { title: '规划区域', hint: '仅管理员：逐点圈出区域；双击或 Enter 完成（至少 3 点）' },
  measure: { title: '测距', hint: '点击地图选起点，再点一次选终点，显示两点直线距离（格）；Esc 取消' },
  task: { title: '发布任务', hint: '管理员：在地图上点击任务位置，填写标题、报酬、说明与配图' }
};

const undoStack = [], redoStack = [];
let undoBusy = false;
function itemUndoLabel(item) { return TYPE_LABEL[item.type] + '「' + ((item.name && item.name.trim()) || ('未命名' + TYPE_LABEL[item.type])) + '」'; }
function updateUndoUI() {
  const u = byId('btnUndo'), r = byId('btnRedo'); if (!u || !r) return;
  u.disabled = !isAdmin() || undoBusy || !undoStack.length;
  r.disabled = !isAdmin() || undoBusy || !redoStack.length;
  u.title = undoStack.length ? ('撤销：' + undoStack[undoStack.length - 1].label + ' (Ctrl+Z)') : '撤销 (Ctrl+Z)';
  r.title = redoStack.length ? ('重做：' + redoStack[redoStack.length - 1].label + ' (Ctrl+Y)') : '重做 (Ctrl+Y)';
}
function clearUndoHistory() { undoStack.length = 0; redoStack.length = 0; updateUndoUI(); }
function pushUndo(cmd) {
  if (!isAdmin() || !cmd) return;
  undoStack.push(cmd); if (undoStack.length > 50) undoStack.shift();
  redoStack.length = 0; updateUndoUI();
}
function makeMoveUndoCommand(id, label, beforeGeo, afterGeo) {
  const apply = async function (geo) {
    const body = Array.isArray(geo.points) ? { points: geo.points } : { x: geo.x, y: geo.y };
    const st = await api('/items/' + encodeURIComponent(id), { method: 'PATCH', body: body });
    applyServerState(st);
  };
  return { label: '移动' + label, undo: function () { return apply(beforeGeo); }, redo: function () { return apply(afterGeo); } };
}
function makeEditUndoCommand(id, label, beforeFields, afterFields) {
  const apply = async function (fields) {
    const st = await api('/items/' + encodeURIComponent(id), { method: 'PATCH', body: fields });
    applyServerState(st);
  };
  return { label: '编辑' + label, undo: function () { return apply(beforeFields); }, redo: function () { return apply(afterFields); } };
}
function makeLegendUndoCommand(beforeEntries, afterEntries) {
  const apply = async function (entries) {
    const st = await api('/legend', { method: 'POST', body: { entries: entries } });
    applyServerState(st);
  };
  return { label: '修改图例名称', undo: function () { return apply(beforeEntries); }, redo: function () { return apply(afterEntries); } };
}
function makeCreateUndoCommand(snapshot, label) {
  const remove = async function () {
    const st = await api('/items/' + encodeURIComponent(snapshot.id), { method: 'DELETE' });
    applyServerState(st);
  };
  const restore = async function () {
    const st = await api('/items/' + encodeURIComponent(snapshot.id) + '/restore', { method: 'POST', body: { item: snapshot } });
    applyServerState(st);
  };
  return { label: '创建' + label, undo: remove, redo: restore };
}
function makeDeleteUndoCommand(snapshot, label) {
  const restore = async function () {
    const st = await api('/items/' + encodeURIComponent(snapshot.id) + '/restore', { method: 'POST', body: { item: snapshot } });
    applyServerState(st);
  };
  const remove = async function () {
    const st = await api('/items/' + encodeURIComponent(snapshot.id), { method: 'DELETE' });
    applyServerState(st);
  };
  return { label: '删除' + label, undo: restore, redo: remove };
}
function editUndoSnapshot(item) {
  const out = { name: item.name || '', purpose: item.purpose || '', categoryId: item.categoryId };
  if (item.type === 'building') {
    const ls = Number(item.labelScale); out.labelScale = Number.isFinite(ls) && ls > 0 ? ls : 1;
    out.labelSide = (item.labelSide === 'left' || item.labelSide === 'right') ? item.labelSide : 'auto';
  } else if (item.type === 'road') {
    const w = Number(item.width); out.width = Number.isFinite(w) && w > 0 ? w : 24;
  }
  return out;
}
async function undoLast() {
  if (!isAdmin() || undoBusy || actionBusy || moveDrag) return;
  const cmd = undoStack.pop(); if (!cmd) { showToast('没有可撤销的操作'); return; }
  undoBusy = true; updateUndoUI();
  try {
    await cmd.undo();
    redoStack.push(cmd);
    showToast('已撤销：' + cmd.label);
  } catch (err) {
    undoStack.push(cmd); handleApiError(err);
  } finally { undoBusy = false; updateUndoUI(); }
}
async function redoLast() {
  if (!isAdmin() || undoBusy || actionBusy || moveDrag) return;
  const cmd = redoStack.pop(); if (!cmd) { showToast('没有可重做的操作'); return; }
  undoBusy = true; updateUndoUI();
  try {
    await cmd.redo();
    undoStack.push(cmd);
    showToast('已重做：' + cmd.label);
  } catch (err) {
    redoStack.push(cmd); handleApiError(err);
  } finally { undoBusy = false; updateUndoUI(); }
}

function syncToolButtons() {
  const btns = document.querySelectorAll('.tool-btn');
  for (let i = 0; i < btns.length; i++) {
    const active = btns[i].dataset.tool === currentTool;
    btns[i].classList.toggle('is-active', active);
    btns[i].setAttribute('aria-pressed', active ? 'true' : 'false');
  }
}
function updateOptionsBar() {
  const meta = TOOL_META[currentTool] || TOOL_META.select;
  const t = byId('optTitle'), h = byId('optHint');
  if (t) t.textContent = meta.title;
  let hint = meta.hint;
  if (currentTool === 'select' && isGuest()) hint = '访客阅览模式：点击图钉、道路或区域查看详情 · 拖动空白处平移，滚轮缩放';
  else if (currentTool === 'select' && isAdmin()) hint = selectedResizableZone() ? '区域已选中：拖动四角或边中点调整大小，拖动内部移动位置 · Ctrl+Z 可撤销' : '点击图钉、道路或区域查看详情 · 拖动可移动位置';
  if (currentTool === 'building' && !isAdmin()) hint = '在地图上按住鼠标从一角拖到另一角，圈出大概位置；松开后填写名称并选择想成为的建筑类别';
  if (mapView === 'tasks' && currentTool === 'select') hint = isGuest() ? '访客阅览：点击任务标记查看悬赏详情 · 拖动空白处平移，滚轮缩放' : '点击任务标记或卡片查看悬赏详情 · 拖动空白处平移，滚轮缩放';
  if (currentTool === 'task') hint = '在地图上点击要发布任务的位置；随后填写标题、报酬、说明与配图 · Esc 取消';
  if (areaDraft) hint = '正在圈选大概位置：松开鼠标确认范围 · Esc 取消';
  if (currentTool === 'measure') {
    if (measureDraft) {
      const hb = measureDraft.hover || measureDraft.start;
      hint = '起点已选 · 当前直线距离 ' + fmtNum(blocksOf(Math.hypot(hb.x - measureDraft.start.x, hb.y - measureDraft.start.y)), 1) + ' 格 · 再点击地图确定终点 · Esc 取消';
    } else if (measureResult) {
      hint = '测距结果 ' + fmtNum(blocksOf(Math.hypot(measureResult.b.x - measureResult.a.x, measureResult.b.y - measureResult.a.y)), 1) + ' 格 · 点击地图可重新测距 · Esc 清除';
    }
  }
  const draftKind = roadDraft ? (roadDraft.kind || 'road') : '';
  if (roadDraft && currentTool === 'road') hint = '点击继续加点 · 双击或 Enter 完成 · Backspace 删上一点（至少 2 点）';
  else if (roadDraft && currentTool === 'zone') hint = '点击继续加边界点 · 双击或 Enter 完成 · Backspace 删上一点（至少 3 点）';
  if (h) h.textContent = hint;
  const show = !!(roadDraft && currentTool === draftKind && (currentTool === 'road' || (currentTool === 'zone' && isAdmin())));
  const d = byId('optDraft'); if (d) d.hidden = !show;
  if (show) { const b = byId('btnDraftDone'); if (b) b.disabled = roadDraft.points.length < (draftKind === 'zone' ? 3 : 2); }
}
function updateViewUI() {
  const z = byId('zoomReadTop'); if (z) z.textContent = Math.round(view.scale * 100) + '%';
  const g = byId('btnGrid'); if (g) g.setAttribute('aria-pressed', gridVisible ? 'true' : 'false');
  const t = byId('btnTilt'); if (t) t.setAttribute('aria-pressed', view.tiltTarget > 0.01 ? 'true' : 'false');
  const s = byId('scaleRead'); if (s) s.textContent = '1 格 ≈ ' + fmtNum(CAL.pxPerBlock, 2) + ' px';
}
function updateCoords(p) {
  const xEl = byId('coordX'), zEl = byId('coordZ');
  if (!xEl || !zEl) return;
  if (!p || p.x < 0 || p.x > MAP_W || p.y < 0 || p.y > MAP_H) { xEl.textContent = '—'; zEl.textContent = '—'; return; }
  const b = toBlock(p.x, p.y);
  xEl.textContent = String(Math.round(b.x)); zEl.textContent = String(Math.round(b.z));
}
function updateCursor(p) {
  const cv = byId('gl'); if (!cv) return;
  let c = 'default';
  if (zoneResizeDrag) c = zoneResizeCursor(zoneResizeDrag.handle);
  else if (spaceDown || (panDrag && panDrag.kind === 'pan') || moveDrag) c = 'grabbing';
  else if (currentTool === 'pan') c = 'grab';
  else if (currentTool === 'task' && isAdmin()) c = 'crosshair';
  else if (currentTool === 'building' || currentTool === 'measure' || (currentTool === 'road' && isAdmin()) || (currentTool === 'zone' && isAdmin())) c = 'crosshair';
  else if (currentTool === 'select') {
    if (mapView === 'tasks') c = (p && hitTestTask(p.x, p.y)) ? 'pointer' : 'grab';
    else {
      const zh = p ? zoneResizeHandleAt(p) : '';
      if (zh) c = zoneResizeCursor(zh);
      else c = (p && hitTestBuildingPhoto(p.x, p.y)) ? 'pointer' : ((p && hitTestAll(p.x, p.y)) ? (isAdmin() ? 'move' : 'pointer') : 'grab');
    }
  }
  cv.style.cursor = c;
}

/* ————————————————————— 几何 & 文字工具 ————————————————————— */
function distPointSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  if (dx === 0 && dy === 0) return Math.hypot(px - ax, py - ay);
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function distToPolyline(px, py, pts) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const d = distPointSeg(px, py, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
    if (d < best) best = d;
  }
  return best;
}
function polylineLength(pts) {
  let sum = 0;
  for (let i = 1; i < pts.length; i++) sum += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return sum;
}
function pointAlongPolyline(pts, t) {
  const total = polylineLength(pts);
  if (total <= 0) return { x: pts[0][0], y: pts[0][1], tx: 1, ty: 0 };
  let target = total * t;
  for (let i = 1; i < pts.length; i++) {
    const len = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (target <= len) {
      const k = target / len;
      return {
        x: pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k,
        y: pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k,
        tx: (pts[i][0] - pts[i - 1][0]) / len,
        ty: (pts[i][1] - pts[i - 1][1]) / len
      };
    }
    target -= len;
  }
  const n = pts.length;
  return { x: pts[n - 1][0], y: pts[n - 1][1], tx: 1, ty: 0 };
}
function pointInPolygon(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
    if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}
function polygonArea(pts) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s) / 2;
}
function polygonCenter(pts) {
  let f = 0, cx = 0, cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const cross = a[0] * b[1] - b[0] * a[1];
    f += cross; cx += (a[0] + b[0]) * cross; cy += (a[1] + b[1]) * cross;
  }
  if (Math.abs(f) < 1e-5) {
    let sx = 0, sy = 0; pts.forEach(function (q) { sx += q[0]; sy += q[1]; });
    return [sx / pts.length, sy / pts.length];
  }
  return [cx / (3 * f), cy / (3 * f)];
}
function wrapCanvasText(ctx, text, maxWidth, maxLines) {
  const CR = String.fromCharCode(13), LF = String.fromCharCode(10);
  const paras = String(text == null ? '' : text).split(CR).join('').split(LF);
  let lines = [];
  for (let p = 0; p < paras.length; p++) {
    const para = paras[p];
    if (para === '') { lines.push(''); continue; }
    let line = '';
    const chars = Array.from(para);
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      if (line.length === 0 && ch.trim() === '') continue;
      if (line.length > 0 && ctx.measureText(line + ch).width > maxWidth) {
        lines.push(line.trimEnd());
        line = ch.trim() === '' ? '' : ch;
      } else line += ch;
    }
    if (line.length > 0) lines.push(line.trimEnd());
  }
  if (!lines.length) lines.push('');
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (last.length > 0 && ctx.measureText(last + '…').width > maxWidth) last = last.slice(0, -1);
    kept[maxLines - 1] = last + '…';
    lines = kept;
  }
  return lines;
}
function fitText(ctx, text, maxWidth) {
  const s = String(text || '');
  if (ctx.measureText(s).width <= maxWidth) return s;
  let t = s;
  while (t.length > 0 && ctx.measureText(t + '…').width > maxWidth) t = t.slice(0, -1);
  return t + '…';
}
function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
function tracePolyline(ctx, pts) {
  ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
}

/* ————————————————————— 规划标注绘制 ————————————————————— */
function getBuildingLayout(item) {
  const ctx = measureCtx;
  const st = STATUS[item.status] || STATUS.pending;
  const cat = legendEntry(item.categoryId);
  const ls = clamp(Number(item.labelScale) || 1, 0.3, 2.0);
  const hidePill = item.status === 'imported';
  const name = String(item.name || '').trim() || '未命名建筑';
  const pRaw = String(item.purpose || '').trim();
  const purpose = pRaw || '用途待补充';
  ctx.font = '600 ' + (18 * ls) + 'px ' + FONT_SANS;
  const eye = '建筑';
  const eyeW = ctx.measureText(eye).width;
  const statusW = hidePill ? 0 : ctx.measureText(st.label).width;
  const pillW = hidePill ? 0 : Math.ceil(statusW) + 18 * ls;
  const topRowW = eyeW + (hidePill ? 0 : 12 * ls + pillW);

  ctx.font = '700 ' + (33 * ls) + 'px ' + FONT_SANS;
  const nameLines = wrapCanvasText(ctx, name, BUILD.maxText * ls, 2);
  const nameWidths = nameLines.map(function (s) { return ctx.measureText(s).width; });
  ctx.font = '400 ' + (24 * ls) + 'px ' + FONT_SANS;
  const purposeLines = wrapCanvasText(ctx, purpose, BUILD.maxText * ls, 2);
  const purposeWidths = purposeLines.map(function (s) { return ctx.measureText(s).width; });

  let maxLineW = 0;
  for (let i = 0; i < nameWidths.length; i++) maxLineW = Math.max(maxLineW, nameWidths[i]);
  for (let i = 0; i < purposeWidths.length; i++) maxLineW = Math.max(maxLineW, purposeWidths[i]);
  const contentW = Math.max(topRowW, Math.min(BUILD.maxText * ls, maxLineW));
  const cardW = Math.max(210 * ls, Math.ceil(contentW + BUILD.padX * ls * 2));
  const cardH = (BUILD.padTop + BUILD.topRowH + BUILD.topGap + nameLines.length * BUILD.nameLH + BUILD.nameGap +
    purposeLines.length * BUILD.useLH + BUILD.padBottom) * ls;

  let side = 1;
  let x = item.x + 40 * ls;
  if (item.labelSide === 'left' || item.labelSide === 'right') {
    side = item.labelSide === 'left' ? -1 : 1;
    if (side > 0) {
      x = item.x + 40 * ls;
      if (x + cardW > MAP_W - 12) x = MAP_W - 12 - cardW;
    } else {
      x = item.x - 40 * ls - cardW;
      if (x < 12) x = 12;
    }
    x = clamp(x, 12, MAP_W - 12 - cardW);
  } else if (x + cardW > MAP_W - 12) {
    side = -1; x = item.x - 40 * ls - cardW;
    if (x < 12) { x = clamp(item.x - cardW / 2, 12, MAP_W - 12 - cardW); side = 0; }
  }
  let y = Math.round(item.y - 38 * ls - cardH / 2);
  y = clamp(y, 12, MAP_H - 12 - cardH);
  x = Math.round(x);

  return {
    x: x, y: y, w: cardW, h: cardH, scale: ls, hidePill: hidePill,
    nameLines: nameLines, purposeLines: purposeLines, purposeEmpty: !pRaw,
    eye: eye, catName: cat.name, catColor: cat.color, pillW: pillW, statusW: statusW, statusLabel: st.label, statusColor: st.color, side: side,
    pinX: item.x, pinY: item.y - 38 * ls, pinR: 25 * ls, tipY: item.y
  };
}

function drawRangeEllipse(ctx, cx, cy, rx, ry, color, draft) {
  ctx.save();
  ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(color, draft ? 0.09 : 0.11); ctx.fill();
  ctx.setLineDash(draft ? [12, 8] : [10, 8]);
  ctx.strokeStyle = hexToRgba(color, draft ? 0.96 : 0.78);
  ctx.lineWidth = draft ? 2.8 : 2.2; ctx.stroke(); ctx.setLineDash([]);
  ctx.restore();
}
function drawBuildingAreaDraft(ctx) {
  if (!areaDraft) return;
  const dx = areaDraft.curX - areaDraft.startX, dy = areaDraft.curY - areaDraft.startY;
  const cx = (areaDraft.startX + areaDraft.curX) / 2, cy = (areaDraft.startY + areaDraft.curY) / 2;
  const rx = Math.max(18, Math.abs(dx) / 2), ry = Math.max(18, Math.abs(dy) / 2);
  drawRangeEllipse(ctx, cx, cy, rx, ry, '#f5efe0', true);
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, Math.max(3.5, Math.min(6, view.scale * 6)), 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(248,243,225,.95)'; ctx.fill(); ctx.strokeStyle = 'rgba(22,32,27,.8)'; ctx.lineWidth = 1.3; ctx.stroke(); ctx.restore();
}
function drawRangeStatusTag(ctx, cx, cy, rx, ry, text, color) {
  ctx.save(); ctx.font = '700 22px ' + FONT_SANS;
  const tw = ctx.measureText(text).width, w = Math.ceil(tw) + 30, h = 36;
  const x = clamp(cx, w / 2 + 10, MAP_W - w / 2 - 10);
  const y = clamp(cy - ry - 15 - h / 2, h / 2 + 10, MAP_H - h / 2 - 10);
  roundRectPath(ctx, x - w / 2, y - h / 2, w, h, 10);
  ctx.fillStyle = 'rgba(12,19,17,.90)'; ctx.fill();
  ctx.strokeStyle = hexToRgba(color, .78); ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = '#f8eedb'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, x, y + 1);
  ctx.restore();
}
function drawMeasureOverlay(ctx) {
  let a = null, b = null, live = false;
  if (measureDraft) { a = measureDraft.start; b = measureDraft.hover || measureDraft.start; live = true; }
  else if (measureResult) { a = measureResult.a; b = measureResult.b; live = false; }
  if (!a || !b) return;
  const dx = b.x - a.x, dy = b.y - a.y, distPx = Math.hypot(dx, dy);
  const dist = blocksOf(distPx);
  const lineColor = live ? 'rgba(255,216,130,.96)' : '#ffe6ad';
  ctx.save();
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
  ctx.strokeStyle = 'rgba(8,13,12,.78)'; ctx.lineWidth = 10; ctx.stroke();
  ctx.strokeStyle = lineColor; ctx.lineWidth = 4; if (live) ctx.setLineDash([16, 10]); ctx.stroke(); ctx.setLineDash([]);
  if (distPx > 4) {
    const nx = -dy / distPx, ny = dx / distPx;
    ctx.beginPath(); ctx.moveTo(b.x - nx * 20, b.y - ny * 20); ctx.lineTo(b.x + nx * 20, b.y + ny * 20);
    ctx.strokeStyle = 'rgba(8,13,12,.7)'; ctx.lineWidth = 8; ctx.stroke(); ctx.strokeStyle = lineColor; ctx.lineWidth = 3.5; ctx.stroke();
  }
  const ends = [a, b];
  for (let i = 0; i < ends.length; i++) {
    ctx.beginPath(); ctx.arc(ends[i].x, ends[i].y, i === 0 ? 9 : 8, 0, Math.PI * 2);
    ctx.fillStyle = i === 0 ? '#ffd477' : '#f8f3e5'; ctx.fill();
    ctx.strokeStyle = 'rgba(15,25,20,.92)'; ctx.lineWidth = 3; ctx.stroke();
  }
  const label = '测距 ' + fmtNum(dist, 1) + ' 格';
  ctx.font = '700 24px ' + FONT_SANS;
  const tw = ctx.measureText(label).width, w = Math.ceil(tw) + 34, h = 42;
  const lx = clamp((a.x + b.x) / 2, w / 2 + 12, MAP_W - w / 2 - 12);
  const ly = clamp((a.y + b.y) / 2 - 34, h / 2 + 12, MAP_H - h / 2 - 12);
  ctx.shadowColor = 'rgba(0,0,0,.4)'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 5;
  roundRectPath(ctx, lx - w / 2, ly - h / 2, w, h, 12);
  ctx.fillStyle = 'rgba(12,19,17,.93)'; ctx.fill();
  ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  ctx.strokeStyle = hexToRgba('#ffd477', .78); ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = '#ffe9b5'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, lx, ly + 1);
  ctx.restore();
}
function getBuildingPhotoRect(item) {
  if (!item || item.type !== 'building' || !item.image) return null;
  const L = getBuildingLayout(item);
  const size = Math.max(34, 38 * Math.min(1, Math.max(0.72, L.scale)));
  const gap = 9;
  let x = L.side < 0 ? L.x - gap - size : L.x + L.w + gap;
  x = clamp(x, 4, MAP_W - size - 4);
  const y = clamp(L.y + L.h / 2 - size / 2, 4, MAP_H - size - 4);
  return { x: x, y: y, w: size, h: size };
}
function drawBuildingPhotoBadge(ctx, item) {
  const r = getBuildingPhotoRect(item); if (!r) return;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 4;
  roundRectPath(ctx, r.x, r.y, r.w, r.h, 9); ctx.fillStyle = '#111c17'; ctx.fill();
  ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  ctx.strokeStyle = 'rgba(255,216,140,.92)'; ctx.lineWidth = 2; ctx.stroke();
  const pad = r.w * 0.24, ix = r.x + pad, iy = r.y + pad, iw = r.w - pad * 2, ih = r.h - pad * 2;
  ctx.strokeStyle = '#ffe3a1'; ctx.fillStyle = '#ffe3a1'; ctx.lineWidth = Math.max(1.6, r.w * 0.055); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  roundRectPath(ctx, ix, iy, iw, ih, 2); ctx.stroke();
  ctx.beginPath(); ctx.arc(ix + iw * 0.73, iy + ih * 0.28, iw * 0.085, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(ix + iw * 0.10, iy + ih * 0.83); ctx.lineTo(ix + iw * 0.38, iy + ih * 0.50); ctx.lineTo(ix + iw * 0.57, iy + ih * 0.69); ctx.lineTo(ix + iw * 0.69, iy + ih * 0.58); ctx.lineTo(ix + iw * 0.90, iy + ih * 0.83); ctx.stroke();
  ctx.restore();
}
function hitTestBuildingPhoto(px, py) {
  for (let i = server.items.length - 1; i >= 0; i--) {
    const item = server.items[i];
    const r = getBuildingPhotoRect(item);
    if (r && px >= r.x - 4 && px <= r.x + r.w + 4 && py >= r.y - 4 && py <= r.y + r.h + 4) return item;
  }
  return null;
}
function drawBuilding(ctx, item) {
  const L = getBuildingLayout(item);
  const st = STATUS[item.status] || STATUS.pending;
  const sc = st.color;
  const cat = legendEntry(item.categoryId);
  const cc = cat.color;
  const ls = L.scale;
  ctx.save();
  if (item.status !== 'completed' && item.range && Number(item.range.rx) > 0 && Number(item.range.ry) > 0) {
    const rrx = Number(item.range.rx), rry = Number(item.range.ry);
    drawRangeEllipse(ctx, item.x, item.y, rrx, rry, cc, false);
    const isConstruction = item.status === 'in_progress' || item.status === 'acceptance_pending';
    drawRangeStatusTag(ctx, item.x, item.y, rrx, rry, isConstruction ? '施工区域' : '规划范围', cc);
  }
  if (L.side !== 0) {
    const sx = L.side > 0 ? item.x + 24 * ls : item.x - 24 * ls;
    const ex = L.side > 0 ? L.x : L.x + L.w;
    const ey = clamp(L.pinY, L.y + 20 * ls, L.y + L.h - 20 * ls);
    ctx.beginPath(); ctx.moveTo(sx, L.pinY); ctx.lineTo(ex, ey);
    ctx.strokeStyle = hexToRgba(cc, .5); ctx.lineWidth = 2.2 * ls; ctx.stroke();
  }
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.48)'; ctx.shadowBlur = 24 * ls; ctx.shadowOffsetY = 8 * ls;
  roundRectPath(ctx, L.x, L.y, L.w, L.h, 16 * ls);
  ctx.fillStyle = item.status === 'rejected' ? 'rgba(21,16,14,0.94)' : 'rgba(13,21,18,0.95)'; ctx.fill();
  ctx.restore();
  ctx.save();
  roundRectPath(ctx, L.x, L.y, L.w, L.h, 16 * ls); ctx.clip();
  const g = ctx.createLinearGradient(0, L.y, 0, L.y + L.h);
  if (item.status === 'rejected') { g.addColorStop(0, 'rgba(39,28,24,.94)'); g.addColorStop(1, 'rgba(16,12,10,.96)'); }
  else { g.addColorStop(0, 'rgba(30,45,38,.95)'); g.addColorStop(1, 'rgba(12,19,17,.97)'); }
  ctx.fillStyle = g; ctx.fillRect(L.x, L.y, L.w, L.h);
  ctx.fillStyle = hexToRgba(cc, .9); ctx.fillRect(L.x, L.y, 4.5 * ls, L.h);
  ctx.restore();

  roundRectPath(ctx, L.x, L.y, L.w, L.h, 16 * ls);
  if (item.status === 'pending') { ctx.setLineDash([9 * ls, 6 * ls]); ctx.strokeStyle = hexToRgba(cc, .55); }
  else if (item.status === 'rejected') ctx.strokeStyle = hexToRgba(sc, .52);
  else ctx.strokeStyle = hexToRgba(cc, .42);
  ctx.lineWidth = 1.7 * ls; ctx.stroke(); ctx.setLineDash([]);

  ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  let ty = L.y + BUILD.padTop * ls;
  ctx.font = '600 ' + (18 * ls) + 'px ' + FONT_SANS; ctx.fillStyle = cc;
  ctx.fillText(L.eye, L.x + 24 * ls, ty + 2 * ls);
  if (!L.hidePill) {
    const pillX = L.x + L.w - 24 * ls - L.pillW;
    roundRectPath(ctx, pillX, ty, L.pillW, 26 * ls, 8 * ls);
    ctx.fillStyle = hexToRgba(sc, .16); ctx.fill();
    ctx.strokeStyle = hexToRgba(sc, .55); ctx.lineWidth = 1.4 * ls; ctx.stroke();
    ctx.font = '600 ' + (18 * ls) + 'px ' + FONT_SANS; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = sc;
    ctx.fillText(L.statusLabel, pillX + L.pillW / 2, ty + 14 * ls);
  }

  ty += (BUILD.topRowH + BUILD.topGap) * ls;
  ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.font = '700 ' + (33 * ls) + 'px ' + FONT_SANS; ctx.fillStyle = item.status === 'rejected' ? '#e7dcd2' : '#f8f2e2';
  for (let i = 0; i < L.nameLines.length; i++) { ctx.fillText(L.nameLines[i], L.x + 24 * ls, ty); ty += BUILD.nameLH * ls; }
  ty += BUILD.nameGap * ls;
  ctx.font = '400 ' + (24 * ls) + 'px ' + FONT_SANS; ctx.fillStyle = L.purposeEmpty ? 'rgba(237,230,211,.42)' : '#e1dac5';
  for (let i = 0; i < L.purposeLines.length; i++) { ctx.fillText(L.purposeLines[i], L.x + 24 * ls, ty); ty += BUILD.useLH * ls; }

  const px = item.x, py = L.pinY;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 18 * ls; ctx.shadowOffsetY = 5 * ls;
  ctx.beginPath();
  ctx.arc(px, py, L.pinR, Math.PI * 0.75, Math.PI * 2.25, false);
  ctx.lineTo(px, item.y); ctx.closePath();
  ctx.fillStyle = cc; ctx.fill();
  ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  ctx.strokeStyle = 'rgba(11,18,15,.92)'; ctx.lineWidth = 4.3 * ls; ctx.lineJoin = 'round'; ctx.stroke();
  drawLegendGlyph(ctx, cat.id, px, py, 28 * ls, 'rgba(20,33,26,.95)', 1.9 * ls);
  if (!L.hidePill) {
    ctx.beginPath(); ctx.arc(px + 15.5 * ls, py - 15.5 * ls, 5.6 * ls, 0, Math.PI * 2);
    ctx.fillStyle = sc; ctx.fill(); ctx.strokeStyle = 'rgba(10,16,13,.9)'; ctx.lineWidth = 1.8 * ls; ctx.stroke();
  }
  ctx.restore();
  ctx.restore();
  drawBuildingPhotoBadge(ctx, item);
}



function drawRoadLabel(ctx, item) {
  const st = STATUS[item.status] || STATUS.pending;
  const cc = legendEntry(item.categoryId).color;
  if (!item.points || item.points.length < 2) return;
  if (!item.name || !String(item.name).trim()) return;
  ctx.save();
  ctx.font = '600 21px ' + FONT_SANS;
  const nameText = fitText(ctx, item.name || '未命名道路', 170);
  const nameW = ctx.measureText(nameText).width;
  ctx.font = '600 18px ' + FONT_SANS;
  const stW = ctx.measureText(st.label).width;
  const w = Math.ceil(nameW + 12 + stW + 24), h = 36;
  const p = pointAlongPolyline(item.points, 0.5);
  let nx = -p.ty, ny = p.tx; if (ny > 0) { nx = -nx; ny = -ny; }
  const off = (item.width || 24) / 2 + 18 + h / 2;
  let cx = clamp(p.x + nx * off, w / 2 + 10, MAP_W - w / 2 - 10);
  let cy = clamp(p.y + ny * off, h / 2 + 10, MAP_H - h / 2 - 10);
  roundRectPath(ctx, cx - w / 2, cy - h / 2, w, h, 10);
  ctx.fillStyle = 'rgba(12,19,17,.88)'; ctx.fill();
  ctx.strokeStyle = hexToRgba(cc, .6); ctx.lineWidth = 1.6; ctx.stroke();
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.font = '600 21px ' + FONT_SANS; ctx.fillStyle = '#f5efde';
  ctx.fillText(nameText, cx - w / 2 + 12, cy + 1);
  ctx.font = '600 18px ' + FONT_SANS; ctx.fillStyle = st.color;
  ctx.fillText(st.label, cx - w / 2 + 12 + nameW + 12, cy + 1);
  ctx.restore();
}

function drawRoad(ctx, item) {
  if (!item.points || item.points.length < 2) return;
  const w = item.width || 24;
  const cc = legendEntry(item.categoryId).color;
  ctx.save();
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  tracePolyline(ctx, item.points);
  if (item.status === 'pending' || item.status === 'rejected') {
    ctx.setLineDash([Math.max(14, w * 0.85), Math.max(9, w * 0.55)]);
    ctx.strokeStyle = 'rgba(8,13,12,.58)'; ctx.lineWidth = w + 7; ctx.stroke();
    ctx.strokeStyle = hexToRgba(cc, item.status === 'rejected' ? .7 : .96);
    ctx.lineWidth = w; ctx.stroke();
    ctx.setLineDash([]);
  } else {
    ctx.strokeStyle = 'rgba(8,13,12,.62)'; ctx.lineWidth = w + 8; ctx.stroke();
    ctx.strokeStyle = cc; ctx.lineWidth = w; ctx.stroke();
    ctx.setLineDash([Math.max(8, w * 0.62), Math.max(8, w * 0.62)]);
    ctx.lineWidth = Math.max(2, w * 0.11); ctx.strokeStyle = 'rgba(14,23,18,.55)'; ctx.stroke(); ctx.setLineDash([]);
  }
  ctx.restore();
  drawRoadLabel(ctx, item);
}

function drawDraftRoad(ctx) {
  if (!roadDraft) return;
  const pts = roadDraft.points;
  if (!pts.length) return;
  const kind = roadDraft.kind || 'road';
  const all = roadDraft.hover ? pts.concat([[roadDraft.hover.x, roadDraft.hover.y]]) : pts;
  ctx.save();
  if (kind === 'zone') {
    if (all.length >= 3) {
      tracePolyline(ctx, all); ctx.closePath();
      ctx.fillStyle = 'rgba(241,180,83,.14)'; ctx.fill();
      ctx.strokeStyle = 'rgba(255,229,163,.94)'; ctx.lineWidth = 2.8; ctx.lineJoin = 'round';
      ctx.setLineDash([12, 8]); ctx.stroke(); ctx.setLineDash([]);
      if (pts.length >= 2) {
        ctx.beginPath(); ctx.moveTo(pts[pts.length - 1][0], pts[pts.length - 1][1]); ctx.lineTo(pts[0][0], pts[0][1]);
        ctx.strokeStyle = 'rgba(255,229,163,.45)'; ctx.lineWidth = 1.9; ctx.setLineDash([8, 8]); ctx.stroke(); ctx.setLineDash([]);
      }
    } else if (all.length === 2) {
      ctx.beginPath(); ctx.moveTo(all[0][0], all[0][1]); ctx.lineTo(all[1][0], all[1][1]);
      ctx.strokeStyle = 'rgba(255,229,163,.9)'; ctx.lineWidth = 2.8; ctx.setLineDash([12, 8]); ctx.stroke(); ctx.setLineDash([]);
    }
  } else if (all.length >= 2) {
    tracePolyline(ctx, all);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.setLineDash([14, 10]);
    ctx.strokeStyle = 'rgba(8,13,12,.55)'; ctx.lineWidth = 31; ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 23; ctx.stroke();
    ctx.setLineDash([]);
  }
  const vr = Math.max(5, 5.8 / Math.max(0.02, view.scale));
  for (let i = 0; i < pts.length; i++) {
    ctx.beginPath(); ctx.arc(pts[i][0], pts[i][1], vr, 0, Math.PI * 2);
    ctx.fillStyle = kind === 'zone' ? '#f1b453' : '#f9f5e8'; ctx.fill();
    ctx.strokeStyle = 'rgba(20,33,25,.9)'; ctx.lineWidth = 2; ctx.stroke();
  }
  ctx.restore();
}

function drawZone(ctx, item) {
  if (!item.points || item.points.length < 3) return;
  const cat = legendEntry(item.categoryId);
  const color = cat.color;
  ctx.save();
  tracePolyline(ctx, item.points); ctx.closePath();
  ctx.fillStyle = hexToRgba(color, .13); ctx.fill();
  ctx.save(); ctx.clip();
  ctx.strokeStyle = hexToRgba(color, .17); ctx.lineWidth = 2.2; ctx.beginPath();
  for (let d = -MAP_H; d < MAP_W + MAP_H; d += 38) { ctx.moveTo(d, 0); ctx.lineTo(d + MAP_H, MAP_H); }
  ctx.stroke(); ctx.restore();
  tracePolyline(ctx, item.points); ctx.closePath();
  ctx.lineJoin = 'round'; ctx.lineWidth = 3.4; ctx.strokeStyle = hexToRgba(color, .82);
  if (item.status === 'pending' || item.status === 'rejected') ctx.setLineDash([14, 9]);
  ctx.stroke(); ctx.setLineDash([]);
  ctx.restore();

  const name = String(item.name || '').trim();
  if (!name) return;
  ctx.save();
  ctx.font = '700 26px ' + FONT_SANS;
  const lines = wrapCanvasText(ctx, name, 260, 2);
  let mw = 0;
  for (let i = 0; i < lines.length; i++) mw = Math.max(mw, ctx.measureText(lines[i]).width);
  const w = Math.ceil(mw) + 36, h = lines.length * 33 + 20;
  let c = polygonCenter(item.points);
  if (!pointInPolygon(c[0], c[1], item.points)) { let sx = 0, sy = 0; item.points.forEach(function (q) { sx += q[0]; sy += q[1]; }); c = [sx / item.points.length, sy / item.points.length]; }
  const x = clamp(c[0] - w / 2, 10, MAP_W - 10 - w);
  const y = clamp(c[1] - h / 2, 10, MAP_H - 10 - h);
  ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 5;
  roundRectPath(ctx, x, y, w, h, 12);
  ctx.fillStyle = 'rgba(12,19,17,.86)'; ctx.fill();
  ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  ctx.strokeStyle = hexToRgba(color, .62); ctx.lineWidth = 1.8; ctx.stroke();
  ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillStyle = '#f4eedc';
  for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], x + w / 2, y + 10 + i * 33);
  ctx.restore();
}

const ZONE_HANDLE_ORDER = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
function zoneBounds(points) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < points.length; i++) { const q = points[i]; if (!q) continue; const x = Number(q[0]), y = Number(q[1]); if (!Number.isFinite(x) || !Number.isFinite(y)) continue; minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  return { minX: minX, minY: minY, maxX: maxX, maxY: maxY, w: maxX - minX, h: maxY - minY };
}
function zoneResizeHandles(item) {
  const b = zoneBounds(item.points); const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
  return { bbox: b, nw: [b.minX, b.minY], n: [cx, b.minY], ne: [b.maxX, b.minY], e: [b.maxX, cy], se: [b.maxX, b.maxY], s: [cx, b.maxY], sw: [b.minX, b.maxY], w: [b.minX, cy] };
}
function selectedResizableZone() {
  if (!isAdmin() || !selectedId) return null;
  const it = itemById(selectedId);
  return it && it.type === 'zone' && it.points && it.points.length >= 3 ? it : null;
}
function zoneResizeHandleAt(p) {
  const it = selectedResizableZone(); if (!it || !p) return '';
  const hs = zoneResizeHandles(it); const r = Math.max(8, 13 / Math.max(0.08, view.scale));
  let best = '', bestD = Infinity;
  for (let i = 0; i < ZONE_HANDLE_ORDER.length; i++) { const k = ZONE_HANDLE_ORDER[i]; const h = hs[k]; const d = Math.hypot(p.x - h[0], p.y - h[1]); if (d <= r && d < bestD) { best = k; bestD = d; } }
  return best;
}
function zoneResizeCursor(handle) {
  if (handle === 'nw' || handle === 'se') return 'nwse-resize';
  if (handle === 'ne' || handle === 'sw') return 'nesw-resize';
  if (handle === 'n' || handle === 's') return 'ns-resize';
  if (handle === 'e' || handle === 'w') return 'ew-resize';
  return 'default';
}
function drawZoneResizeHandles(ctx, item) {
  const hs = zoneResizeHandles(item), b = hs.bbox; if (!(b.w > 0) || !(b.h > 0)) return;
  const inv = 1 / Math.max(0.08, view.scale);
  ctx.save();
  ctx.setLineDash([7, 6]); ctx.strokeStyle = 'rgba(255,224,148,.58)'; ctx.lineWidth = Math.max(1.4, 1.5 * inv);
  ctx.strokeRect(b.minX, b.minY, b.w, b.h); ctx.setLineDash([]);
  for (let i = 0; i < ZONE_HANDLE_ORDER.length; i++) {
    const k = ZONE_HANDLE_ORDER[i], h = hs[k]; const corner = k.length === 2;
    const r = corner ? Math.max(5.2, 6.6 * inv) : Math.max(4.2, 5.4 * inv);
    ctx.beginPath(); ctx.arc(h[0], h[1], r, 0, Math.PI * 2);
    ctx.fillStyle = corner ? '#ffd16e' : '#fff3d4'; ctx.fill();
    ctx.strokeStyle = 'rgba(20,30,24,.95)'; ctx.lineWidth = Math.max(1.6, 2.1 * inv); ctx.stroke();
  }
  ctx.restore();
}
function drawBriefcaseGlyph(ctx, cx, cy, size, color, lineWidth) {
  const s = size / 24;
  ctx.save();
  ctx.translate(cx, cy); ctx.scale(s, s); ctx.translate(-12, -12);
  ctx.strokeStyle = color; ctx.lineWidth = lineWidth * 24 / size; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  roundRectPath(ctx, 3.4, 7.2, 17.2, 11.8, 2.6); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(8.6, 7.2); ctx.lineTo(8.6, 5.4); ctx.quadraticCurveTo(8.6, 4.2, 9.8, 4.2); ctx.lineTo(14.2, 4.2); ctx.quadraticCurveTo(15.4, 4.2, 15.4, 5.4); ctx.lineTo(15.4, 7.2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(3.8, 12.2); ctx.lineTo(20.2, 12.2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(9.8, 12.2); ctx.lineTo(9.8, 14.8); ctx.lineTo(14.2, 14.8); ctx.lineTo(14.2, 12.2); ctx.stroke();
  ctx.restore();
}
function getTaskLayout(task) {
  const ctx = measureCtx;
  const title = String(task.title || '').trim() || '未命名任务';
  const reward = String(task.reward || '').trim() || '面议';
  ctx.font = '700 22px ' + FONT_SANS;
  const titleLines = wrapCanvasText(ctx, title, 250, 2);
  ctx.font = '600 21px ' + FONT_SANS;
  const rewardText = fitText(ctx, reward, 208);
  const cardW = 278;
  const titleLH = 28, rewardH = 30;
  const cardH = 11 + 18 + 7 + titleLines.length * titleLH + 9 + rewardH + 12;
  const pinR = 23, pinY = task.y - 30;
  let side = 1, x = task.x + 36;
  if (x + cardW > MAP_W - 10) {
    side = -1; x = task.x - 36 - cardW;
    if (x < 10) { x = clamp(task.x - cardW / 2, 10, MAP_W - 10 - cardW); side = 0; }
  }
  let y = Math.round(pinY - cardH / 2);
  y = clamp(y, 10, MAP_H - 10 - cardH);
  return { x: Math.round(x), y: y, w: cardW, h: cardH, side: side, pinX: task.x, pinY: pinY, pinR: pinR, tipY: task.y, titleLines: titleLines, rewardText: rewardText, hasImage: !!(task.image && task.image.file), claimed: !!task.claimedBy, selected: selectedTaskId === task.id };
}
function drawTask(ctx, task) {
  const L = getTaskLayout(task);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.52)'; ctx.shadowBlur = 22; ctx.shadowOffsetY = 7;
  roundRectPath(ctx, L.x, L.y, L.w, L.h, 15); ctx.fillStyle = 'rgba(12,20,17,.96)'; ctx.fill();
  ctx.restore();
  ctx.save();
  roundRectPath(ctx, L.x, L.y, L.w, L.h, 15); ctx.clip();
  const g = ctx.createLinearGradient(0, L.y, 0, L.y + L.h);
  g.addColorStop(0, 'rgba(47,41,24,.97)'); g.addColorStop(0.55, 'rgba(22,29,22,.97)'); g.addColorStop(1, 'rgba(13,21,18,.98)');
  ctx.fillStyle = g; ctx.fillRect(L.x, L.y, L.w, L.h);
  ctx.fillStyle = '#eab04d'; ctx.fillRect(L.x, L.y, 4, L.h);
  ctx.restore();
  roundRectPath(ctx, L.x, L.y, L.w, L.h, 15);
  ctx.strokeStyle = L.selected ? 'rgba(255,222,152,.96)' : 'rgba(234,176,77,.58)';
  ctx.lineWidth = L.selected ? 2.4 : 1.7; ctx.stroke();

  const tx = L.x + 18; let ty = L.y + 11;
  ctx.save();
  ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillStyle = '#eab04d'; ctx.beginPath(); ctx.arc(tx + 4, ty + 8, 3.1, 0, Math.PI * 2); ctx.fill();
  ctx.font = '600 15px ' + FONT_SANS; ctx.fillStyle = '#e9bd79'; ctx.fillText('悬赏任务', tx + 13, ty - 1);
  if (L.claimed) {
    ctx.textAlign = 'right'; ctx.font = '600 13px ' + FONT_SANS; ctx.fillStyle = '#a9dfbb';
    ctx.fillText('已接取', L.x + L.w - 16, ty - 1); ctx.textAlign = 'left';
  } else if (L.hasImage) {
    ctx.textAlign = 'right'; ctx.font = '500 13px ' + FONT_SANS; ctx.fillStyle = 'rgba(240,225,194,.52)';
    ctx.fillText('含配图', L.x + L.w - 16, ty); ctx.textAlign = 'left';
  }
  ty += 26;
  ctx.font = '700 22px ' + FONT_SANS; ctx.fillStyle = '#f9f2e1';
  for (let i = 0; i < L.titleLines.length; i++) { ctx.fillText(L.titleLines[i], tx, ty); ty += 28; }
  ty += 8;
  ctx.font = '500 15px ' + FONT_SANS; const labW = ctx.measureText('报酬').width;
  ctx.font = '600 21px ' + FONT_SANS; const rw = ctx.measureText(L.rewardText).width;
  const pillW = Math.min(L.w - 36, labW + 8 + rw + 22);
  roundRectPath(ctx, tx, ty, pillW, 30, 8); ctx.fillStyle = 'rgba(234,176,77,.17)'; ctx.fill();
  ctx.strokeStyle = 'rgba(234,176,77,.32)'; ctx.lineWidth = 1.2; ctx.stroke();
  ctx.textBaseline = 'middle';
  ctx.font = '500 15px ' + FONT_SANS; ctx.fillStyle = 'rgba(243,216,171,.76)'; ctx.fillText('报酬', tx + 10, ty + 16);
  ctx.font = '600 21px ' + FONT_SANS; ctx.fillStyle = '#ffd98f'; ctx.fillText(L.rewardText, tx + 10 + labW + 8, ty + 16);
  ctx.restore();

  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.52)'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 5;
  ctx.beginPath(); ctx.arc(L.pinX, L.pinY, L.pinR, Math.PI * 0.75, Math.PI * 2.25, false); ctx.lineTo(L.pinX, L.tipY); ctx.closePath();
  ctx.fillStyle = '#eab04d'; ctx.fill();
  ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  ctx.strokeStyle = 'rgba(15,24,19,.94)'; ctx.lineWidth = 4.2; ctx.lineJoin = 'round'; ctx.stroke();
  drawBriefcaseGlyph(ctx, L.pinX, L.pinY, L.pinR * 1.18, 'rgba(25,36,27,.95)', 1.95);
  ctx.restore();
  if (L.selected) {
    ctx.save();
    ctx.setLineDash([10, 7]); ctx.strokeStyle = 'rgba(255,228,168,.92)'; ctx.lineWidth = 2.6;
    roundRectPath(ctx, L.x - 6, L.y - 6, L.w + 12, L.h + 12, 19); ctx.stroke(); ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(L.pinX, L.pinY, L.pinR + 7, 0, Math.PI * 2); ctx.strokeStyle = 'rgba(255,235,190,.78)'; ctx.lineWidth = 2.4; ctx.stroke();
    ctx.restore();
  }
}
function hitTestTask(px, py) {
  const tasks = server.tasks || [];
  for (let i = tasks.length - 1; i >= 0; i--) {
    const t = tasks[i]; const L = getTaskLayout(t);
    if (px >= L.x - 4 && px <= L.x + L.w + 4 && py >= L.y - 4 && py <= L.y + L.h + 4) return t;
    if (Math.hypot(px - L.pinX, py - L.pinY) <= L.pinR + 9) return t;
    if (px >= L.pinX - 8 && px <= L.pinX + 8 && py >= L.pinY && py <= L.tipY + 6) return t;
  }
  return null;
}
function drawOverlay(ctx) {
  if (mapView === 'tasks') {
    const tasks = server.tasks || [];
    for (let i = 0; i < tasks.length; i++) drawTask(ctx, tasks[i]);
    if (measureDraft || measureResult) drawMeasureOverlay(ctx);
    return;
  }
  for (let i = 0; i < server.items.length; i++) {
    const it = server.items[i];
    if (it.type === 'zone') drawZone(ctx, it);
  }
  for (let i = 0; i < server.items.length; i++) {
    const it = server.items[i];
    if (it.type === 'road') drawRoad(ctx, it);
  }
  for (let i = 0; i < server.items.length; i++) {
    const it = server.items[i];
    if (it.type === 'building') drawBuilding(ctx, it);
  }
  if (areaDraft) drawBuildingAreaDraft(ctx);
  if (selectedId) {
    const sel = itemById(selectedId);
    if (sel) {
      ctx.save();
      if (sel.type === 'building') {
        const L = getBuildingLayout(sel);
        ctx.setLineDash([11, 8]); ctx.strokeStyle = 'rgba(255,255,255,.84)'; ctx.lineWidth = 2.6;
        roundRectPath(ctx, L.x - 6, L.y - 6, L.w + 12, L.h + 12, 21); ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath(); ctx.arc(sel.x, L.pinY, L.pinR + 7, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,255,255,.65)'; ctx.lineWidth = 2.4; ctx.stroke();
      } else if (sel.type === 'zone') {
        tracePolyline(ctx, sel.points); ctx.closePath();
        ctx.setLineDash([12, 8]); ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(255,240,193,.92)'; ctx.lineWidth = 3.6; ctx.stroke(); ctx.setLineDash([]);
        if (isAdmin()) drawZoneResizeHandles(ctx, sel);
      } else {
        tracePolyline(ctx, sel.points);
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(255,225,158,.55)'; ctx.lineWidth = (sel.width || 24) + 12; ctx.stroke();
      }
      ctx.restore();
    }
  }
  drawDraftRoad(ctx);
  drawMeasureOverlay(ctx);
}

function hitTestBuilding(item, px, py) {
  const L = getBuildingLayout(item);
  if (px >= L.x - 5 && px <= L.x + L.w + 5 && py >= L.y - 5 && py <= L.y + L.h + 5) return true;
  if (Math.hypot(px - item.x, py - L.pinY) < L.pinR + 10) return true;
  return px >= item.x - (L.pinR + 4) && px <= item.x + (L.pinR + 4) && py >= L.pinY - L.pinR - 4 && py <= item.y + 4;
}
function hitTestRoad(item, px, py) {
  return distToPolyline(px, py, item.points) <= (item.width || 24) / 2 + 9;
}
function hitTestZone(item, px, py) {
  if (pointInPolygon(px, py, item.points)) return true;
  return distToPolyline(px, py, item.points.concat([item.points[0]])) <= 10;
}
function hitTestAll(px, py) {
  for (let i = server.items.length - 1; i >= 0; i--) {
    const it = server.items[i];
    if (it.type === 'building' && hitTestBuilding(it, px, py)) return it;
  }
  for (let i = server.items.length - 1; i >= 0; i--) {
    const it = server.items[i];
    if (it.type === 'road' && hitTestRoad(it, px, py)) return it;
  }
  for (let i = server.items.length - 1; i >= 0; i--) {
    const it = server.items[i];
    if (it.type === 'zone' && hitTestZone(it, px, py)) return it;
  }
  return null;
}

/* ————————————————————— 相机 & 渲染循环 ————————————————————— */
function syncCamera() {
  if (!camera) return;
  const st = byId('stage');
  const w = Math.max(1, st.clientWidth), h = Math.max(1, st.clientHeight);
  camera.left = -w / 2; camera.right = w / 2; camera.top = h / 2; camera.bottom = -h / 2;
  camera.zoom = view.scale;
  camera.updateProjectionMatrix();
  const c = Math.cos(view.tilt), s = Math.sin(view.tilt);
  const tx = view.cx - MAP_W / 2, tz = view.cy - MAP_H / 2;
  camera.position.set(tx, CAM_DIST * c, tz + CAM_DIST * s);
  camera.up.set(0, s, -c);
  camera.lookAt(tx, 0, tz);
  camera.updateMatrixWorld(true);
}
function screenToMap(clientX, clientY) {
  if (!camera || !raycaster) return null;
  const r = byId('gl').getBoundingClientRect();
  const nx = ((clientX - r.left) / r.width) * 2 - 1;
  const ny = -(((clientY - r.top) / r.height) * 2 - 1);
  camNdc.set(nx, ny);
  raycaster.setFromCamera(camNdc, camera);
  if (!raycaster.ray.intersectPlane(groundPlane, rayHit)) return null;
  return { x: rayHit.x + MAP_W / 2, y: rayHit.z + MAP_H / 2 };
}
function mapToClient(px, py) {
  if (!camera) return null;
  const v = new THREE.Vector3(px - MAP_W / 2, 0, py - MAP_H / 2).project(camera);
  const r = byId('gl').getBoundingClientRect();
  return { x: r.left + (v.x * 0.5 + 0.5) * r.width, y: r.top + (-v.y * 0.5 + 0.5) * r.height };
}
function zoomAt(clientX, clientY, factor) {
  if (!camera) return;
  const before = screenToMap(clientX, clientY);
  const ns = clamp(view.scale * factor, MIN_SCALE, MAX_SCALE);
  if (Math.abs(ns - view.scale) < 1e-6) return;
  view.scale = ns; syncCamera();
  const after = screenToMap(clientX, clientY);
  if (before && after) {
    view.cx = clamp(view.cx + before.x - after.x, 0, MAP_W);
    view.cy = clamp(view.cy + before.y - after.y, 0, MAP_H);
    syncCamera();
  }
  updateViewUI(); scheduleRender();
}
function zoomCenter(factor) {
  const r = byId('gl').getBoundingClientRect();
  zoomAt(r.left + r.width / 2, r.top + r.height / 2, factor);
}
function fitBounds(bounds, pad) {
  const st = byId('stage');
  const w = st.clientWidth, h = st.clientHeight;
  if (!w || !h) return;
  const p = pad == null ? 42 : pad;
  const s = Math.min((w - 2 * p) / bounds.w, (h - 2 * p) / bounds.h);
  view.scale = clamp(s, MIN_SCALE, MAX_SCALE);
  view.cx = bounds.x + bounds.w / 2;
  view.cy = bounds.y + bounds.h / 2;
  view.tilt = 0; view.tiltTarget = 0;
  syncCamera(); updateViewUI(); scheduleRender();
}
function fitFocus() { fitBounds(FOCUS_BOUNDS, 46); }
function fitAll() { fitBounds({ x: 0, y: 0, w: MAP_W, h: MAP_H }, 30); }
function toggleGrid() {
  gridVisible = !gridVisible;
  if (gridMesh) gridMesh.visible = gridVisible;
  updateViewUI(); scheduleRender();
}
function toggleTilt() {
  view.tiltTarget = view.tiltTarget > 0.01 ? 0 : 0.80;
  updateViewUI(); scheduleRender();
}

function drawGridTexture() {
  if (!gridCtx) return;
  gridCtx.clearRect(0, 0, MAP_W, MAP_H);
  const leftX = CAL.centerX + (0 - MAP_W / 2) / CAL.pxPerBlock;
  const rightX = CAL.centerX + (MAP_W - MAP_W / 2) / CAL.pxPerBlock;
  const topZ = CAL.centerZ + (0 - MAP_H / 2) / CAL.pxPerBlock;
  const bottomZ = CAL.centerZ + (MAP_H - MAP_H / 2) / CAL.pxPerBlock;
  const step = 16;
  const startX = Math.ceil(leftX / step) * step;
  for (let bx = startX; bx <= rightX; bx += step) {
    const px = Math.round(MAP_W / 2 + (bx - CAL.centerX) * CAL.pxPerBlock) + 0.5;
    if (px < 0 || px > MAP_W) continue;
    const major = Math.abs(bx) % 64 === 0;
    gridCtx.beginPath(); gridCtx.moveTo(px, 0); gridCtx.lineTo(px, MAP_H);
    gridCtx.strokeStyle = major ? 'rgba(255,239,200,0.22)' : 'rgba(255,255,255,0.095)';
    gridCtx.lineWidth = major ? 1.4 : 1; gridCtx.stroke();
  }
  const startZ = Math.ceil(topZ / step) * step;
  for (let bz = startZ; bz <= bottomZ; bz += step) {
    const py = Math.round(MAP_H / 2 + (bz - CAL.centerZ) * CAL.pxPerBlock) + 0.5;
    if (py < 0 || py > MAP_H) continue;
    const major = Math.abs(bz) % 64 === 0;
    gridCtx.beginPath(); gridCtx.moveTo(0, py); gridCtx.lineTo(MAP_W, py);
    gridCtx.strokeStyle = major ? 'rgba(255,239,200,0.22)' : 'rgba(255,255,255,0.095)';
    gridCtx.lineWidth = major ? 1.4 : 1; gridCtx.stroke();
  }
  if (gridTexture) gridTexture.needsUpdate = true;
}

function initThree() {
  renderer = new THREE.WebGLRenderer({ canvas: byId('gl'), antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  if ('outputEncoding' in renderer && THREE.sRGBEncoding != null) renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.setClearColor(0x000000, 0);
  scene = new THREE.Scene();
  camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 30000);
  raycaster = new THREE.Raycaster();
  groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  rayHit = new THREE.Vector3(); camNdc = new THREE.Vector2();

  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1);
  baseTexture = new THREE.Texture(baseImage);
  baseTexture.needsUpdate = true;
  if (THREE.sRGBEncoding != null) baseTexture.encoding = THREE.sRGBEncoding;
  baseTexture.anisotropy = maxAniso;
  baseTexture.minFilter = THREE.LinearMipmapLinearFilter; baseTexture.magFilter = THREE.LinearFilter; baseTexture.generateMipmaps = true;

  const planeGeo = new THREE.PlaneGeometry(MAP_W, MAP_H);
  const mapMesh = new THREE.Mesh(planeGeo, new THREE.MeshBasicMaterial({ map: baseTexture }));
  mapMesh.rotation.x = -Math.PI / 2; mapMesh.position.y = 0.03; mapMesh.renderOrder = 1; scene.add(mapMesh);

  const slab = new THREE.Mesh(new THREE.BoxGeometry(MAP_W + 26, 28, MAP_H + 26), new THREE.MeshLambertMaterial({ color: 0x203c31 }));
  slab.position.y = -14.5; scene.add(slab);
  scene.add(new THREE.AmbientLight(0xffffff, 0.66));
  const dl = new THREE.DirectionalLight(0xfff0d0, 0.78); dl.position.set(-900, 2100, 1100); scene.add(dl);

  const shC = document.createElement('canvas'); shC.width = 512; shC.height = 320;
  const sctx = shC.getContext('2d');
  const grd = sctx.createRadialGradient(256, 160, 25, 256, 160, 256);
  grd.addColorStop(0, 'rgba(0,0,0,0.58)'); grd.addColorStop(0.55, 'rgba(0,0,0,0.32)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
  sctx.fillStyle = grd; sctx.fillRect(0, 0, 512, 320);
  const shTex = new THREE.CanvasTexture(shC);
  shadowPlane = new THREE.Mesh(planeGeo, new THREE.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false, opacity: 0.9 }));
  shadowPlane.rotation.x = -Math.PI / 2; shadowPlane.scale.set(1.26, 1.42, 1); shadowPlane.position.y = -39; shadowPlane.renderOrder = 0; scene.add(shadowPlane);

  gridCanvas = document.createElement('canvas'); gridCanvas.width = MAP_W; gridCanvas.height = MAP_H;
  gridCtx = gridCanvas.getContext('2d');
  gridTexture = new THREE.CanvasTexture(gridCanvas);
  if (THREE.sRGBEncoding != null) gridTexture.encoding = THREE.sRGBEncoding;
  gridTexture.anisotropy = maxAniso; gridTexture.minFilter = THREE.LinearFilter; gridTexture.magFilter = THREE.LinearFilter; gridTexture.generateMipmaps = false;
  gridMesh = new THREE.Mesh(planeGeo, new THREE.MeshBasicMaterial({ map: gridTexture, transparent: true, depthWrite: false }));
  gridMesh.rotation.x = -Math.PI / 2; gridMesh.position.y = 0.06; gridMesh.renderOrder = 2; gridMesh.visible = gridVisible; scene.add(gridMesh);

  annotationCanvas = document.createElement('canvas');
  annotationCanvas.width = Math.round(MAP_W * ANN_SCALE); annotationCanvas.height = Math.round(MAP_H * ANN_SCALE);
  annotationCtx = annotationCanvas.getContext('2d');
  annotationTexture = new THREE.CanvasTexture(annotationCanvas);
  if (THREE.sRGBEncoding != null) annotationTexture.encoding = THREE.sRGBEncoding;
  annotationTexture.anisotropy = maxAniso; annotationTexture.minFilter = THREE.LinearFilter; annotationTexture.magFilter = THREE.LinearFilter; annotationTexture.generateMipmaps = false;
  annotationPlane = new THREE.Mesh(planeGeo, new THREE.MeshBasicMaterial({ map: annotationTexture, transparent: true, depthWrite: false }));
  annotationPlane.rotation.x = -Math.PI / 2; annotationPlane.position.y = 0.09; annotationPlane.renderOrder = 3; scene.add(annotationPlane);

  drawGridTexture();
}

function redrawAnnotationTexture() {
  if (!annotationCtx || !annotationTexture) return;
  annotationCtx.setTransform(ANN_SCALE, 0, 0, ANN_SCALE, 0, 0);
  annotationCtx.clearRect(0, 0, MAP_W, MAP_H);
  annotationCtx.save();
  drawOverlay(annotationCtx);
  annotationCtx.restore();
  annotationTexture.needsUpdate = true;
}
function scheduleOverlay() { overlayDirty = true; scheduleRender(); }
function scheduleRender() { if (!rafId) rafId = window.requestAnimationFrame(renderFrame); }
function renderFrame() {
  rafId = 0;
  if (!renderer || !camera) return;
  let again = false;
  const diff = view.tiltTarget - view.tilt;
  if (Math.abs(diff) > 0.0004) {
    view.tilt += diff * 0.18; again = true;
    if (Math.abs(view.tiltTarget - view.tilt) < 0.0004) view.tilt = view.tiltTarget;
  } else if (view.tilt !== view.tiltTarget) view.tilt = view.tiltTarget;
  syncCamera();
  if (overlayDirty) { overlayDirty = false; redrawAnnotationTexture(); }
  renderer.render(scene, camera);
  if (again) scheduleRender();
}
function onResize() {
  if (!renderer || !camera) return;
  const st = byId('stage');
  const w = Math.max(1, st.clientWidth), h = Math.max(1, st.clientHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h, false);
  syncCamera(); scheduleRender();
}
function loadImage(url) {
  return new Promise(function (resolve, reject) {
    const img = new Image();
    img.onload = function () { resolve(img); };
    img.onerror = function () { reject(new Error('底图加载失败')); };
    img.src = url;
  });
}
function baseMapRequestUrl() {
  const b = server.baseMap;
  return b && b.custom && b.url ? b.url : 'assets/map-base.png?v=1';
}
function baseMapKey() {
  const b = server.baseMap;
  return b && b.custom ? ('custom:' + (b.version || 0)) : 'default';
}
async function reloadBaseMapIfNeeded() {
  if (!mapInitialized || !baseTexture) return;
  const key = baseMapKey();
  if (key === loadedBaseMapKey) return;
  try {
    const img = await loadImage(baseMapRequestUrl());
    baseImage = img; baseTexture.image = img; baseTexture.needsUpdate = true;
    loadedBaseMapKey = key; scheduleRender();
  } catch (err) {
    showToast('底图加载失败：' + (err.message || err), true);
  }
}
function ensureMap() {
  if (mapInitPromise) return mapInitPromise;
  mapInitPromise = (async function () {
    baseImage = await loadImage(baseMapRequestUrl());
    loadedBaseMapKey = baseMapKey();
    initThree();
    onResize();
    if ('ResizeObserver' in window) { const ro = new ResizeObserver(function () { onResize(); }); ro.observe(byId('stage')); }
    window.addEventListener('resize', onResize);
    fitFocus();
    updateViewUI();
    mapInitialized = true;
    scheduleOverlay();
  })().catch(function (err) { mapInitPromise = null; throw err; });
  return mapInitPromise;
}

/* ————————————————————— 提示 / 选择 / 工具 ————————————————————— */
function showToast(text, isError) {
  const t = byId('toast'); if (!t) return;
  t.textContent = text;
  t.classList.toggle('is-error', !!isError);
  t.classList.add('is-show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { t.classList.remove('is-show'); }, 2800);
}
function scrollSidebarTop() { const el = byId('sidebarBody'); if (el) el.scrollTop = 0; }
function isInsideMap(p) { return !!p && p.x >= 0 && p.x <= MAP_W && p.y >= 0 && p.y <= MAP_H; }
function revealItem(item) {
  if (!item || !camera) return;
  const st = byId('stage');
  const w = st.clientWidth, h = st.clientHeight;
  let c = { x: item.x, y: item.y };
  if (item.type === 'road') { const mid = pointAlongPolyline(item.points, 0.5); c = { x: mid.x, y: mid.y }; }
  else if (item.type === 'zone') { const pc = polygonCenter(item.points); c = { x: pc[0], y: pc[1] }; }
  const halfX = Math.max(80, (w / 2 - 70) / view.scale);
  const halfY = Math.max(80, (h / 2 - 70) / (view.scale * Math.max(0.35, Math.cos(view.tilt))));
  if (Math.abs(c.x - view.cx) > halfX || Math.abs(c.y - view.cy) > halfY) {
    view.cx = clamp(c.x, 0, MAP_W); view.cy = clamp(c.y, 0, MAP_H);
    syncCamera(); scheduleRender();
  }
}
function selectItem(id, opts) {
  const it = itemById(id); if (!it) return;
  if (roadDraft) roadDraft = null;
  if (currentTool !== 'select') { currentTool = 'select'; syncToolButtons(); updateOptionsBar(); }
  selectedTaskId = null;
  selectedId = it.id;
  if (opts && opts.reveal) revealItem(it);
  renderSidebar(); scrollSidebarTop();
  scheduleOverlay(); updateCursor(currentHoverMap);
}
function backToList() {
  selectedId = null; selectedTaskId = null; renderSidebar(); scrollSidebarTop();
  scheduleOverlay(); updateCursor(currentHoverMap);
}
function setTool(tool) {
  if (!TOOL_META[tool]) return;
  if (isGuest() && tool !== 'select' && tool !== 'pan') return;
  if ((tool === 'road' || tool === 'zone' || tool === 'task') && !isAdmin()) return;
  if (tool === 'task' && mapView !== 'tasks') { mapView = 'tasks'; updateMapViewUI(); }
  if (mapView === 'tasks' && (tool === 'building' || tool === 'road' || tool === 'zone')) { mapView = 'items'; updateMapViewUI(); }
  if (tool === currentTool && !roadDraft) return;
  if (roadDraft) roadDraft = null;
  if (areaDraft) { try { byId('gl').releasePointerCapture(areaDraft.pointerId); } catch (err) {} areaDraft = null; }
  measureDraft = null; measureResult = null;
  currentTool = tool; selectedId = null; selectedTaskId = null;
  syncToolButtons(); updateOptionsBar(); renderSidebar(); scrollSidebarTop();
  scheduleOverlay(); updateCursor(currentHoverMap);
}
function cancelRoadDraft() {
  if (!roadDraft) return;
  roadDraft = null; updateOptionsBar(); scheduleOverlay(); updateCursor(currentHoverMap);
}
function addRoadPoint(p, kind) {
  const k = kind === 'zone' ? 'zone' : 'road';
  if (k === 'zone' && !isAdmin()) return;
  const x = Math.round(p.x * 10) / 10, y = Math.round(p.y * 10) / 10;
  if (!roadDraft || (roadDraft.kind || 'road') !== k) {
    roadDraft = { kind: k, points: [[x, y]], hover: { x: p.x, y: p.y } };
    updateOptionsBar(); scheduleOverlay(); return;
  }
  const last = roadDraft.points[roadDraft.points.length - 1];
  if (Math.hypot(x - last[0], y - last[1]) < 2.5) { roadDraft.hover = { x: p.x, y: p.y }; return; }
  roadDraft.points.push([x, y]);
  roadDraft.hover = { x: p.x, y: p.y };
  updateOptionsBar(); scheduleOverlay();
}
function finishRoadDraft() {
  if (!roadDraft) return;
  const kind = roadDraft.kind || 'road';
  const min = kind === 'zone' ? 3 : 2;
  if (roadDraft.points.length < min) { showToast(kind === 'zone' ? '区域至少需要三个边界点' : '道路至少需要两个点', true); return; }
  const pts = roadDraft.points.map(function (q) { return [q[0], q[1]]; });
  roadDraft = null; updateOptionsBar(); scheduleOverlay();
  openItemDialog({ mode: 'create', type: kind, points: pts });
}

/* ————————————————————— 提示填写框（驳回 / 验收说明） ————————————————————— */
function askNote(opts) {
  return new Promise(function (resolve) {
    noteCtx = { resolve: resolve, required: !!opts.required };
    byId('noteTitle').textContent = opts.title || '填写说明';
    byId('noteHint').textContent = opts.hint || '';
    byId('noteLabel').textContent = opts.label || '说明';
    byId('noteInput').value = opts.value || '';
    byId('noteInput').placeholder = opts.placeholder || '';
    byId('noteConfirm').textContent = opts.confirmText || '确认';
    byId('noteError').hidden = true;
    byId('noteDialog').showModal();
    setTimeout(function () { byId('noteInput').focus(); }, 30);
  });
}
function settleNote(ok) {
  if (!noteCtx) return;
  const ctx = noteCtx;
  const v = byId('noteInput').value.trim();
  if (ok && ctx.required && !v) {
    const errEl = byId('noteError'); errEl.textContent = '请填写说明后再确认。'; errEl.hidden = false; return;
  }
  noteCtx = null;
  byId('noteDialog').close();
  ctx.resolve(ok ? v : null);
}

/* ————————————————————— 新增 / 编辑弹窗 ————————————————————— */
let itemSubmitting = false, actionBusy = false, pwSubmitting = false, taskSubmitting = false;
function renderCategoryChoices(selectedId) {
  const legend = server.legend || [];
  let chosen = selectedId;
  if (!legend.some(function (e) { return e.id === chosen; })) chosen = legend.some(function (e) { return e.id === 'planning'; }) ? 'planning' : (legend[0] ? legend[0].id : '');
  const box = byId('itemCategoryChoices');
  box.innerHTML = legend.map(function (e) {
    const on = e.id === chosen;
    return '<label class="cat-choice' + (on ? ' is-active' : '') + '"><input type="radio" name="itemCategory" value="' + esc(e.id) + '"' + (on ? ' checked' : '') + '><span class="cat-swatch" style="background:' + esc(e.color) + '"></span><span>' + esc(e.name) + '</span></label>';
  }).join('');
  const help = byId('itemCategoryHelp');
  if (help) {
    const pl = legendEntry('planning'), co = legendEntry('construction');
    help.textContent = isAdmin() ? ('选择颜色对应的类别。用户提交的「' + pl.name + '」在审批通过时会自动切换为「' + co.name + '」；管理员直接创建时保留所选类别。') : ('创建时选一个图例类别，地图颜色和标签跟着它走。审批通过时，属于「' + pl.name + '」的会自动切换到「' + co.name + '」。');
  }
}
function renderTargetChoices(selectedId) {
  const legend = TARGET_CATEGORY_IDS.map(function (id) { return legendEntry(id); });
  const chosen = legend.some(function (e) { return e.id === selectedId; }) ? selectedId : '';
  const box = byId('itemCategoryChoices');
  box.innerHTML = legend.map(function (e) {
    const on = e.id === chosen;
    return '<label class="cat-choice' + (on ? ' is-active' : '') + '"><input type="radio" name="itemCategory" value="' + esc(e.id) + '"' + (on ? ' checked' : '') + '><span class="cat-swatch" style="background:' + esc(e.color) + '"></span><span>' + esc(e.name) + '</span></label>';
  }).join('');
  const help = byId('itemCategoryHelp');
  if (help) {
    const pl = legendEntry('planning'), co = legendEntry('construction');
    help.textContent = '普通玩家提交后先显示「' + pl.name + '」（白色），图钉固定 40% 大小；管理员审批通过后变成「' + co.name + '」（红色），圈选范围同时标为施工区域；验收完成后换成你选择的建筑类别，施工区域消失。';
  }
}
function clearItemDialogImage() {
  itemDialogImageFile = null;
  if (itemDialogImageObjectUrl) { try { URL.revokeObjectURL(itemDialogImageObjectUrl); } catch (e) {} itemDialogImageObjectUrl = ''; }
  const input = byId('itemImageInput'); if (input) input.value = '';
  const pick = byId('itemImagePick'); if (pick) pick.hidden = true;
  const prev = byId('itemImagePreview'); if (prev) prev.removeAttribute('src');
  const nm = byId('itemImageName'); if (nm) nm.textContent = '';
  const meta = byId('itemImageMeta'); if (meta) meta.textContent = '';
  const drop = byId('itemImageDrop'); if (drop) drop.classList.remove('is-dragover');
}
function setItemDialogImageVisible(show) {
  const f = byId('itemImageField'); if (f) f.hidden = !show;
  clearItemDialogImage();
}
function acceptItemDialogImageFile(file) {
  const errEl = byId('itemDialogError');
  if (!file) { clearItemDialogImage(); return; }
  const bad = validateItemImageFile(file);
  if (bad) { clearItemDialogImage(); if (errEl) { errEl.textContent = bad; errEl.hidden = false; } return; }
  if (errEl) errEl.hidden = true;
  itemDialogImageFile = file;
  if (itemDialogImageObjectUrl) { try { URL.revokeObjectURL(itemDialogImageObjectUrl); } catch (e) {} }
  itemDialogImageObjectUrl = URL.createObjectURL(file);
  byId('itemImagePreview').src = itemDialogImageObjectUrl;
  byId('itemImageName').textContent = file.name || '建筑情况图片';
  byId('itemImageMeta').textContent = fileSizeLabel(file.size) + ' · 已就绪（可拖拽或选择替换） · 提交时上传';
  byId('itemImagePick').hidden = false;
}
function onItemDialogImageChange() {
  const input = byId('itemImageInput'); const file = input && input.files && input.files[0];
  acceptItemDialogImageFile(file || null);
}
function openItemDialog(ctx) {
  const admin = isAdmin();
  let item = null;
  if (ctx.mode === 'edit') {
    item = itemById(ctx.itemId); if (!item) return;
    byId('itemDialogTitle').textContent = '编辑规划内容';
    byId('itemDialogEyebrow').textContent = 'EDIT PLANNING';
    byId('itemName').value = item.name || '';
    byId('itemPurpose').value = item.purpose || '';
    byId('itemDialogSubmit').textContent = '保存修改';
    ctx.type = item.type;
  } else {
    if (ctx.type === 'building') {
      byId('itemDialogTitle').textContent = admin ? '规划建筑' : '提交建筑规划';
      byId('itemDialogEyebrow').textContent = 'NEW BUILDING PIN';
    } else if (ctx.type === 'road') {
      byId('itemDialogTitle').textContent = admin ? '规划道路' : '提交道路规划';
      byId('itemDialogEyebrow').textContent = 'NEW ROAD';
    } else {
      byId('itemDialogTitle').textContent = '绘制区域';
      byId('itemDialogEyebrow').textContent = 'NEW ZONE';
    }
    byId('itemName').value = '';
    byId('itemPurpose').value = '';
    byId('itemDialogSubmit').textContent = admin ? '创建并生效' : '提交审批';
  }
  const type = ctx.mode === 'edit' ? item.type : ctx.type;
  const targetMode = !admin && type === 'building';
  if (ctx.mode === 'edit') {
    byId('itemDialogSub').textContent = admin ? '管理员可以编辑任意状态条目的内容、图例和显示样式。修改会写入经过记录。' : (targetMode ? '修改名称、用途和想成为的建筑类别；保存后生效，驳回状态下再点「重新提交审批」。' : '修改名称和用途；保存后生效，驳回状态下再点「重新提交审批」。');
  } else if (type === 'building') {
    byId('itemDialogSub').textContent = admin ? '管理员直接创建图钉，立即生效（默认状态为「建设中…」）。可调整标签大小和左右位置。' : '已在地图上圈出大概位置；图钉固定为 40% 大小并先显示为「规划中」。选择想成为的建筑类别后提交审核，管理员通过后变为「建设中」，圈选范围标为「施工区域」；验收完成后显示成该建筑类别，施工区域消失。';
  } else if (type === 'road') {
    byId('itemDialogSub').textContent = admin ? '管理员直接创建道路，立即生效（默认状态为「建设中…」）。可调整道路宽度。' : '这条道路已经画好。选择图例类别后提交，进入「待审批」；管理员通过后状态变为「建设中…」。';
  } else {
    byId('itemDialogSub').textContent = '区域边界已经闭合。填写名称和用途、选择图例类别；区域属于独立的「区域规划」，创建后立即生效，没有建设或验收状态。';
  }
  if (targetMode) {
    byId('itemCategoryLabel').innerHTML = '想成为的建筑类别 <span>选择建成后显示的图例类别</span>';
    renderTargetChoices(ctx.mode === 'edit' ? item.targetCategoryId : null);
  } else {
    byId('itemCategoryLabel').innerHTML = '图例类别 <span>选择颜色对应的类别</span>';
    renderCategoryChoices(ctx.mode === 'edit' ? item.categoryId : null);
  }
  const showBuildingStyle = admin && type === 'building';
  const showRoadStyle = admin && type === 'road';
  byId('itemLabelScaleField').hidden = !showBuildingStyle;
  byId('itemLabelSideField').hidden = !showBuildingStyle;
  byId('itemRoadWidthField').hidden = !showRoadStyle;
  if (showBuildingStyle) {
    const ls = ctx.mode === 'edit' ? clamp(Number(item.labelScale) || 1, 0.3, 2) : 1;
    byId('itemLabelScale').value = String(Math.round(ls * 100));
    byId('itemLabelSide').value = ctx.mode === 'edit' && (item.labelSide === 'left' || item.labelSide === 'right') ? item.labelSide : 'auto';
  }
  if (showRoadStyle) byId('itemRoadWidth').value = String(ctx.mode === 'edit' ? (Number(item.width) || 24) : 24);
  byId('itemName').placeholder = type === 'zone' ? '例如：住宅区 / 农田 / 工业区' : (type === 'road' ? '例如：北门主路' : '例如：北门铁匠铺');
  byId('itemPurpose').placeholder = type === 'zone' ? '这个区域用来做什么？例如：种植、预留建设用地…' : (type === 'road' ? '这条路连接哪里？' : '用来做什么？例如：加工工具、居住、连接北门…');
  setItemDialogImageVisible(ctx.mode === 'create' && type === 'building');
  byId('itemDialogError').hidden = true;
  itemDialogCtx = ctx;
  byId('itemDialog').showModal();
  setTimeout(function () { const el = byId('itemName'); if (el) { el.focus(); if (ctx.mode === 'edit') el.select(); } }, 30);
}
function closeItemDialog() { const d = byId('itemDialog'); if (d.open) d.close(); }

async function submitItemForm(e) {
  if (e) e.preventDefault();
  const ctx = itemDialogCtx; if (!ctx || itemSubmitting) return;
  const name = byId('itemName').value.trim();
  const purpose = byId('itemPurpose').value.trim();
  const catEl = document.querySelector('#itemCategoryChoices input[name="itemCategory"]:checked');
  const categoryId = catEl ? catEl.value : '';
  const errEl = byId('itemDialogError');
  const isEdit = ctx.mode === 'edit';
  const editItem = isEdit ? itemById(ctx.itemId) : null;
  const itemType = isEdit ? (editItem && editItem.type) : ctx.type;
  const targetMode = !isAdmin() && itemType === 'building';
  if (!name) { errEl.textContent = '请填写名称。'; errEl.hidden = false; byId('itemName').focus(); return; }
  if (name.length > 40) { errEl.textContent = '名称最多 40 个字。'; errEl.hidden = false; return; }
  if (!categoryId) { errEl.textContent = targetMode ? '请选择想成为的建筑类别。' : '请选择一个图例类别。'; errEl.hidden = false; return; }
  if (!isEdit && targetMode && (!ctx.range || !(Number(ctx.range.rx) > 0) || !(Number(ctx.range.ry) > 0))) { errEl.textContent = '请先在地图上按住拖动，圈出大概位置。'; errEl.hidden = false; return; }
  let labelScale = null, labelSide = 'auto', roadWidth = null;
  if (isAdmin() && itemType === 'building') {
    const pct = Number(byId('itemLabelScale').value);
    if (!Number.isFinite(pct) || pct < 30 || pct > 200) { errEl.textContent = '标签大小需在 30%–200% 之间。'; errEl.hidden = false; byId('itemLabelScale').focus(); return; }
    labelScale = pct / 100;
    labelSide = byId('itemLabelSide').value;
    if (labelSide !== 'left' && labelSide !== 'right') labelSide = 'auto';
  }
  if (isAdmin() && itemType === 'road') {
    const w = Number(byId('itemRoadWidth').value);
    if (!Number.isFinite(w) || w < 4 || w > 100) { errEl.textContent = '道路宽度需在 4–100 之间。'; errEl.hidden = false; byId('itemRoadWidth').focus(); return; }
    roadWidth = w;
  }
  const pickedImage = (!isEdit && itemType === 'building') ? itemDialogImageFile : null;
  if (pickedImage) {
    const imgBad = validateItemImageFile(pickedImage);
    if (imgBad) { errEl.textContent = imgBad; errEl.hidden = false; return; }
  }
  errEl.hidden = true;
  itemSubmitting = true;
  const btn = byId('itemDialogSubmit'); const oldText = btn.textContent; btn.disabled = true; btn.textContent = '提交中…';
  try {
    if (ctx.mode === 'create') {
      const beforeIds = new Set(server.items.map(function (i) { return i.id; }));
      const body = { type: ctx.type, name: name, purpose: purpose };
      if (ctx.type === 'building') { body.x = ctx.x; body.y = ctx.y; }
      else { body.points = ctx.points; }
      if (isAdmin()) {
        body.categoryId = categoryId;
        if (itemType === 'building') { body.labelScale = labelScale; body.labelSide = labelSide; }
        else if (itemType === 'road') { body.width = roadWidth; }
      } else if (targetMode) {
        body.targetCategoryId = categoryId;
        body.range = ctx.range;
      } else {
        body.categoryId = categoryId;
      }
      let st = await api('/items', { method: 'POST', body: body });
      let added = st.items.find(function (i) { return !beforeIds.has(i.id); }) || null;
      let imageUploadError = null;
      if (pickedImage && added) {
        try {
          st = await apiUploadItemImage(added.id, pickedImage);
          added = st.items.find(function (i) { return i.id === added.id; }) || added;
        } catch (err) { imageUploadError = err; }
      }
      applyServerState(st);
      if (isAdmin() && added) pushUndo(makeCreateUndoCommand(JSON.parse(JSON.stringify(added)), itemUndoLabel(added)));
      if (added) {
        activeTab = isAdmin() ? 'all' : 'mine';
        selectedId = added.id;
        ensureTab(); renderSidebar(); scrollSidebarTop(); scheduleOverlay();
      }
      currentTool = 'select'; roadDraft = null; syncToolButtons(); updateOptionsBar();
      closeItemDialog();
      if (imageUploadError) {
        if (imageUploadError.status === 401) expireSession('登录已过期，请重新登录。');
        else showToast('规划已提交，但图片上传失败：' + imageUploadError.message + '；可在详情里重新上传', true);
      } else if (isAdmin()) showToast('已创建' + TYPE_LABEL[ctx.type] + '：' + name + (pickedImage ? '，已附带建筑情况图片' : ''));
      else showToast(ctx.type === 'building' ? ('已提交建筑规划，等待管理员审批；其他玩家也能在地图上看到' + (pickedImage ? '，已附带情况图片' : '')) : '已提交规划，等待管理员审批');
    } else {
      const beforeFields = isAdmin() && editItem ? editUndoSnapshot(editItem) : null;
      const body = { name: name, purpose: purpose };
      if (isAdmin()) {
        body.categoryId = categoryId;
        if (itemType === 'building') { body.labelScale = labelScale; body.labelSide = labelSide; }
        else if (itemType === 'road') { body.width = roadWidth; }
      } else if (targetMode) {
        body.targetCategoryId = categoryId;
      }
      const st = await api('/items/' + encodeURIComponent(ctx.itemId), { method: 'PATCH', body: body });
      applyServerState(st);
      if (isAdmin() && beforeFields) {
        const edited = st.items.find(function (it) { return it.id === ctx.itemId; });
        if (edited) {
          const afterFields = editUndoSnapshot(edited);
          if (JSON.stringify(beforeFields) !== JSON.stringify(afterFields)) pushUndo(makeEditUndoCommand(ctx.itemId, itemUndoLabel(edited), beforeFields, afterFields));
        }
      }
      closeItemDialog();
      showToast('已保存修改');
    }
  } catch (err) {
    if (err.status === 401) { expireSession('登录已过期，请重新登录。'); }
    else { errEl.textContent = err.message || '提交失败，请稍后再试。'; errEl.hidden = false; }
  } finally {
    itemSubmitting = false; btn.disabled = false; btn.textContent = oldText;
  }
}



function clearTaskDialogImage() {
  taskDialogImageFile = null;
  if (taskDialogImageObjectUrl) { try { URL.revokeObjectURL(taskDialogImageObjectUrl); } catch (e) {} taskDialogImageObjectUrl = ''; }
  const input = byId('taskImageInput'); if (input) input.value = '';
  const pick = byId('taskImagePick'); if (pick) pick.hidden = true;
  const prev = byId('taskImagePreview'); if (prev) prev.removeAttribute('src');
  const nm = byId('taskImageName'); if (nm) nm.textContent = '';
  const meta = byId('taskImageMeta'); if (meta) meta.textContent = '';
  const drop = byId('taskImageDrop'); if (drop) drop.classList.remove('is-dragover');
}
function setTaskDialogImageVisible(show) {
  const f = byId('taskImageField'); if (f) f.hidden = !show;
  clearTaskDialogImage();
}
function acceptTaskDialogImageFile(file) {
  const errEl = byId('taskDialogError');
  if (!file) { clearTaskDialogImage(); return; }
  const bad = validateTaskImageFile(file);
  if (bad) { clearTaskDialogImage(); if (errEl) { errEl.textContent = bad; errEl.hidden = false; } return; }
  if (errEl) errEl.hidden = true;
  taskDialogImageFile = file;
  if (taskDialogImageObjectUrl) { try { URL.revokeObjectURL(taskDialogImageObjectUrl); } catch (e) {} }
  taskDialogImageObjectUrl = URL.createObjectURL(file);
  byId('taskImagePreview').src = taskDialogImageObjectUrl;
  byId('taskImageName').textContent = file.name || '任务配图';
  byId('taskImageMeta').textContent = fileSizeLabel(file.size) + ' · 已就绪（可拖拽或选择替换） · 发布时上传';
  byId('taskImagePick').hidden = false;
}
function onTaskDialogImageChange() {
  const input = byId('taskImageInput');
  const file = input && input.files && input.files[0];
  acceptTaskDialogImageFile(file || null);
}
function openTaskDialog(ctx) {
  const editing = ctx.mode === 'edit';
  let task = null;
  if (editing) { task = taskById(ctx.taskId); if (!task) return; }
  byId('taskDialogEyebrow').textContent = editing ? 'EDIT BOUNTY' : 'NEW BOUNTY';
  byId('taskDialogTitle').textContent = editing ? '编辑任务' : '发布任务';
  byId('taskDialogSub').textContent = editing
    ? '修改悬赏标题、报酬和任务说明；地图位置保持不变。配图可在任务详情里上传、更换或移除。'
    : '任务位置已经选好。写清要做什么、给什么报酬，还可以附一张配图——玩家会在地图和「查看任务」里看到它。';
  byId('taskTitle').value = editing ? (task.title || '') : '';
  byId('taskReward').value = editing ? (task.reward || '') : '';
  byId('taskDescription').value = editing ? (task.description || '') : '';
  setTaskDialogImageVisible(!editing);
  byId('taskDialogError').hidden = true;
  byId('taskDialogSubmit').textContent = editing ? '保存修改' : '发布任务';
  taskDialogCtx = ctx;
  byId('taskDialog').showModal();
  setTimeout(function () { const el = byId('taskTitle'); if (el) { el.focus(); if (editing) el.select(); } }, 30);
}
function closeTaskDialog() { const d = byId('taskDialog'); if (d && d.open) d.close(); }
async function submitTaskForm(e) {
  if (e) e.preventDefault();
  const ctx = taskDialogCtx; if (!ctx || taskSubmitting) return;
  const title = byId('taskTitle').value.trim();
  const reward = byId('taskReward').value.trim();
  const description = byId('taskDescription').value.trim();
  const errEl = byId('taskDialogError');
  if (!title) { errEl.textContent = '请填写任务标题。'; errEl.hidden = false; byId('taskTitle').focus(); return; }
  if (title.length > 40) { errEl.textContent = '任务标题最多 40 个字。'; errEl.hidden = false; byId('taskTitle').focus(); return; }
  if (!reward) { errEl.textContent = '请填写任务报酬，例如「64 钻石」。'; errEl.hidden = false; byId('taskReward').focus(); return; }
  if (reward.length > 60) { errEl.textContent = '任务报酬最多 60 个字。'; errEl.hidden = false; byId('taskReward').focus(); return; }
  if (!description) { errEl.textContent = '请填写任务说明，说清要做什么。'; errEl.hidden = false; byId('taskDescription').focus(); return; }
  if (description.length > 500) { errEl.textContent = '任务说明最多 500 个字。'; errEl.hidden = false; byId('taskDescription').focus(); return; }
  const picked = ctx.mode === 'create' ? taskDialogImageFile : null;
  if (picked) { const bad = validateTaskImageFile(picked); if (bad) { errEl.textContent = bad; errEl.hidden = false; return; } }
  errEl.hidden = true;
  taskSubmitting = true;
  const btn = byId('taskDialogSubmit'); const oldText = btn.textContent;
  btn.disabled = true; btn.textContent = ctx.mode === 'edit' ? '保存中…' : '发布中…';
  try {
    if (ctx.mode === 'create') {
      const body = { title: title, reward: reward, description: description, x: ctx.x, y: ctx.y };
      let st = await api('/tasks', { method: 'POST', body: body });
      const addedId = st.taskId;
      let imageUploadError = null;
      if (picked && addedId) {
        try { st = await apiUploadTaskImage(addedId, picked); }
        catch (err) { imageUploadError = err; }
      }
      if (addedId) { mapView = 'tasks'; selectedId = null; selectedTaskId = addedId; updateMapViewUI(); }
      applyServerState(st);
      currentTool = 'select'; syncToolButtons(); updateOptionsBar();
      closeTaskDialog();
      renderSidebar(); scrollSidebarTop(); scheduleOverlay(); updateCursor(currentHoverMap);
      if (imageUploadError) {
        if (imageUploadError.status === 401) expireSession('登录已过期，请重新登录。');
        else showToast('任务已发布，但配图上传失败：' + imageUploadError.message + '；可在任务详情里补传', true);
      } else showToast('已发布任务「' + title + '」' + (picked ? '，已配图' : ''));
    } else {
      const st = await api('/tasks/' + encodeURIComponent(ctx.taskId), { method: 'PATCH', body: { title: title, reward: reward, description: description } });
      selectedTaskId = ctx.taskId;
      applyServerState(st);
      selectedTaskId = ctx.taskId; updateMapViewUI();
      closeTaskDialog();
      renderSidebar(); scrollSidebarTop(); scheduleOverlay();
      showToast('已保存任务修改');
    }
  } catch (err) {
    if (err.status === 401) expireSession('登录已过期，请重新登录。');
    else { errEl.textContent = err.message || '保存失败，请稍后再试'; errEl.hidden = false; }
  } finally {
    taskSubmitting = false; btn.disabled = false; btn.textContent = ctx.mode === 'edit' ? '保存修改' : '发布任务';
  }
}

/* ————————————————————— 修改密码 ————————————————————— */
function openPasswordDialog() {
  byId('pwCurrent').value = ''; byId('pwNew').value = ''; byId('pwConfirm').value = '';
  byId('pwError').hidden = true;
  byId('passwordDialog').showModal();
  setTimeout(function () { byId('pwCurrent').focus(); }, 30);
}
async function submitPasswordForm(e) {
  if (e) e.preventDefault();
  if (pwSubmitting) return;
  const cur = byId('pwCurrent').value, np = byId('pwNew').value, cf = byId('pwConfirm').value;
  const errEl = byId('pwError');
  if (!cur) { errEl.textContent = '请填写当前密码。'; errEl.hidden = false; return; }
  if (np.length < 6) { errEl.textContent = '新密码至少需要 6 位。'; errEl.hidden = false; return; }
  if (np !== cf) { errEl.textContent = '两次输入的新密码不一致。'; errEl.hidden = false; return; }
  errEl.hidden = true; pwSubmitting = true;
  const btn = byId('pwSubmit'); const old = btn.textContent; btn.disabled = true; btn.textContent = '修改中…';
  try {
    const st = await api('/account/password', { method: 'POST', body: { currentPassword: cur, newPassword: np } });
    applyServerState(st);
    byId('passwordDialog').close();
    showToast('密码已修改');
  } catch (err) {
    if (err.status === 401) expireSession('登录已过期，请重新登录。');
    else { errEl.textContent = err.message || '修改失败'; errEl.hidden = false; }
  } finally { pwSubmitting = false; btn.disabled = false; btn.textContent = old; }
}

/* ————————————————————— 图例类别设置（管理员） ————————————————————— */
let legendSubmitting = false;
function openLegendDialog() {
  if (!isAdmin()) return;
  byId('legendError').hidden = true;
  byId('legendEditor').innerHTML = (server.legend || []).map(function (e) {
    return '<label class="legend-edit-row">' + legendBadgeHtml(e, 'legend-badge-sm') + '<span class="legend-edit-hex">' + esc(e.color) + '</span><input type="text" maxlength="12" data-legend-id="' + esc(e.id) + '" value="' + esc(e.name) + '" autocomplete="off" spellcheck="false" aria-label="图例类别名称"></label>';
  }).join('');
  byId('legendDialog').showModal();
  setTimeout(function () { const el = byId('legendEditor').querySelector('input'); if (el) el.focus(); }, 30);
}
async function submitLegendForm(e) {
  if (e) e.preventDefault();
  if (legendSubmitting) return;
  const errEl = byId('legendError');
  const inputs = Array.from(document.querySelectorAll('#legendEditor [data-legend-id]'));
  const entries = inputs.map(function (el) { return { id: el.dataset.legendId, name: el.value.trim() }; });
  for (let i = 0; i < entries.length; i++) {
    if (!entries[i].name) { errEl.textContent = '图例类别名称不能为空。'; errEl.hidden = false; inputs[i].focus(); return; }
    if (entries[i].name.length > 12) { errEl.textContent = '图例类别名称最多 12 个字。'; errEl.hidden = false; return; }
  }
  errEl.hidden = true; legendSubmitting = true;
  const btn = byId('legendSave'); const old = btn.textContent; btn.disabled = true; btn.textContent = '保存中…';
  const beforeEntries = (server.legend || []).map(function (e) { return { id: e.id, name: e.name }; });
  try {
    const st = await api('/legend', { method: 'POST', body: { entries: entries } });
    applyServerState(st);
    const afterEntries = (st.legend || []).map(function (e) { return { id: e.id, name: e.name }; });
    if (JSON.stringify(beforeEntries) !== JSON.stringify(afterEntries)) pushUndo(makeLegendUndoCommand(beforeEntries, afterEntries));
    byId('legendDialog').close();
    showToast('图例类别已更新');
  } catch (err) {
    if (err.status === 401) expireSession('登录已过期，请重新登录。');
    else { errEl.textContent = err.message || '保存图例失败'; errEl.hidden = false; }
  } finally { legendSubmitting = false; btn.disabled = false; btn.textContent = old; }
}

/* ————————————————————— 账号管理（管理员） ————————————————————— */
let accountCreateSubmitting = false, passwordResetSubmitting = false, resetAccountId = '';
function openCreateAccountDialog() {
  if (!isAdmin()) return;
  byId('createAccountUsername').value = ''; byId('createAccountPassword').value = ''; byId('createAccountRole').value = 'user';
  const canMakeAdmin = !!(server.me && server.me.role === 'superadmin');
  const adminRoleOpt = byId('createAccountRole').querySelector('option[value="admin"]');
  if (adminRoleOpt) { adminRoleOpt.disabled = !canMakeAdmin; adminRoleOpt.hidden = !canMakeAdmin; }
  byId('createAccountError').hidden = true;
  byId('createAccountDialog').showModal();
  setTimeout(function () { byId('createAccountUsername').focus(); }, 30);
}
async function submitCreateAccountForm(e) {
  if (e) e.preventDefault();
  if (accountCreateSubmitting) return;
  const errEl = byId('createAccountError');
  const username = byId('createAccountUsername').value.trim();
  const password = byId('createAccountPassword').value;
  const role = byId('createAccountRole').value === 'admin' ? 'admin' : 'user';
  if (username.length < 2 || username.length > 24) { errEl.textContent = '游戏内 ID 需要 2–24 个字符。'; errEl.hidden = false; return; }
  if (/\s/.test(username)) { errEl.textContent = '游戏内 ID 不能包含空格。'; errEl.hidden = false; return; }
  if (password.length < 6) { errEl.textContent = '初始密码至少需要 6 位。'; errEl.hidden = false; return; }
  errEl.hidden = true; accountCreateSubmitting = true;
  const btn = byId('createAccountSubmit'); const old = btn.textContent; btn.disabled = true; btn.textContent = '创建中…';
  try {
    const st = await api('/users', { method: 'POST', body: { username: username, password: password, role: role } });
    applyServerState(st);
    byId('createAccountDialog').close();
    showToast('已创建账号：' + username);
  } catch (err) {
    if (err.status === 401) expireSession('登录已过期，请重新登录。');
    else { errEl.textContent = err.message || '创建账号失败'; errEl.hidden = false; }
  } finally { accountCreateSubmitting = false; btn.disabled = false; btn.textContent = old; }
}
function openResetAccountDialog(userId) {
  if (!isAdmin()) return;
  const u = (server.users || []).find(function (x) { return x.id === userId; });
  if (!u || (server.me && u.id === server.me.id)) return;
  resetAccountId = u.id;
  byId('resetPasswordSub').textContent = '为「' + u.username + '」设置新密码。保存后，这个账号已有的登录会失效。';
  byId('resetNewPassword').value = ''; byId('resetPasswordError').hidden = true;
  byId('resetPasswordDialog').showModal();
  setTimeout(function () { byId('resetNewPassword').focus(); }, 30);
}
async function submitResetPasswordForm(e) {
  if (e) e.preventDefault();
  if (passwordResetSubmitting || !resetAccountId) return;
  const errEl = byId('resetPasswordError');
  const np = byId('resetNewPassword').value;
  if (np.length < 6) { errEl.textContent = '新密码至少需要 6 位。'; errEl.hidden = false; return; }
  errEl.hidden = true; passwordResetSubmitting = true;
  const btn = byId('resetPasswordSubmit'); const old = btn.textContent; btn.disabled = true; btn.textContent = '保存中…';
  try {
    const st = await api('/users/' + encodeURIComponent(resetAccountId) + '/password', { method: 'POST', body: { newPassword: np } });
    applyServerState(st);
    byId('resetPasswordDialog').close();
    showToast('密码已重置：' + ((st.resetAccount) || '账号'));
  } catch (err) {
    if (err.status === 401) expireSession('登录已过期，请重新登录。');
    else { errEl.textContent = err.message || '重置密码失败'; errEl.hidden = false; }
  } finally { passwordResetSubmitting = false; btn.disabled = false; btn.textContent = old; }
}

/* ————————————————————— 底图更换（管理员） ————————————————————— */
let baseMapSubmitting = false;
function openBaseMapDialog() {
  if (!isAdmin()) return;
  const bm = server.baseMap || {};
  byId('baseMapInput').value = ''; byId('baseMapError').hidden = true;
  byId('baseMapInfo').textContent = bm.custom
    ? ('当前：自定义底图「' + (bm.fileName || '已上传') + '」 · ' + fmtDateTime(bm.uploadedAt) + (bm.size ? ' · ' + Math.ceil(bm.size / 1024) + ' KB' : '') + ' · 版本 ' + bm.version)
    : '当前：默认底图';
  byId('baseMapRestore').hidden = !bm.custom;
  byId('baseMapDialog').showModal();
}
async function submitBaseMapForm(e) {
  if (e) e.preventDefault();
  if (!isAdmin() || baseMapSubmitting) return;
  const errEl = byId('baseMapError'); const input = byId('baseMapInput');
  const file = input.files && input.files[0];
  if (!file) { errEl.textContent = '请选择一张图片。'; errEl.hidden = false; return; }
  const ft = String(file.type || '').toLowerCase();
  if (ft !== 'image/png' && ft !== 'image/jpeg' && ft !== 'image/webp') { errEl.textContent = '只支持 PNG、JPG 或 WebP 图片。'; errEl.hidden = false; return; }
  if (file.size > 12 * 1024 * 1024) { errEl.textContent = '图片太大了，最大 12 MB。'; errEl.hidden = false; return; }
  errEl.hidden = true; baseMapSubmitting = true;
  const btn = byId('baseMapSubmit'); const old = btn.textContent; btn.disabled = true; btn.textContent = '上传中…';
  try {
    let res;
    try { res = await fetch('/api/map-base', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': ft, 'X-File-Name': encodeURIComponent(file.name || '底图') }, body: file }); }
    catch (netErr) { throw new Error('无法连接服务器，请确认网站服务正在运行'); }
    if (res.status === 401) { expireSession('登录已过期，请重新登录。'); return; }
    let data = null; try { data = await res.json(); } catch (parseErr) {}
    if (!res.ok) throw new Error((data && data.error) || ('上传失败（' + res.status + '）'));
    applyServerState(data);
    byId('baseMapDialog').close();
    showToast('底图已更换');
  } catch (err) {
    errEl.textContent = err.message || '上传底图失败'; errEl.hidden = false;
  } finally { baseMapSubmitting = false; btn.disabled = false; btn.textContent = old; }
}
async function restoreDefaultBaseMap() {
  if (!isAdmin()) return;
  if (!window.confirm('恢复为默认底图吗？所有用户都会看到恢复结果，已有标注位置不变。')) return;
  const errEl = byId('baseMapError');
  try {
    const st = await api('/map-base/reset', { method: 'POST', body: {} });
    applyServerState(st);
    byId('baseMapDialog').close();
    showToast('已恢复默认底图');
  } catch (err) {
    if (err.status === 401) expireSession('登录已过期，请重新登录。');
    else { errEl.textContent = err.message || '恢复默认底图失败'; errEl.hidden = false; }
  }
}

/* ————————————————————— 审批 / 验收 / 删除 ————————————————————— */
function handleApiError(err) {
  if (err.status === 401) { expireSession('登录已过期，请重新登录。'); return; }
  showToast(err.message || '操作失败，请稍后再试', true);
  if (err.status === 409) refreshState(false);
}
async function callAction(id, action, extra, okText) {
  const st = await api('/items/' + encodeURIComponent(id) + '/actions', { method: 'POST', body: Object.assign({ action: action }, extra || {}) });
  applyServerState(st);
  showToast(okText || '已更新');
}
const ACTION_TOASTS = {
  approve: '已通过 · 进入「建设中…」',
  reject: '已驳回申请',
  accept_completion: '验收通过 · 已建成',
  reject_completion: '验收未通过 · 已退回「建设中…」',
  request_acceptance: '已申请建设完毕验收',
  resubmit: '已重新提交审批'
};
function pickDetailImage(item) {
  if (!canManageItemImage(item)) return;
  detailImageTargetId = item.id;
  const input = byId('detailImageInput'); if (!input) return;
  input.value = ''; input.click();
}
async function uploadDetailImage(file) {
  const id = detailImageTargetId; detailImageTargetId = '';
  if (!id || !file) return;
  const item = itemById(id); if (!item) return;
  const bad = validateItemImageFile(file);
  if (bad) { showToast(bad, true); return; }
  actionBusy = true; showToast('正在上传建筑情况图片…');
  try {
    const st = await apiUploadItemImage(id, file);
    applyServerState(st); selectedId = id; renderSidebar(); scheduleOverlay();
    showToast('已上传建筑情况图片：' + (item.name || '未命名建筑'));
  } catch (err) { handleApiError(err); }
  finally { actionBusy = false; }
}
async function removeDetailImage(item) {
  if (!item || !item.image || !canManageItemImage(item)) return;
  if (!window.confirm('确定移除「' + (item.name || '未命名建筑') + '」的建筑情况图片吗？')) return;
  actionBusy = true;
  try {
    const st = await api('/items/' + encodeURIComponent(item.id) + '/image', { method: 'DELETE' });
    applyServerState(st); selectedId = item.id; renderSidebar(); scheduleOverlay(); showToast('已移除建筑情况图片');
  } catch (err) { handleApiError(err); }
  finally { actionBusy = false; }
}
function pickTaskDetailImage(task) {
  if (!isAdmin() || !task) return;
  taskImageTargetId = task.id;
  const input = byId('taskDetailImageInput'); if (!input) return;
  input.value = ''; input.click();
}
async function uploadTaskDetailImage(file) {
  const id = taskImageTargetId; taskImageTargetId = '';
  if (!id || !file) return;
  const task = taskById(id); if (!task) return;
  const bad = validateTaskImageFile(file);
  if (bad) { showToast(bad, true); return; }
  actionBusy = true; showToast('正在上传任务配图…');
  try {
    const st = await apiUploadTaskImage(id, file);
    selectedTaskId = id;
    applyServerState(st);
    selectedTaskId = id; renderSidebar(); scheduleOverlay();
    showToast('已上传任务配图：' + task.title);
  } catch (err) { handleApiError(err); }
  finally { actionBusy = false; }
}
async function removeTaskImage(task) {
  if (!task || !task.image || !isAdmin()) return;
  if (!window.confirm('确定移除「' + task.title + '」的任务配图吗？')) return;
  actionBusy = true;
  try {
    const st = await api('/tasks/' + encodeURIComponent(task.id) + '/image', { method: 'DELETE' });
    selectedTaskId = task.id;
    applyServerState(st);
    selectedTaskId = task.id; renderSidebar(); scheduleOverlay();
    showToast('已移除任务配图');
  } catch (err) { handleApiError(err); }
  finally { actionBusy = false; }
}
async function onTaskClaimAction(act, btn) {
  const task = selectedTaskId ? taskById(selectedTaskId) : null;
  if (!task || actionBusy) return;
  const me = server.me || {};
  if (act === 'claim') {
    if (me.role !== 'user') return;
    if (task.claimedBy) { showToast('这个任务已经被接取了', true); return; }
    actionBusy = true; if (btn) btn.disabled = true;
    try {
      const st = await api('/tasks/' + encodeURIComponent(task.id) + '/claim', { method: 'POST' });
      selectedTaskId = task.id;
      applyServerState(st);
      selectedTaskId = task.id; renderSidebar(); scheduleOverlay(); updateCursor(currentHoverMap);
      showToast('已接取任务「' + task.title + '」，记得和发布人确认交付与报酬');
    } catch (err) {
      handleApiError(err);
      if (err.status === 409) { try { await refreshState(true); } catch (e) {} }
    } finally { actionBusy = false; if (btn) btn.disabled = false; }
    return;
  }
  if (act === 'release') {
    const claimant = taskClaimant(task);
    const own = taskIsMine(task);
    const isAdminNow = isAdmin();
    if (!claimant || (!own && !isAdminNow)) return;
    const msg = own ? ('取消接取「' + task.title + '」？任务会重新开放给其他玩家。') : ('取消 ' + claimant.displayName + ' 的接取，重新开放任务？');
    if (!window.confirm(msg)) return;
    actionBusy = true; if (btn) btn.disabled = true;
    try {
      const st = await api('/tasks/' + encodeURIComponent(task.id) + '/claim', { method: 'DELETE' });
      selectedTaskId = task.id;
      applyServerState(st);
      selectedTaskId = task.id; renderSidebar(); scheduleOverlay(); updateCursor(currentHoverMap);
      showToast(own ? '已取消接取，任务重新开放' : '已取消对方接取，任务重新开放');
    } catch (err) { handleApiError(err); }
    finally { actionBusy = false; if (btn) btn.disabled = false; }
  }
}
async function onTaskAction(act, btn) {
  const task = selectedTaskId ? taskById(selectedTaskId) : null;
  if (!task || !isAdmin()) return;
  if (act === 'edit') { openTaskDialog({ mode: 'edit', taskId: task.id }); return; }
  if (actionBusy) return;
  if (act === 'image-upload') { pickTaskDetailImage(task); return; }
  if (act === 'image-remove') { await removeTaskImage(task); return; }
  if (act === 'delete') {
    if (!window.confirm('删除「' + task.title + '」这个任务？删除后不可恢复。')) return;
    actionBusy = true;
    try {
      const st = await api('/tasks/' + encodeURIComponent(task.id), { method: 'DELETE' });
      applyServerState(st);
      selectedTaskId = null; renderSidebar(); scrollSidebarTop(); scheduleOverlay(); updateCursor(currentHoverMap);
      showToast('已删除任务「' + task.title + '」');
    } catch (err) { handleApiError(err); }
    finally { actionBusy = false; }
  }
}
async function onDetailAction(act, btn) {
  const item = chosenItem(); if (!item) return;
  if (act === 'edit') { openItemDialog({ mode: 'edit', itemId: item.id }); return; }
  if (actionBusy) return;
  if (act === 'image-upload') { pickDetailImage(item); return; }
  if (act === 'image-remove') { await removeDetailImage(item); return; }

  if (act === 'delete') {
    const admin = isAdmin();
    const msg = admin ? '确定删除「' + item.name + '」吗？删除后可用 Ctrl+Z 撤销。' : '确定撤回并删除「' + item.name + '」吗？撤回后不可恢复。';
    if (!window.confirm(msg)) return;
    actionBusy = true;
    const snapshot = admin ? JSON.parse(JSON.stringify(item)) : null;
    try {
      const st = await api('/items/' + encodeURIComponent(item.id), { method: 'DELETE' });
      applyServerState(st);
      if (snapshot) pushUndo(makeDeleteUndoCommand(snapshot, itemUndoLabel(snapshot)));
      showToast('已删除「' + item.name + '」' + (admin ? '，按 Ctrl+Z 可撤销' : ''));
    } catch (err) { handleApiError(err); }
    finally { actionBusy = false; }
    return;
  }

  let note = '';
  if (act === 'reject') {
    note = await askNote({ title: '驳回「' + item.name + '」', hint: '请填写驳回原因，提交人会看到，并可以在修改后重新提交。', label: '驳回原因', required: true, placeholder: '例如：位置落在建筑里了，请挪一下再提交…', confirmText: '确认驳回' });
    if (note === null) return;
  } else if (act === 'reject_completion') {
    note = await askNote({ title: '验收不通过 · 退回建设中', hint: '请说明还需要完善什么；提交人会看到，并可在修改后重新申请验收。', label: '退回原因', required: true, placeholder: '例如：围墙还没封顶，请补完后再申请…', confirmText: '确认退回' });
    if (note === null) return;
  } else if (act === 'request_acceptance') {
    note = await askNote({ title: '申请建设完毕验收', hint: '确认这个规划已经建完了吗？可以给管理员留一句验收说明（可选）。', label: '验收说明（可选）', required: false, placeholder: '例如：已按规划完成建设，请验收…', confirmText: '提交验收申请' });
    if (note === null) return;
  }

  if (act === 'quick-complete') {
    if (!window.confirm('确定直接把「' + item.name + '」设为「已建成」吗？')) return;
    actionBusy = true;
    try { await callAction(item.id, 'admin_set_status', { status: 'completed' }, '已直接设为「已建成」'); }
    catch (err) { handleApiError(err); }
    finally { actionBusy = false; }
    return;
  }
  if (act === 'admin-apply-status') {
    const selEl = byId('adminStatus'); const target = selEl ? selEl.value : '';
    if (!target || !STATUS[target]) return;
    if (target === 'rejected') {
      note = await askNote({ title: '设为「已驳回」', hint: '请填写驳回原因；这条备注会写入经过记录。', label: '驳回原因', required: true, placeholder: '请填写原因…', confirmText: '确认设为已驳回' });
      if (note === null) return;
    } else {
      if (!window.confirm('确定把「' + item.name + '」直接设为「' + STATUS[target].label + '」吗？')) return;
    }
    actionBusy = true;
    try { await callAction(item.id, 'admin_set_status', { status: target, note: note }, '已直接设为「' + STATUS[target].label + '」'); }
    catch (err) { handleApiError(err); }
    finally { actionBusy = false; }
    return;
  }

  if (['approve', 'reject', 'accept_completion', 'reject_completion', 'request_acceptance', 'resubmit'].indexOf(act) < 0) return;
  actionBusy = true;
  try {
    await callAction(item.id, act, { note: note }, ACTION_TOASTS[act]);
  } catch (err) { handleApiError(err); }
  finally { actionBusy = false; }
}

/* ————————————————————— 弹窗 / 侧栏 / 指针事件 ————————————————————— */
function onSidebarClick(e) {
  const tabEl = e.target.closest ? e.target.closest('[data-tab]') : null;
  if (tabEl) { activeTab = tabEl.dataset.tab; selectedId = null; selectedTaskId = null; ensureTab(); if (activeTab === 'questionnaires') loadQuestionnaireReview(true); renderSidebar(); scrollSidebarTop(); scheduleOverlay(); updateCursor(currentHoverMap); return; }
  const taskNewEl = e.target.closest ? e.target.closest('[data-task-new]') : null;
  if (taskNewEl) { if (isAdmin()) setTool('task'); return; }
  const taskCardEl = e.target.closest ? e.target.closest('[data-task-id]') : null;
  if (taskCardEl) { selectTask(taskCardEl.dataset.taskId, { reveal: true }); return; }
  const taskActEl = e.target.closest ? e.target.closest('[data-task-act]') : null;
  if (taskActEl) { onTaskAction(taskActEl.dataset.taskAct, taskActEl); return; }
  const taskClaimEl = e.target.closest ? e.target.closest('[data-task-claim]') : null;
  if (taskClaimEl) { onTaskClaimAction(taskClaimEl.dataset.taskClaim, taskClaimEl); return; }
  const taskViewEl = e.target.closest ? e.target.closest('[data-action="task-view-image"]') : null;
  if (taskViewEl) { const task = selectedTaskId ? taskById(selectedTaskId) : null; if (task && task.image) openImageViewer(task, 'task'); return; }
  const accountBtn = e.target.closest ? e.target.closest('[data-account-action]') : null;
  if (accountBtn) {
    if (accountBtn.dataset.accountAction === 'new') openCreateAccountDialog();
    else if (accountBtn.dataset.accountAction === 'reset') openResetAccountDialog(accountBtn.dataset.userId);
    else if (accountBtn.dataset.accountAction === 'role') submitAccountRole(accountBtn);
    return;
  }
  const qRefreshEl = e.target.closest ? e.target.closest('[data-qrefresh]') : null;
  if (qRefreshEl) { loadQuestionnaireReview(true); return; }
  const qCopyEl = e.target.closest ? e.target.closest('[data-qcopy]') : null;
  if (qCopyEl) { copyQuestionnaire(qCopyEl.dataset.rid, qCopyEl); return; }
  const qDeleteEl = e.target.closest ? e.target.closest('[data-qdelete]') : null;
  if (qDeleteEl) { deleteQuestionnaire(qDeleteEl.dataset.rid, qDeleteEl); return; }
  const legendEditEl = e.target.closest ? e.target.closest('[data-action="legend-edit"]') : null;
  if (legendEditEl) { openLegendDialog(); return; }
  const viewImageEl = e.target.closest ? e.target.closest('[data-action="view-image"]') : null;
  if (viewImageEl) { const it = chosenItem(); if (it && it.image) openImageViewer(it); return; }
  const backEl = e.target.closest ? e.target.closest('[data-action="back"]') : null;
  if (backEl) { backToList(); return; }
  const cardEl = e.target.closest ? e.target.closest('[data-item-id]') : null;
  if (cardEl) { selectItem(cardEl.dataset.itemId, { reveal: true }); return; }
  const actEl = e.target.closest ? e.target.closest('[data-act]') : null;
  if (actEl) { onDetailAction(actEl.dataset.act, actEl); }
}
function isTypingTarget(t) {
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
}
function beginPan(e) {
  panDrag = { kind: 'pan', lastX: e.clientX, lastY: e.clientY, pointerId: e.pointerId };
  try { byId('gl').setPointerCapture(e.pointerId); } catch (err) {}
  updateCursor(currentHoverMap);
}
function beginMove(e, item, p) {
  if (!isAdmin()) return;
  moveDrag = {
    itemId: item.id, pointerId: e.pointerId, startMap: { x: p.x, y: p.y }, startClient: { x: e.clientX, y: e.clientY },
    origin: item.type === 'building' ? { x: item.x, y: item.y } : { points: item.points.map(function (q) { return [q[0], q[1]]; }) },
    moved: false
  };
  try { byId('gl').setPointerCapture(e.pointerId); } catch (err) {}
}
function beginZoneResize(e, handle, p) {
  const item = selectedResizableZone(); if (!item) return;
  const b = zoneBounds(item.points);
  zoneResizeDrag = { itemId: item.id, handle: handle, pointerId: e.pointerId, startMap: { x: p.x, y: p.y }, originPoints: item.points.map(function (q) { return [q[0], q[1]]; }), bbox: { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY }, moved: false };
  try { byId('gl').setPointerCapture(e.pointerId); } catch (err) {}
  updateCursor(p);
}
function updateZoneResizeDrag(e, p) {
  if (!zoneResizeDrag) return;
  const rd = zoneResizeDrag; const item = itemById(rd.itemId); if (!item || item.type !== 'zone') return;
  if (!rd.moved) { if (Math.hypot((p.x - rd.startMap.x) * view.scale, (p.y - rd.startMap.y) * view.scale) < 3) return; rd.moved = true; }
  const b = rd.bbox, minSize = 16; let minX = b.minX, minY = b.minY, maxX = b.maxX, maxY = b.maxY;
  const dx = p.x - rd.startMap.x, dy = p.y - rd.startMap.y, h = rd.handle;
  if (h.indexOf('w') >= 0) minX = clamp(b.minX + dx, 0, maxX - minSize);
  if (h.indexOf('e') >= 0) maxX = clamp(b.maxX + dx, minX + minSize, MAP_W);
  if (h.indexOf('n') >= 0) minY = clamp(b.minY + dy, 0, maxY - minSize);
  if (h.indexOf('s') >= 0) maxY = clamp(b.maxY + dy, minY + minSize, MAP_H);
  const bw = Math.max(1, b.maxX - b.minX), bh = Math.max(1, b.maxY - b.minY);
  const sx = (maxX - minX) / bw, sy = (maxY - minY) / bh;
  item.points = rd.originPoints.map(function (q) { return [Math.round((minX + (q[0] - b.minX) * sx) * 10) / 10, Math.round((minY + (q[1] - b.minY) * sy) * 10) / 10]; });
  scheduleOverlay();
}
function restoreZoneResizeOrigin(rd) {
  const item = itemById(rd.itemId); if (!item) return;
  item.points = rd.originPoints.map(function (q) { return [q[0], q[1]]; });
  scheduleOverlay();
}
async function persistZoneResize(rd) {
  const item = itemById(rd.itemId); if (!item) return;
  const beforePts = rd.originPoints.map(function (q) { return [q[0], q[1]]; });
  const afterPts = item.points.map(function (q) { return [q[0], q[1]]; });
  try {
    const st = await api('/items/' + encodeURIComponent(item.id), { method: 'PATCH', body: { points: afterPts, resize: true } });
    applyServerState(st);
    const resized = itemById(rd.itemId) || item;
    pushUndo(makeMoveUndoCommand(rd.itemId, itemUndoLabel(resized), { points: beforePts }, { points: afterPts }));
    showToast('已调整区域大小：' + ((resized.name && resized.name.trim()) || ('未命名' + TYPE_LABEL.zone)) + '（Ctrl+Z 可撤销）');
  } catch (err) {
    restoreZoneResizeOrigin(rd);
    renderSidebar();
    handleApiError(err);
  }
}
function updateMoveDrag(e, p) {
  if (!moveDrag) return;
  if (!moveDrag.moved) {
    if (Math.hypot(e.clientX - moveDrag.startClient.x, e.clientY - moveDrag.startClient.y) < 3) return;
    moveDrag.moved = true;
  }
  const item = itemById(moveDrag.itemId); if (!item) return;
  let dx = p.x - moveDrag.startMap.x, dy = p.y - moveDrag.startMap.y;
  if (item.type === 'building') {
    item.x = Math.round(clamp(moveDrag.origin.x + dx, 0, MAP_W) * 10) / 10;
    item.y = Math.round(clamp(moveDrag.origin.y + dy, 0, MAP_H) * 10) / 10;
  } else {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < moveDrag.origin.points.length; i++) {
      const q = moveDrag.origin.points[i];
      minX = Math.min(minX, q[0]); maxX = Math.max(maxX, q[0]); minY = Math.min(minY, q[1]); maxY = Math.max(maxY, q[1]);
    }
    dx = clamp(dx, -minX, MAP_W - maxX); dy = clamp(dy, -minY, MAP_H - maxY);
    item.points = moveDrag.origin.points.map(function (q) { return [Math.round((q[0] + dx) * 10) / 10, Math.round((q[1] + dy) * 10) / 10]; });
  }
  scheduleOverlay();
}
function restoreMoveOrigin(md) {
  const item = itemById(md.itemId); if (!item) return;
  if (item.type === 'building') { item.x = md.origin.x; item.y = md.origin.y; }
  else item.points = md.origin.points.map(function (q) { return [q[0], q[1]]; });
  scheduleOverlay();
}
async function persistMoveDrag(md) {
  const item = itemById(md.itemId); if (!item) return;
  const body = item.type === 'building' ? { x: item.x, y: item.y } : { points: item.points.map(function (q) { return [q[0], q[1]]; }) };
  const beforeGeo = item.type === 'building' ? { x: md.origin.x, y: md.origin.y } : { points: md.origin.points.map(function (q) { return [q[0], q[1]]; }) };
  const afterGeo = item.type === 'building' ? { x: item.x, y: item.y } : { points: item.points.map(function (q) { return [q[0], q[1]]; }) };
  try {
    const st = await api('/items/' + encodeURIComponent(item.id), { method: 'PATCH', body: body });
    applyServerState(st);
    const moved = itemById(md.itemId) || item;
    pushUndo(makeMoveUndoCommand(md.itemId, itemUndoLabel(moved), beforeGeo, afterGeo));
    showToast('已移动' + TYPE_LABEL[moved.type] + '：' + ((moved.name && moved.name.trim()) || ('未命名' + TYPE_LABEL[moved.type])) + '（Ctrl+Z 可撤销）');
  } catch (err) {
    restoreMoveOrigin(md);
    renderSidebar();
    handleApiError(err);
  }
}
function onPointerDown(e) {
  if (document.querySelector('dialog[open]')) return;
  if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1 && e.button !== 2) return;
  if (e.button === 1 || e.button === 2 || spaceDown || currentTool === 'pan') {
    if (e.cancelable) e.preventDefault(); beginPan(e); return;
  }
  if (e.button !== 0) return;
  const p = screenToMap(e.clientX, e.clientY); if (!p) return;
  currentHoverMap = p; updateCoords(p);
  if (currentTool === 'select') {
    if (e.cancelable) e.preventDefault();
    if (mapView === 'tasks') {
      const taskHit = hitTestTask(p.x, p.y);
      if (taskHit) { selectTask(taskHit.id); return; }
      if (selectedTaskId) { selectedTaskId = null; renderSidebar(); scrollSidebarTop(); scheduleOverlay(); }
      beginPan(e); return;
    }
    const zHandle = zoneResizeHandleAt(p);
    if (zHandle) { beginZoneResize(e, zHandle, p); return; }
    const photoHit = hitTestBuildingPhoto(p.x, p.y);
    if (photoHit) { openImageViewer(photoHit); return; }
    const hit = hitTestAll(p.x, p.y);
    if (hit) {
      selectItem(hit.id);
      if (isAdmin() && e.button === 0) beginMove(e, hit, p);
      return;
    }
    if (selectedId) { selectedId = null; renderSidebar(); scrollSidebarTop(); scheduleOverlay(); }
    beginPan(e); return;
  }
  if (currentTool === 'task') {
    if (!isAdmin() || !isInsideMap(p)) return;
    if (e.cancelable) e.preventDefault();
    openTaskDialog({ mode: 'create', x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
    return;
  }
  if (currentTool === 'building') {
    if (!isInsideMap(p)) return;
    if (e.cancelable) e.preventDefault();
    if (isAdmin()) {
      openItemDialog({ mode: 'create', type: 'building', x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
      return;
    }
    areaDraft = { startX: p.x, startY: p.y, curX: p.x, curY: p.y, pointerId: e.pointerId };
    try { byId('gl').setPointerCapture(e.pointerId); } catch (err) {}
    updateOptionsBar(); scheduleOverlay(); updateCursor(p);
    return;
  }
  if (currentTool === 'measure') {
    if (e.cancelable) e.preventDefault();
    if (!isInsideMap(p)) return;
    const q = { x: clamp(p.x, 0, MAP_W), y: clamp(p.y, 0, MAP_H) };
    if (measureDraft) {
      const a = measureDraft.start;
      if (Math.hypot(q.x - a.x, q.y - a.y) * view.scale < 4) { showToast('起点和终点太近，请选择更远的终点'); return; }
      measureResult = { a: a, b: q }; measureDraft = null;
    } else {
      measureResult = null; measureDraft = { start: q, hover: q };
    }
    updateOptionsBar(); scheduleOverlay(); updateCursor(p);
    return;
  }
  if (currentTool === 'road' && isAdmin()) {
    if (!isInsideMap(p)) return;
    if (e.cancelable) e.preventDefault();
    addRoadPoint(p, 'road');
    return;
  }
  if (currentTool === 'zone' && isAdmin()) {
    if (!isInsideMap(p)) return;
    if (e.cancelable) e.preventDefault();
    addRoadPoint(p, 'zone');
  }
}
function onPointerMove(e) {
  const p = screenToMap(e.clientX, e.clientY); if (!p) return;
  currentHoverMap = p;
  if (areaDraft) {
    areaDraft.curX = clamp(p.x, 0, MAP_W); areaDraft.curY = clamp(p.y, 0, MAP_H);
    updateCoords(p); scheduleOverlay(); updateCursor(p); return;
  }
  if (zoneResizeDrag) {
    updateZoneResizeDrag(e, p); updateCoords(p); updateCursor(p);
    return;
  }
  if (moveDrag) {
    updateMoveDrag(e, p); updateCoords(p); updateCursor(p);
    return;
  }
  if (panDrag) {
    const dx = e.clientX - panDrag.lastX, dy = e.clientY - panDrag.lastY;
    panDrag.lastX = e.clientX; panDrag.lastY = e.clientY;
    const cs = Math.max(0.25, Math.cos(view.tilt));
    view.cx = clamp(view.cx - dx / view.scale, 0, MAP_W);
    view.cy = clamp(view.cy - dy / (view.scale * cs), 0, MAP_H);
    syncCamera(); scheduleRender();
    const p2 = screenToMap(e.clientX, e.clientY);
    if (p2) { currentHoverMap = p2; updateCoords(p2); }
    return;
  }
  if (measureDraft && currentTool === 'measure') {
    measureDraft.hover = { x: clamp(p.x, 0, MAP_W), y: clamp(p.y, 0, MAP_H) };
    updateCoords(p); updateOptionsBar(); scheduleOverlay(); updateCursor(p); return;
  }
  updateCoords(p);
  if (roadDraft && (currentTool === 'road' || currentTool === 'zone') && (roadDraft.kind || 'road') === currentTool) { roadDraft.hover = { x: p.x, y: p.y }; scheduleOverlay(); }
  updateCursor(p);
}
function onPointerUp(e) {
  if (areaDraft) {
    const ad = areaDraft; areaDraft = null;
    const up = screenToMap(e.clientX, e.clientY);
    if (up) { ad.curX = clamp(up.x, 0, MAP_W); ad.curY = clamp(up.y, 0, MAP_H); }
    try { byId('gl').releasePointerCapture(ad.pointerId); } catch (err) {}
    scheduleOverlay(); updateOptionsBar(); updateCursor(currentHoverMap);
    const dx = ad.curX - ad.startX, dy = ad.curY - ad.startY;
    if (Math.hypot(dx, dy) * view.scale < 12) { showToast('按住鼠标在地图上拖动，从一角拖到另一角，圈出大概位置'); return; }
    const cx = (ad.startX + ad.curX) / 2, cy = (ad.startY + ad.curY) / 2;
    const rx = Math.max(18, Math.abs(dx) / 2), ry = Math.max(18, Math.abs(dy) / 2);
    openItemDialog({ mode: 'create', type: 'building', x: Math.round(cx * 10) / 10, y: Math.round(cy * 10) / 10, range: { rx: Math.round(rx), ry: Math.round(ry) } });
    return;
  }
  if (zoneResizeDrag) {
    const rd = zoneResizeDrag; zoneResizeDrag = null;
    try { byId('gl').releasePointerCapture(rd.pointerId); } catch (err) {}
    updateCursor(currentHoverMap);
    if (rd.moved) persistZoneResize(rd);
    return;
  }
  if (moveDrag) {
    const md = moveDrag; moveDrag = null;
    try { byId('gl').releasePointerCapture(md.pointerId); } catch (err) {}
    updateCursor(currentHoverMap);
    if (md.moved) persistMoveDrag(md);
    return;
  }
  if (!panDrag) return;
  try { byId('gl').releasePointerCapture(panDrag.pointerId); } catch (err) {}
  panDrag = null; updateCursor(currentHoverMap);
}
function onPointerCancel(e) {
  if (zoneResizeDrag) {
    const rd = zoneResizeDrag; zoneResizeDrag = null;
    try { byId('gl').releasePointerCapture(rd.pointerId); } catch (err) {}
    restoreZoneResizeOrigin(rd); renderSidebar(); updateCursor(currentHoverMap);
    return;
  }
  if (areaDraft) {
    const ad = areaDraft; areaDraft = null;
    try { byId('gl').releasePointerCapture(ad.pointerId); } catch (err) {}
    updateOptionsBar(); scheduleOverlay(); updateCursor(currentHoverMap);
    return;
  }
  if (moveDrag) {
    const md = moveDrag; moveDrag = null;
    try { byId('gl').releasePointerCapture(md.pointerId); } catch (err) {}
    if (md.moved) { restoreMoveOrigin(md); renderSidebar(); }
    updateCursor(currentHoverMap);
    return;
  }
  if (!panDrag) return;
  try { byId('gl').releasePointerCapture(panDrag.pointerId); } catch (err) {}
  panDrag = null; updateCursor(currentHoverMap);
}
function onPointerLeave() {
  if (panDrag || moveDrag || areaDraft || zoneResizeDrag) return;
  currentHoverMap = null; updateCoords(null);
  if (roadDraft) { roadDraft.hover = null; scheduleOverlay(); }
  updateCursor(null);
}
function onKeyDown(e) {
  if (document.querySelector('dialog[open]')) return;
  if (isTypingTarget(e.target)) return;
  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
    const modKey = (e.key || '').toLowerCase();
    if (modKey === 'z') { e.preventDefault(); if (e.shiftKey) redoLast(); else undoLast(); return; }
    if (modKey === 'y') { e.preventDefault(); redoLast(); return; }
  }
  if (e.code === 'Space') {
    e.preventDefault();
    if (!spaceDown) { spaceDown = true; updateCursor(currentHoverMap); }
    return;
  }
  const key = (e.key || '').toLowerCase();
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (key === 'escape') {
    if (zoneResizeDrag) {
      const rd = zoneResizeDrag; zoneResizeDrag = null;
      try { byId('gl').releasePointerCapture(rd.pointerId); } catch (err) {}
      restoreZoneResizeOrigin(rd); updateCursor(currentHoverMap); return;
    }
    if (measureDraft || measureResult) {
      measureDraft = null; measureResult = null; updateOptionsBar(); scheduleOverlay(); updateCursor(currentHoverMap); return;
    }
    if (areaDraft) {
      const ad = areaDraft; areaDraft = null;
      try { byId('gl').releasePointerCapture(ad.pointerId); } catch (err) {}
      updateOptionsBar(); scheduleOverlay(); updateCursor(currentHoverMap); showToast('已取消圈选'); return;
    }
    if (roadDraft) { cancelRoadDraft(); return; }
    if (selectedId || selectedTaskId) { backToList(); return; }
    if (currentTool !== 'select') { setTool('select'); return; }
    return;
  }
  if (key === 'enter') {
    if (roadDraft && (currentTool === 'road' || currentTool === 'zone')) { e.preventDefault(); finishRoadDraft(); }
    return;
  }
  if (key === 'backspace') {
    if (roadDraft && roadDraft.points.length > 1) { e.preventDefault(); roadDraft.points.pop(); updateOptionsBar(); scheduleOverlay(); }
    else if (roadDraft) { e.preventDefault(); cancelRoadDraft(); }
    return;
  }
  if (key === 'f') { fitAll(); return; }
  if (key === '0') { fitFocus(); return; }
  if (key === 'g') { toggleGrid(); return; }
  const tools = { v: 'select', h: 'pan', b: 'building', r: 'road', z: 'zone', m: 'measure', t: 'task' };
  if (tools[key] && !e.ctrlKey && !e.metaKey) {
    if ((tools[key] === 'road' || tools[key] === 'zone' || tools[key] === 'task') && !isAdmin()) return;
    setTool(tools[key]);
  }
}
function onKeyUp(e) { if (e.code === 'Space') { spaceDown = false; updateCursor(currentHoverMap); } }

/* ————————————————————— 登录 / 注册 / 登出 ————————————————————— */
function showAuth(message) {
  stopPolling();
  clearUndoHistory();
  byId('authView').hidden = false; byId('appView').hidden = true;
  document.body.classList.remove('is-admin', 'is-guest', 'is-task-view');
  mapView = 'items'; selectedTaskId = null;
  const err = byId('loginError');
  if (message) { err.textContent = message; err.hidden = false; } else err.hidden = true;
}
function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = 0; } }
function startPolling() { stopPolling(); pollTimer = setInterval(function () { refreshState(false); }, 4000); }
function markSynced() { lastSyncAt = new Date(); setSyncState('ok', '已同步 ' + fmtClock(lastSyncAt)); }
async function refreshState(manual) {
  if (pollBusy || !server.me) return;
  if (byId('appView').hidden) return;
  if (document.hidden && !manual) return;
  pollBusy = true;
  const sentRev = server.rev;
  if (manual) setSyncState('ok', '同步中…');
  try {
    // 后台轮询只取极小的版本号；有变化才拉取完整状态，空闲时几乎不传数据。
    // 访客只使用明确的公开只读接口，不触碰任何登录态接口。
    const revPath = isGuest() ? '/public-rev' : '/rev';
    const statePath = isGuest() ? '/public-state' : '/state';
    const revInfo = await api(revPath);
    if (!server.me) return;
    if (server.rev === sentRev && revInfo.rev !== server.rev) {
      const st = await api(statePath);
      if (!server.me) return;
      if (server.rev === sentRev && st.rev !== server.rev) applyServerState(st);
    }
    markSynced();
  } catch (err) {
    if (err.status === 401) { expireSession('登录已过期，请重新登录。'); }
    else if (err.network || err.status === 0) { setSyncState('error', '连接断开'); if (manual) showToast(err.message, true); }
    else { setSyncState('error', '同步失败'); if (manual) showToast('刷新失败：' + err.message, true); }
  } finally { pollBusy = false; }
}
function expireSession(message) {
  stopPolling();
  document.querySelectorAll('dialog[open]').forEach(function (d) { try { d.close(); } catch (err) {} });
  server = { rev: -1, me: null, users: [], items: [], tasks: [] }; usersById = new Map();
  selectedId = null; selectedTaskId = null; mapView = 'items'; roadDraft = null; areaDraft = null; measureDraft = null; measureResult = null; currentTool = 'pan'; panDrag = null; moveDrag = null; zoneResizeDrag = null; spaceDown = false;
  try { sessionStorage.removeItem('mc_guest'); } catch (err) {}
  document.body.classList.remove('is-admin', 'is-guest', 'is-task-view');
  scheduleOverlay(); updateCursor(null);
  showAuth(message || '登录已过期，请重新登录。');
}
async function enterApp(st, resetTab) {
  byId('authView').hidden = true; byId('appView').hidden = false;
  if (resetTab) {
    selectedId = null; selectedTaskId = null; mapView = 'items'; roadDraft = null; areaDraft = null; zoneResizeDrag = null; measureDraft = null; measureResult = null; currentTool = 'pan';
    activeTab = roleIsAdmin(st.me.role) ? 'queue' : 'all';
    if (roleIsAdmin(st.me.role)) { try { if ((new URLSearchParams(location.search).get('tab') || '') === 'questionnaires') activeTab = 'questionnaires'; } catch (e) {} }
    clearUndoHistory();
  }
  applyServerState(st, { resetTab: false });
  if (isAdmin()) loadQuestionnaireReview(true);
  try { await ensureMap(); } catch (err) { showToast('地图底图加载失败：' + (err.message || err), true); }
  updateViewUI(); updateOptionsBar(); syncToolButtons(); renderSidebar(); scheduleOverlay(); scheduleRender(); updateCursor(currentHoverMap);
  markSynced(); startPolling();
}
async function doLogin(e) {
  e.preventDefault();
  const btn = byId('loginSubmit'); const old = btn.textContent;
  const errEl = byId('loginError'); errEl.hidden = true;
  const username = byId('loginUsername').value.trim();
  const password = byId('loginPassword').value;
  if (!username || !password) { errEl.textContent = '请填写游戏内 ID 和密码。'; errEl.hidden = false; return; }
  btn.disabled = true; btn.textContent = '登录中…';
  try {
    const st = await api('/login', { method: 'POST', body: { username: username, password: password } });
    try { sessionStorage.removeItem('mc_guest'); } catch (err) {}
    await enterApp(st, true);
    byId('loginForm').reset();
  } catch (err) {
    errEl.textContent = err.message || '登录失败'; errEl.hidden = false;
  } finally { btn.disabled = false; btn.textContent = old; }
}

async function enterGuestMode() {
  const btn = byId('guestEntry'); const errEl = byId('loginError');
  if (btn) btn.disabled = true; if (errEl) errEl.hidden = true;
  try {
    const st = await api('/public-state');
    try { sessionStorage.setItem('mc_guest', '1'); } catch (err) {}
    await enterApp(st, true);
  } catch (err) {
    try { sessionStorage.removeItem('mc_guest'); } catch (e) {}
    if (errEl) { errEl.textContent = '访客模式加载失败：' + (err.message || '请稍后重试'); errEl.hidden = false; }
  } finally { if (btn) btn.disabled = false; }
}
async function doLogout() {
  const guest = isGuest();
  if (!window.confirm(guest ? '确定退出访客模式，返回登录页吗？' : '确定退出登录吗？')) return;
  if (!guest) { try { await api('/logout', { method: 'POST' }); } catch (err) {} }
  try { sessionStorage.removeItem('mc_guest'); } catch (err) {}
  stopPolling();
  server = { rev: -1, me: null, users: [], items: [], tasks: [] }; usersById = new Map();
  selectedId = null; selectedTaskId = null; mapView = 'items'; roadDraft = null; areaDraft = null; measureDraft = null; measureResult = null; currentTool = 'pan'; panDrag = null; moveDrag = null; zoneResizeDrag = null; spaceDown = false;
  document.body.classList.remove('is-admin', 'is-guest', 'is-task-view');
  document.querySelectorAll('dialog[open]').forEach(function (d) { try { d.close(); } catch (err) {} });
  byId('loginForm').reset(); byId('loginPassword').value = '';
  scheduleOverlay(); updateCursor(null);
  showAuth('');
}

/* ————————————————————— 静态事件绑定 & 启动 ————————————————————— */
function bindDialogs() {
  byId('itemForm').addEventListener('submit', submitItemForm);
  byId('itemDialogX').addEventListener('click', closeItemDialog);
  byId('itemDialogCancel').addEventListener('click', closeItemDialog);
  byId('itemDialog').addEventListener('close', function () { itemDialogCtx = null; clearItemDialogImage(); });
  byId('itemImageInput').addEventListener('change', onItemDialogImageChange);
  byId('itemImageClear').addEventListener('click', clearItemDialogImage);
  const imgDrop = byId('itemImageDrop');
  ['dragenter', 'dragover'].forEach(function (type) {
    imgDrop.addEventListener(type, function (e) {
      if (!isFileDragEvent(e)) return;
      e.preventDefault(); e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      imgDrop.classList.add('is-dragover');
    });
  });
  imgDrop.addEventListener('dragleave', function (e) {
    if (e.relatedTarget && imgDrop.contains(e.relatedTarget)) return;
    imgDrop.classList.remove('is-dragover');
  });
  imgDrop.addEventListener('drop', function (e) {
    if (!isFileDragEvent(e)) return;
    e.preventDefault(); e.stopPropagation();
    imgDrop.classList.remove('is-dragover');
    const files = e.dataTransfer && e.dataTransfer.files;
    if (files && files[0]) acceptItemDialogImageFile(files[0]);
  });
  byId('taskForm').addEventListener('submit', submitTaskForm);
  byId('taskDialogX').addEventListener('click', closeTaskDialog);
  byId('taskDialogCancel').addEventListener('click', closeTaskDialog);
  byId('taskDialog').addEventListener('close', function () { taskDialogCtx = null; clearTaskDialogImage(); });
  byId('taskImageInput').addEventListener('change', onTaskDialogImageChange);
  byId('taskImageClear').addEventListener('click', clearTaskDialogImage);
  const taskImgDrop = byId('taskImageDrop');
  ['dragenter', 'dragover'].forEach(function (type) {
    taskImgDrop.addEventListener(type, function (e) {
      if (!isFileDragEvent(e)) return;
      e.preventDefault(); e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      taskImgDrop.classList.add('is-dragover');
    });
  });
  taskImgDrop.addEventListener('dragleave', function (e) {
    if (e.relatedTarget && taskImgDrop.contains(e.relatedTarget)) return;
    taskImgDrop.classList.remove('is-dragover');
  });
  taskImgDrop.addEventListener('drop', function (e) {
    if (!isFileDragEvent(e)) return;
    e.preventDefault(); e.stopPropagation();
    taskImgDrop.classList.remove('is-dragover');
    const files = e.dataTransfer && e.dataTransfer.files;
    if (files && files[0]) acceptTaskDialogImageFile(files[0]);
  });
  byId('taskDetailImageInput').addEventListener('change', function () { const tf = this.files && this.files[0]; this.value = ''; if (tf) uploadTaskDetailImage(tf); });
  byId('detailImageInput').addEventListener('change', function () { const f = this.files && this.files[0]; this.value = ''; if (f) uploadDetailImage(f); });
  const viewer = byId('imageViewerDialog');
  byId('imageViewerX').addEventListener('click', function () { viewer.close(); });
  viewer.addEventListener('click', function (e) { if (e.target === viewer) viewer.close(); });
  viewer.addEventListener('close', function () { byId('imageViewerImg').removeAttribute('src'); });
  byId('noteX').addEventListener('click', function () { settleNote(false); });
  byId('noteCancel').addEventListener('click', function () { settleNote(false); });
  byId('noteConfirm').addEventListener('click', function () { settleNote(true); });
  byId('noteInput').addEventListener('keydown', function (e) { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); settleNote(true); } });
  byId('noteDialog').addEventListener('cancel', function (e) { e.preventDefault(); settleNote(false); });
  byId('noteDialog').addEventListener('close', function () { if (noteCtx) { const c = noteCtx; noteCtx = null; c.resolve(null); } });
  byId('passwordForm').addEventListener('submit', submitPasswordForm);
  byId('passwordX').addEventListener('click', function () { byId('passwordDialog').close(); });
  byId('pwCancel').addEventListener('click', function () { byId('passwordDialog').close(); });
  byId('passwordDialog').addEventListener('cancel', function (e) { e.preventDefault(); byId('passwordDialog').close(); });
  byId('itemCategoryChoices').addEventListener('change', function (e) {
    if (!e.target || e.target.name !== 'itemCategory') return;
    this.querySelectorAll('.cat-choice').forEach(function (lab) { const inp = lab.querySelector('input'); if (inp) lab.classList.toggle('is-active', inp.checked); });
  });
  byId('legendForm').addEventListener('submit', submitLegendForm);
  byId('legendX').addEventListener('click', function () { byId('legendDialog').close(); });
  byId('legendCancel').addEventListener('click', function () { byId('legendDialog').close(); });
  byId('createAccountForm').addEventListener('submit', submitCreateAccountForm);
  byId('createAccountX').addEventListener('click', function () { byId('createAccountDialog').close(); });
  byId('createAccountCancel').addEventListener('click', function () { byId('createAccountDialog').close(); });
  byId('resetPasswordForm').addEventListener('submit', submitResetPasswordForm);
  byId('resetPasswordX').addEventListener('click', function () { byId('resetPasswordDialog').close(); });
  byId('resetPasswordCancel').addEventListener('click', function () { byId('resetPasswordDialog').close(); });
  byId('resetPasswordDialog').addEventListener('close', function () { resetAccountId = ''; });
  byId('baseMapForm').addEventListener('submit', submitBaseMapForm);
  byId('baseMapX').addEventListener('click', function () { byId('baseMapDialog').close(); });
  byId('baseMapCancel').addEventListener('click', function () { byId('baseMapDialog').close(); });
  byId('baseMapRestore').addEventListener('click', restoreDefaultBaseMap);
  const dlgIds = { itemDialog: closeItemDialog };
  document.querySelectorAll('dialog.modal').forEach(function (d) {
    d.addEventListener('click', function (e) {
      if (e.target !== d) return;
      if (d.id === 'noteDialog') settleNote(false);
      else if (d.id === 'itemDialog') { if (!itemSubmitting) closeItemDialog(); }
      else if (d.id === 'taskDialog') { if (!taskSubmitting) closeTaskDialog(); }
      else d.close();
    });
  });
}
function bindAuthEvents() {
  byId('loginForm').addEventListener('submit', doLogin);
  byId('guestEntry').addEventListener('click', enterGuestMode);
}
function bindAppEvents() {
  const toolBtns = document.querySelectorAll('.tool-btn');
  for (let i = 0; i < toolBtns.length; i++) toolBtns[i].addEventListener('click', function () { setTool(this.dataset.tool); this.blur(); });
  const viewSwitch = byId('mapViewSwitch');
  if (viewSwitch) viewSwitch.addEventListener('click', function (e) {
    const b = e.target.closest ? e.target.closest('[data-map-view]') : null;
    if (b) setMapView(b.dataset.mapView);
  });
  byId('btnRefresh').addEventListener('click', function () { refreshState(true); this.blur(); });
  byId('btnLogout').addEventListener('click', function () { this.blur(); doLogout(); });
  byId('btnPassword').addEventListener('click', function () { this.blur(); openPasswordDialog(); });
  byId('btnBaseMap').addEventListener('click', function () { this.blur(); openBaseMapDialog(); });
  byId('btnUndo').addEventListener('click', function () { this.blur(); undoLast(); });
  byId('btnRedo').addEventListener('click', function () { this.blur(); redoLast(); });
  byId('topLegend').addEventListener('click', function (e) {
    const b = e.target.closest ? e.target.closest('#btnLegendEdit') : null;
    if (b) { e.preventDefault(); openLegendDialog(); }
  });
  byId('btnGrid').addEventListener('click', function () { toggleGrid(); this.blur(); });
  byId('btnTilt').addEventListener('click', function () { window.openTerritory3D(); this.blur(); });
  byId('btnZoomIn').addEventListener('click', function () { zoomCenter(1.22); this.blur(); });
  byId('btnZoomOut').addEventListener('click', function () { zoomCenter(1 / 1.22); this.blur(); });
  byId('btnZoomFit').addEventListener('click', function () { fitAll(); this.blur(); });
  byId('btnDraftDone').addEventListener('click', function () { finishRoadDraft(); this.blur(); });
  byId('btnDraftCancel').addEventListener('click', function () { cancelRoadDraft(); this.blur(); });
  const sb = byId('sidebarBody');
  sb.addEventListener('click', onSidebarClick);
  const detailDropZone = function (e) { return e.target && e.target.closest ? e.target.closest('.detail-photo-card[data-image-drop="1"]') : null; };
  ['dragenter', 'dragover'].forEach(function (type) {
    sb.addEventListener(type, function (e) {
      const zone = detailDropZone(e); if (!zone || !isFileDragEvent(e)) return;
      e.preventDefault(); e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      zone.classList.add('is-dragover');
    });
  });
  sb.addEventListener('dragleave', function (e) {
    const zone = detailDropZone(e); if (!zone) return;
    if (e.relatedTarget && zone.contains(e.relatedTarget)) return;
    zone.classList.remove('is-dragover');
  });
  sb.addEventListener('drop', function (e) {
    const zone = detailDropZone(e); if (!zone || !isFileDragEvent(e)) return;
    e.preventDefault(); e.stopPropagation();
    zone.classList.remove('is-dragover');
    const files = e.dataTransfer && e.dataTransfer.files;
    if (!files || !files[0] || !zone.dataset.itemId || actionBusy) return;
    detailImageTargetId = zone.dataset.itemId;
    uploadDetailImage(files[0]);
  });
  window.addEventListener('dragover', function (e) { if (isFileDragEvent(e)) e.preventDefault(); });
  window.addEventListener('drop', function (e) { if (isFileDragEvent(e)) e.preventDefault(); });

  const cv = byId('gl');
  cv.addEventListener('pointerdown', onPointerDown);
  cv.addEventListener('pointermove', onPointerMove);
  cv.addEventListener('pointerup', onPointerUp);
  cv.addEventListener('pointercancel', onPointerCancel);
  cv.addEventListener('pointerleave', onPointerLeave);
  cv.addEventListener('dblclick', function () { if (roadDraft && (currentTool === 'road' || currentTool === 'zone')) finishRoadDraft(); });
  cv.addEventListener('wheel', function (e) {
    if (document.querySelector('dialog[open]')) return;
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });
  cv.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', function () { spaceDown = false; updateCursor(currentHoverMap); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden && server.me) refreshState(false); });
}

async function boot() {
  bindAuthEvents();
  bindDialogs();
  bindAppEvents();
  let guestWanted = false;
  try { guestWanted = sessionStorage.getItem('mc_guest') === '1'; } catch (err) {}
  try {
    const gu = new URL(location.href);
    if (gu.searchParams.get('guest') === '1') {
      guestWanted = true;
      try { sessionStorage.setItem('mc_guest', '1'); } catch (err) {}
      gu.searchParams.delete('guest');
      history.replaceState(null, '', gu.pathname + (gu.search || '') + (gu.hash || ''));
    }
  } catch (err) {}
  if (guestWanted) {
    try {
      const gst = await api('/public-state');
      await enterApp(gst, true);
      return;
    } catch (err) {
      try { sessionStorage.removeItem('mc_guest'); } catch (e) {}
      if (err.status !== 404) {
        showAuth(err.network ? '无法连接服务器：请确认网站服务已启动，然后刷新页面。' : '访客阅览加载失败：' + (err.message || '请刷新页面重试。'));
        return;
      }
    }
  }
  try {
    const st = await api('/state');
    await enterApp(st, true);
  } catch (err) {
    if (err.status === 401) { showAuth(''); }
    else { showAuth(err.network ? '无法连接服务器：请确认网站服务已启动，然后刷新页面。' : '加载失败：' + (err.message || '请刷新页面重试。')); }
  }
}

window.__mcSite = {
  get server() { return server; },
  get view() { return view; },
  get tool() { return currentTool; },
  get draft() { return roadDraft; },
  get selectedId() { return selectedId; },
  get activeTab() { return activeTab; },
  get measure() { return { draft: measureDraft, result: measureResult }; },
  mapToClient: mapToClient, screenToMap: screenToMap,
  fitFocus: fitFocus, fitAll: fitAll, getBuildingLayout: getBuildingLayout, getBuildingPhotoRect: getBuildingPhotoRect
};

boot();
})();