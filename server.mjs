/**
 * 东北小巴黎规划台 — 零依赖 Node.js 服务器
 * 启动：node server.mjs  （默认 http://localhost:3210）
 * 可选环境变量：PORT / HOST / ADMIN_PASSWORD / ADMIN_USERNAME / ADMIN_DISPLAY_NAME / MC_DATA_FILE / MC_COOKIE_NAME / MC_SITE_TITLE
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_FILE = process.env.MC_DATA_FILE ? path.resolve(process.env.MC_DATA_FILE) : path.join(ROOT, 'data', 'store.json');
const DATA_DIR = path.dirname(DATA_FILE);
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const ITEM_IMAGE_DIR = path.join(DATA_DIR, 'item-images');
const TASK_IMAGE_DIR = path.join(DATA_DIR, 'task-images');
const PORT = Number(process.env.PORT || 3210);
const HOST = process.env.HOST || '0.0.0.0';
const ADMIN_USERNAME = String(process.env.ADMIN_USERNAME || 'admin').trim().toLowerCase() || 'admin';
const ADMIN_PASSWORD = String(process.env.ADMIN_PASSWORD || 'admin123456');
const ADMIN_DISPLAY_NAME = String(process.env.ADMIN_DISPLAY_NAME || '管理员').trim() || '管理员';
const SESSION_TTL = 30 * 24 * 3600 * 1000;
const COOKIE_NAME = String(process.env.MC_COOKIE_NAME || 'mcplan_sid').replace(/[^A-Za-z0-9_-]/g, '') || 'mcplan_sid';
const DEFAULT_SITE_TITLE = '东北小巴黎规划台';
const SITE_TITLE = String(process.env.MC_SITE_TITLE || DEFAULT_SITE_TITLE).trim().slice(0, 40) || DEFAULT_SITE_TITLE;
const SITE_MAP_TITLE = SITE_TITLE.endsWith('规划台') ? SITE_TITLE.slice(0, -3) + '规划地图' : SITE_TITLE + '地图';
const htmlEsc = function (t) { return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
const SITE_TITLE_HTML = htmlEsc(SITE_TITLE), SITE_MAP_TITLE_HTML = htmlEsc(SITE_MAP_TITLE);
const DEFAULT_AUTH_BG = 'assets/map-base.png?v=1';
function normalizeAuthBg(v) {
  const raw = String(v || '').trim();
  if (!raw || raw === DEFAULT_AUTH_BG) return DEFAULT_AUTH_BG;
  if (raw.length <= 300 && /^(?:https?:\/\/|\/)[A-Za-z0-9._~\/?=&%:+-]+$/.test(raw)) return raw;
  console.warn('MC_AUTH_BG 无效，已回退默认登录背景');
  return DEFAULT_AUTH_BG;
}
const AUTH_BG = normalizeAuthBg(process.env.MC_AUTH_BG);
const AUTH_BG_STYLE = AUTH_BG !== DEFAULT_AUTH_BG
  ? '<style id="authBgVar">:root{--auth-bg-image:url("' + AUTH_BG + '");--auth-bg-filter:blur(1.6px) saturate(.95) brightness(.72);--auth-bg-opacity:.98;--auth-overlay:radial-gradient(ellipse 70% 80% at 25% 30%, rgba(20,40,32,.22), transparent 68%), linear-gradient(180deg, rgba(6,12,10,.16) 0%, rgba(7,12,11,.56) 100%);}</style>'
  : '';
const MAP_W = 2296;
const MAP_H = 1400;
const MAX_BODY = 200 * 1024;
const MAX_MAP_BYTES = 12 * 1024 * 1024;
const MAX_ITEM_IMAGE_BYTES = 12 * 1024 * 1024;

const STATUS_LABEL = {
  pending: '待审批',
  rejected: '已驳回',
  in_progress: '建设中…',
  acceptance_pending: '待验收',
  completed: '已建成',
  imported: '已导入',
  zoning: '区域规划'
};
const STATUSES = Object.keys(STATUS_LABEL);
const ZONE_STATUS = 'zoning';
const TARGET_CATEGORY_IDS = ['living', 'service', 'agriculture', 'commerce', 'public', 'wonder'];

// 颜色图例：id 固定，颜色固定；管理员可以改名字。白=规划中，红=建设中。
const DEFAULT_LEGEND = [
  { id: 'planning', name: '规划中', color: '#f5efe0' },
  { id: 'construction', name: '建设中', color: '#f2775f' },
  { id: 'living', name: '奇观地标', color: '#ffb54a' },
  { id: 'service', name: '居住生活', color: '#f1d76c' },
  { id: 'agriculture', name: '农业养殖', color: '#8cd17d' },
  { id: 'commerce', name: '商业产业', color: '#65d6c5' },
  { id: 'public', name: '公共设施', color: '#7eb5ff' },
  { id: 'wonder', name: '其他', color: '#c4a1ff' }
];
function defaultLegend() { return DEFAULT_LEGEND.map(function (e) { return { id: e.id, name: e.name, color: e.color }; }); }
function normalizeLegend(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return defaultLegend();
  const out = [];
  for (const d of DEFAULT_LEGEND) {
    const hit = raw.find(function (x) { return x && x.id === d.id; });
    let name = hit ? String(hit.name == null ? '' : hit.name).trim() : '';
    if (!name) name = d.name;
    if (name.length > 12) name = name.slice(0, 12);
    out.push({ id: d.id, name: name, color: d.color });
  }
  return out;
}

class HttpError extends Error {

  constructor(status, message) { super(message); this.status = status; }
}

/* ————————————————————— 数据存储 ————————————————————— */
function emptyData() {
  return { version: 1, rev: 0, users: [], items: [], tasks: [], sessions: {}, legend: defaultLegend(), baseMap: null };
}
function loadData() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  if (!fs.existsSync(DATA_FILE)) return emptyData();
  const raw = fs.readFileSync(DATA_FILE, 'utf8');
  const d = JSON.parse(raw);
  if (!d || typeof d !== 'object' || !Array.isArray(d.users) || !Array.isArray(d.items)) {
    throw new Error('data file is not a valid store');
  }
  if (!d.sessions || typeof d.sessions !== 'object') d.sessions = {};
  if (!Number.isFinite(d.rev)) d.rev = 0;
  if (!Array.isArray(d.tasks)) d.tasks = [];
  for (const t of d.tasks) { if (t && t.claimedBy === undefined) t.claimedBy = null; if (t && t.claimedAt === undefined) t.claimedAt = null; }
  return d;
}
function saveData() {
  const tmp = DATA_FILE + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, DATA_FILE);
}
function nowIso() { return new Date().toISOString(); }
const QUESTIONNAIRE_FILE = path.join(DATA_DIR, 'questionnaires.json');
const QN_DEFAULT_QUESTIONS = [
  { id: 'gameId', kind: 'text', title: '你的游戏 ID', hint: '就是进游戏时，大家叫你的那个名字。', placeholder: '比如：xiaobai_233' },
  { id: 'likes', kind: 'multi', title: '你在游戏里喜欢做什么？', hint: '可以多选，全选也行。喜欢的事，不分大小。', options: ['盖房子 / 搭建筑','种地 / 养殖','挖矿 / 囤物资','跑图 / 探险','做买卖 / 攒钱','红石 / 做装置','张罗活动 / 交朋友','当后勤 / 帮把手','打架 / PvP','其他，我自己说'] },
  { id: 'roles', kind: 'multi', title: '想在一个组织里胜任什么样的角色？', hint: '可以多选。现在还不会也没关系，想试试就勾上。', options: ['规划师：画图、定方向','建造师：动手盖起来','资源管家：种田、挖矿','外交官：对外联络','活动策划：张罗大家玩','账房先生：记账、算分红','秩序维护：定规矩、评理','新人导师：带带新朋友','探索者：去外面找新地方','我还没想好，先当吉祥物'] },
  { id: 'civ', kind: 'single', title: '之前有没有玩过文明模拟？喜欢或希望它是什么样的？', hint: '选最接近的一项就好；下面还可以补一句自己的小愿望。', options: ['没玩过，但有点好奇','玩过一点，还在摸索','玩过，喜欢慢慢把小聚落养大','玩过，喜欢热热闹闹一起协作','玩过，喜欢研究规则、分工和经营','玩过，更喜欢自由自在','其他，我自己说'] },
  { id: 'social', kind: 'single', title: '喜欢什么样的相处方式？', hint: '平时更习惯怎么和大家待在一起？选一个最像你的。', options: ['慢慢熟起来，先互相打个招呼','热热闹闹的，随时能搭上话','各忙各的，需要时互相搭把手','先把规矩说清楚，按约定来','随缘，碰到就聊两句','其他，我自己说'] },
  { id: 'pvp', kind: 'single', title: '更喜欢 PvP 一点，还是 PvE 一点？', hint: '选更接近你的那个就好，没有标准答案。', options: ['偏 PvE 一点：一起盖、一起过日子','偏 PvP 一点：有输有赢才带劲','都可以，看伙伴和当时的氛围','随大流，大家选什么我都可以'] },
  { id: 'rules', kind: 'single', title: '是否会遵循组织的一些规则和守则？', hint: '诚实选就好。选“否”也没关系，我们还是可以坐下来聊聊。', options: ['是，愿意一起守规矩','否，我还想再想想'] }
];
function loadQuestionnaires() {
  try {
    if (!fs.existsSync(QUESTIONNAIRE_FILE)) return [];
    const d = JSON.parse(fs.readFileSync(QUESTIONNAIRE_FILE, 'utf8'));
    return Array.isArray(d) ? d.filter(function (x) { return x && typeof x === 'object' && x.id; }) : [];
  } catch (e) { console.error('问卷文件读取失败:', e && e.message); return []; }
}
function saveQuestionnaires() {
  const tmp = QUESTIONNAIRE_FILE + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(questionnaires, null, 2), 'utf8');
  fs.renameSync(tmp, QUESTIONNAIRE_FILE);
}
function qText(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max); }
const qnSchema = JSON.parse(JSON.stringify(QN_DEFAULT_QUESTIONS));
function qnOptions(id) { const q = qnSchema.find(function (x) { return x.id === id; }); return (q && q.options) || []; }
function qPickMany(v, allowed, label) {
  if (!Array.isArray(v)) throw new HttpError(400, label + ' 至少选一个');
  const out = [];
  for (const raw of v) {
    const s = qText(raw, 80); if (!s) continue;
    if (allowed.indexOf(s) < 0) throw new HttpError(400, label + ' 里有不认识的选项，刷新后再试试');
    if (out.indexOf(s) < 0) out.push(s);
  }
  if (!out.length) throw new HttpError(400, label + ' 至少选一个');
  return out.slice(0, 20);
}
function qPickOne(v, allowed, label) {
  const s = qText(v, 100);
  if (!s) throw new HttpError(400, label + ' 还没选');
  if (allowed.indexOf(s) < 0) throw new HttpError(400, label + ' 的选项不认识，刷新后再试');
  return s;
}
async function handleQuestionnaireSubmit(req, res) {
  const b = await readJson(req);
  const gameId = validAccountName(b.gameId);
  const a = b.answers;
  if (!a || typeof a !== 'object' || Array.isArray(a)) throw new HttpError(400, '答案格式不太对，再试一次');
  const answers = {
    likes: qPickMany(a.likes, qnOptions('likes'), '第 01 题'),
    likesOther: qText(a.likesOther, 100),
    roles: qPickMany(a.roles, qnOptions('roles'), '第 02 题'),
    rolesOther: qText(a.rolesOther, 100),
    civ: qPickOne(a.civ, qnOptions('civ'), '第 03 题'),
    civExtra: qText(a.civExtra, 240),
    social: qPickOne(a.social, qnOptions('social'), '第 04 题'),
    socialExtra: qText(a.socialExtra, 160),
    pvp: qPickOne(a.pvp, qnOptions('pvp'), '第 05 题'),
    rules: qPickOne(a.rules, qnOptions('rules'), '第 06 题')
  };
  const rec = { id: newId('q_'), gameId: gameId, answers: answers, createdAt: nowIso() };
  questionnaires.unshift(rec); saveQuestionnaires();
  sendJson(res, 201, { ok: true, id: rec.id, message: '收到啦，谢谢你的认真回答。' });
}
async function handleQuestionnaireDelete(req, res, id) {
  requireAdmin(req);
  const idx = questionnaires.findIndex(function (q) { return q.id === id; });
  if (idx < 0) throw new HttpError(404, '找不到这份问卷');
  questionnaires.splice(idx, 1); saveQuestionnaires();
  sendJson(res, 200, { ok: true, count: questionnaires.length });
}
async function handleQuestionnaireList(req, res) {
  requireAdmin(req);
  sendJson(res, 200, { ok: true, items: questionnaires });
}
function newId(prefix) { return prefix + crypto.randomBytes(8).toString('hex'); }

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 32).toString('hex');
  return { passwordSalt: salt, passwordHash: hash };
}
function verifyPassword(user, password) {
  try {
    const got = crypto.scryptSync(String(password || ''), user.passwordSalt, 32);
    const want = Buffer.from(user.passwordHash, 'hex');
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  } catch (e) { return false; }
}
function cleanName(v) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}
function publicUser(u) {
  return { id: u.id, username: u.username, displayName: u.displayName, role: u.role, createdAt: u.createdAt || null };
}

let data = loadData();
let questionnaires = loadQuestionnaires();
let legendMigrated = false;
data.legend = normalizeLegend(data.legend);
for (const it of data.items) {
  if (!it.categoryId || !data.legend.some(function (e) { return e.id === it.categoryId; })) {
    it.categoryId = (it.status === 'in_progress' || it.status === 'acceptance_pending') ? 'construction' : 'planning';
    legendMigrated = true;
  }
}
if (legendMigrated) bumpSave();

let seededAdmin = false;
if (!data.users.some(function (u) { return u.role === 'superadmin'; })) {
  let existing = data.users.find(function (u) { return u.username.toLowerCase() === ADMIN_USERNAME; });
  if (!existing) existing = data.users.find(function (u) { return u.role === 'admin'; });
  if (existing) {
    existing.role = 'superadmin';
    if (!existing.displayName) existing.displayName = ADMIN_DISPLAY_NAME;
    seededAdmin = true;
  } else {
    const pw = hashPassword(ADMIN_PASSWORD);
    data.users.push({
      id: newId('u_'), username: ADMIN_USERNAME, displayName: ADMIN_DISPLAY_NAME, role: 'superadmin',
      passwordSalt: pw.passwordSalt, passwordHash: pw.passwordHash, createdAt: nowIso()
    });
    seededAdmin = true;
  }
  saveData();
}

// 迁移：区域只作为「区域规划」，不参与建设/验收状态；普通用户建筑固定 40%、默认规划中，并保存目标建筑类别。
let submissionMigrated = false;
const roleByUserId = new Map(data.users.map(function (u) { return [u.id, isAdminRole(u) ? 'admin' : u.role]; }));
for (const it of data.items) {
  if (it.type === 'zone') {
    if (it.status !== 'zoning') { it.status = 'zoning'; submissionMigrated = true; }
    if (it.targetCategoryId !== undefined) { delete it.targetCategoryId; submissionMigrated = true; }
    continue;
  }
  if (it.type === 'building' && roleByUserId.get(it.createdBy) !== 'admin') {
    if (TARGET_CATEGORY_IDS.indexOf(it.targetCategoryId) < 0) {
      it.targetCategoryId = TARGET_CATEGORY_IDS.indexOf(it.categoryId) >= 0 ? it.categoryId : 'wonder';
      submissionMigrated = true;
    }
    if (it.labelScale !== 0.4) { it.labelScale = 0.4; submissionMigrated = true; }
    if (it.labelSide !== 'auto') { it.labelSide = 'auto'; submissionMigrated = true; }
    if (it.status === 'completed') {
      if (it.range !== undefined) { delete it.range; submissionMigrated = true; }
    } else if (!it.range || typeof it.range !== 'object' || !(Number(it.range.rx) > 0) || !(Number(it.range.ry) > 0)) {
      it.range = { rx: 64, ry: 48 }; submissionMigrated = true;
    }
    const wantCategory = it.status === 'completed' ? it.targetCategoryId : (it.status === 'in_progress' || it.status === 'acceptance_pending') ? 'construction' : 'planning';
    if (it.categoryId !== wantCategory) { it.categoryId = wantCategory; submissionMigrated = true; }
  }
}
if (submissionMigrated) bumpSave();

/* ————————————————————— 会话 ————————————————————— */
function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  raw.split(';').forEach(function (part) {
    const i = part.indexOf('=');
    if (i < 0) return;
    const k = part.slice(0, i).trim();
    let v = part.slice(i + 1).trim();
    try { v = decodeURIComponent(v); } catch (e) {}
    out[k] = v;
  });
  return out;
}
function createSession(userId, res) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  // 清理过期会话
  for (const k of Object.keys(data.sessions)) {
    if (!data.sessions[k] || data.sessions[k].expiresAt < now) delete data.sessions[k];
  }
  data.sessions[token] = { userId: userId, createdAt: now, expiresAt: now + SESSION_TTL };
  res.setHeader('Set-Cookie', COOKIE_NAME + '=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + Math.floor(SESSION_TTL / 1000));
  saveData();
}
function clearSession(req, res) {
  const token = parseCookies(req)[COOKIE_NAME];
  if (token) { delete data.sessions[token]; saveData(); }
  res.setHeader('Set-Cookie', COOKIE_NAME + '=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
}
function currentUser(req) {
  const token = parseCookies(req)[COOKIE_NAME];
  if (!token) return null;
  const sess = data.sessions[token];
  if (!sess) return null;
  if (sess.expiresAt < Date.now()) { delete data.sessions[token]; return null; }
  const u = data.users.find(function (x) { return x.id === sess.userId; });
  return u || null;
}
function requireUser(req) {
  const u = currentUser(req);
  if (!u) throw new HttpError(401, '请先登录');
  return u;
}
function isAdminRole(user) { return !!(user && (user.role === 'admin' || user.role === 'superadmin')); }
function requireAdmin(req) {
  const u = requireUser(req);
  if (!isAdminRole(u)) throw new HttpError(403, '只有管理员可以执行这个操作');
  return u;
}
function requireSuperAdmin(req) {
  const u = requireUser(req);
  if (u.role !== 'superadmin') throw new HttpError(403, '只有超级管理员可以调整身份');
  return u;
}

/* ————————————————————— 状态 ————————————————————— */
function itemsForUser(user) {
  // Keep a copy available to every signed-in player; edits are still owner/admin-only.
  return data.items;
}
function mapBaseInfo() {
  const bm = data.baseMap;
  if (!bm || !bm.file) return { custom: false, version: 0, url: 'assets/map-base.png?v=1' };
  const fp = path.join(UPLOAD_DIR, path.basename(bm.file));
  if (!fs.existsSync(fp)) return { custom: false, version: 0, url: 'assets/map-base.png?v=1' };
  return {
    custom: true, version: bm.version || 1, url: '/api/map-base?v=' + (bm.version || 1),
    fileName: bm.originalName || '', mime: bm.mime || '', size: bm.size || 0,
    uploadedAt: bm.uploadedAt || '', uploadedBy: bm.uploadedBy || ''
  };
}
const GUEST_USER = { id: '__guest__', username: 'guest', displayName: '访客', role: 'guest', createdAt: null };
function stateForGuest() {
  // 访客仅拿到只读快照：公开事项、图例、底图和用于显示提交人的公开账号信息；不涉及会话或凭据。
  return { rev: data.rev, serverTime: nowIso(), me: Object.assign({}, GUEST_USER), users: data.users.map(publicUser), legend: data.legend, baseMap: mapBaseInfo(), items: data.items.map(function (i) { return i; }) };
}
function stateFor(user) {
  return {
    rev: data.rev,
    serverTime: nowIso(),
    me: publicUser(user),
    users: data.users.map(publicUser),
    legend: data.legend,
    baseMap: mapBaseInfo(),
    items: itemsForUser(user),
    tasks: data.tasks
  };
}
function bumpSave() {
  data.rev = Number(data.rev || 0) + 1;
  saveData();
}

function addHistory(item, user, action, note, extra) {
  const ev = { at: nowIso(), by: user.id, byName: user.displayName, action: action, note: note || '' };
  if (extra && typeof extra === 'object') Object.assign(ev, extra);
  item.history.push(ev);
  item.updatedAt = ev.at;
  return ev;
}
function findItem(id) {
  const it = data.items.find(function (i) { return i.id === id; });
  if (!it) throw new HttpError(404, '找不到这条规划，可能已被删除');
  return it;
}

/* ————————————————————— 校验 ————————————————————— */
const USERNAME_RE = /^[a-z0-9_]{3,20}$/;
function validName(v, fallbackErr) {
  const name = cleanName(v);
  if (!name) throw new HttpError(400, '名称不能为空');
  if (name.length > 40) throw new HttpError(400, '名称最多 40 个字');
  return name;
}
function validPurpose(v) {
  const p = cleanName(v);
  if (p.length > 200) throw new HttpError(400, '用途说明最多 200 个字');
  return p;
}
function validNote(v, required) {
  const n = cleanName(v);
  if (required && !n) throw new HttpError(400, '请填写原因或说明');
  if (n.length > 200) throw new HttpError(400, '说明最多 200 个字');
  return n;
}
function validPoints(raw) {
  if (!Array.isArray(raw)) throw new HttpError(400, '道路需要至少两个点');
  if (raw.length < 2) throw new HttpError(400, '道路需要至少两个点');
  if (raw.length > 400) throw new HttpError(400, '道路的拐点太多了');
  const pts = [];
  for (const p of raw) {
    if (!Array.isArray(p) || p.length < 2) throw new HttpError(400, '道路坐标格式不正确');
    const x = Number(p[0]), y = Number(p[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new HttpError(400, '道路坐标格式不正确');
    if (x < 0 || x > MAP_W || y < 0 || y > MAP_H) throw new HttpError(400, '道路超出地图范围');
    pts.push([Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
  }
  return pts;
}
function validCategoryId(v) {
  const id = String(v == null ? '' : v);
  if (!data.legend.some(function (e) { return e.id === id; })) throw new HttpError(400, '图例类别无效，请刷新页面后重试');
  return id;
}
function validTargetCategoryId(v) {
  const id = String(v == null ? '' : v);
  if (TARGET_CATEGORY_IDS.indexOf(id) < 0) throw new HttpError(400, '请选择想成为的建筑类别');
  return id;
}
function validRange(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400, '请先在图上圈出大概位置');
  const rx = Number(raw.rx), ry = Number(raw.ry);
  if (!Number.isFinite(rx) || !Number.isFinite(ry) || rx < 4 || ry < 4) throw new HttpError(400, '圈出的范围太小，请重新圈选');
  if (rx > 1400 || ry > 900) throw new HttpError(400, '圈出的范围太大，请重新圈选');
  return { rx: Math.round(rx), ry: Math.round(ry) };
}
function validateItemFields(body, target) {
  if (body.name !== undefined) target.name = validName(body.name);
  if (body.purpose !== undefined) target.purpose = validPurpose(body.purpose);
  return target;
}
function applyCategoryForStatus(item, status) {
  // 完工（已建成）后，普通用户申请时圈出的范围不再作为施工区域展示或保留。
  if (item.type === 'building' && status === 'completed') delete item.range;
  if (item.type === 'building' && item.targetCategoryId && TARGET_CATEGORY_IDS.indexOf(item.targetCategoryId) >= 0) {
    if (status === 'completed') item.categoryId = item.targetCategoryId;
    else if (status === 'in_progress' || status === 'acceptance_pending') item.categoryId = 'construction';
    else if (status === 'pending' || status === 'rejected') item.categoryId = 'planning';
    return;
  }
  if ((status === 'in_progress' || status === 'acceptance_pending') && item.categoryId === 'planning') item.categoryId = 'construction';
}

/* ————————————————————— HTTP 工具 ————————————————————— */
function sendJson(res, status, obj) {
  const buf = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': buf.length });
  res.end(buf);
}
function readJson(req) {
  return new Promise(function (resolve, reject) {
    let size = 0;
    const chunks = [];
    req.on('data', function (ch) {
      size += ch.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, '请求内容太大'));
        req.destroy();
        return;
      }
      chunks.push(ch);
    });
    req.on('end', function () {
      if (size === 0) return resolve({});
      try {
        const obj = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('bad');
        resolve(obj);
      } catch (err) { reject(new HttpError(400, '请求内容不是有效的 JSON')); }
    });
    req.on('error', function () { reject(new HttpError(400, '读取请求失败')); });
  });
}

/* ————————————————————— 认证接口 ————————————————————— */
async function handleLogin(req, res) {
  const b = await readJson(req);
  const username = String(b.username || '').trim().toLowerCase();
  const password = String(b.password || '');
  const user = data.users.find(function (u) { return u.username.toLowerCase() === username; });
  if (!user || !verifyPassword(user, password)) throw new HttpError(401, '用户名或密码不正确');
  createSession(user.id, res);
  sendJson(res, 200, stateFor(user));
}
function validAccountName(raw) {
  const name = String(raw == null ? '' : raw).trim();
  if (name.length < 2 || name.length > 24) throw new HttpError(400, '游戏内 ID 需要 2–24 个字符');
  if (/\s/.test(name)) throw new HttpError(400, '游戏内 ID 不能包含空格');
  if (!/^[\p{L}\p{N}_.-]+$/u.test(name)) throw new HttpError(400, '游戏内 ID 只能包含文字、数字、点、下划线或连字符');
  return name;
}
async function handleCreateAccount(req, res) {
  const admin = requireAdmin(req);
  const b = await readJson(req);
  const username = validAccountName(b.username);
  const password = String(b.password == null ? '' : b.password);
  if (password.length < 6) throw new HttpError(400, '初始密码至少需要 6 位');
  if (password.length > 100) throw new HttpError(400, '密码太长了');
  const role = b.role === 'admin' ? 'admin' : 'user';
  if (role === 'admin' && admin.role !== 'superadmin') throw new HttpError(403, '只有超级管理员可以创建管理员账号');
  if (data.users.some(function (u) { return u.username.toLowerCase() === username.toLowerCase(); })) throw new HttpError(409, '这个游戏内 ID 已经有账号了');
  const pw = hashPassword(password);
  data.users.push({ id: newId('u_'), username: username, displayName: username, role: role, passwordSalt: pw.passwordSalt, passwordHash: pw.passwordHash, createdAt: nowIso() });
  bumpSave();
  const out = stateFor(admin); out.createdAccount = username;
  sendJson(res, 200, out);
}
async function handleSetUserRole(req, res, id) {
  const actor = requireSuperAdmin(req);
  const target = data.users.find(function (u) { return u.id === id; });
  if (!target) throw new HttpError(404, '找不到这个账号');
  if (target.id === actor.id) throw new HttpError(400, '不能修改自己的身份；请让另一位超级管理员操作');
  const b = await readJson(req);
  const role = String(b.role || '');
  if (['user', 'admin', 'superadmin'].indexOf(role) < 0) throw new HttpError(400, '身份无效');
  if (target.role !== role) { target.role = role; bumpSave(); }
  const out = stateFor(actor); out.roleChanged = { username: target.username, role: role };
  sendJson(res, 200, out);
}
async function handleResetAccountPassword(req, res, id) {
  const admin = requireAdmin(req);
  const target = data.users.find(function (u) { return u.id === id; });
  if (!target) throw new HttpError(404, '找不到这个账号');
  if (target.id === admin.id) throw new HttpError(400, '请用右上角的钥匙修改自己的密码');
  if (admin.role !== 'superadmin' && isAdminRole(target)) throw new HttpError(403, '只有超级管理员可以重置管理员账号的密码');
  const b = await readJson(req);
  const np = String(b.newPassword == null ? '' : b.newPassword);
  if (np.length < 6) throw new HttpError(400, '新密码至少需要 6 位');
  if (np.length > 100) throw new HttpError(400, '新密码太长了');
  const pw = hashPassword(np);
  target.passwordSalt = pw.passwordSalt; target.passwordHash = pw.passwordHash;
  for (const token of Object.keys(data.sessions)) { if (data.sessions[token] && data.sessions[token].userId === target.id) delete data.sessions[token]; }
  bumpSave();
  const out = stateFor(admin); out.resetAccount = target.username;
  sendJson(res, 200, out);
}
function readBinaryBody(req, limit) {
  return new Promise(function (resolve, reject) {
    let size = 0; const chunks = [];
    req.on('data', function (ch) {
      size += ch.length;
      if (size > limit) { reject(new HttpError(413, '图片太大了，最大 12 MB')); try { req.destroy(); } catch (e) {} return; }
      chunks.push(ch);
    });
    req.on('end', function () { resolve(Buffer.concat(chunks)); });
    req.on('error', function () { reject(new HttpError(400, '读取上传内容失败')); });
  });
}
function serveCustomBaseMap(req, res) {
  const bm = data.baseMap;
  const fp = bm && bm.file ? path.join(UPLOAD_DIR, path.basename(bm.file)) : '';
  if (!fp || !fs.existsSync(fp)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end('No custom base map'); return; }
  const st = fs.statSync(fp);
  const versioned = /[?&]v=/.test(req.url || '');
  const etag = 'W/"map-' + st.size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + '"';
  const lastModified = st.mtime.toUTCString();
  const cacheControl = versioned ? 'public, max-age=31536000, immutable' : 'public, no-cache';
  const inm = req.headers['if-none-match'];
  let notModified = false;
  if (inm) notModified = String(inm).split(',').some(function (tag) { const t = tag.trim(); return t === '*' || t === etag || t === etag.replace(/^W\//, ''); });
  else if (req.headers['if-modified-since']) { const ims = Date.parse(String(req.headers['if-modified-since'])); notModified = Number.isFinite(ims) && Math.floor(st.mtimeMs / 1000) <= Math.floor(ims / 1000); }
  const headers = Object.assign({ 'Content-Type': bm.mime || 'application/octet-stream', 'Cache-Control': cacheControl, 'ETag': etag, 'Last-Modified': lastModified, 'X-Content-Type-Options': 'nosniff' }, {});
  if (notModified) { res.writeHead(304, headers); res.end(); return; }
  res.writeHead(200, Object.assign({ 'Content-Length': st.size }, headers));
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(fp).pipe(res);
}

async function handleBaseMapUpload(req, res) {
  const admin = requireAdmin(req);
  const buf = await readBinaryBody(req, MAX_MAP_BYTES);
  if (!buf || buf.length < 32) throw new HttpError(400, '图片内容为空或不完整');
  let ext = '', mime = '';
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) { ext = 'png'; mime = 'image/png'; }
  else if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) { ext = 'jpg'; mime = 'image/jpeg'; }
  else if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') { ext = 'webp'; mime = 'image/webp'; }
  else throw new HttpError(400, '只支持 PNG、JPG 或 WebP 图片');
  let originalName = '';
  try { originalName = decodeURIComponent(String(req.headers['x-file-name'] || '')); } catch (e) { originalName = ''; }
  originalName = path.basename(originalName).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120) || ('底图.' + ext);
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const fileName = 'base-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex') + '.' + ext;
  const dest = path.join(UPLOAD_DIR, fileName), tmp = dest + '.part-' + process.pid;
  fs.writeFileSync(tmp, buf); fs.renameSync(tmp, dest);
  const version = Date.now();
  const oldFile = data.baseMap && data.baseMap.file ? path.basename(data.baseMap.file) : '';
  data.baseMap = { file: fileName, mime: mime, size: buf.length, version: version, originalName: originalName, uploadedAt: nowIso(), uploadedBy: admin.username };
  bumpSave();
  if (oldFile && oldFile !== fileName) { try { fs.unlinkSync(path.join(UPLOAD_DIR, oldFile)); } catch (e) {} }
  const out = stateFor(admin); out.baseMapResult = { uploaded: true, version: version };
  sendJson(res, 200, out);
}
async function handleBaseMapReset(req, res) {
  const admin = requireAdmin(req);
  const oldFile = data.baseMap && data.baseMap.file ? path.basename(data.baseMap.file) : '';
  data.baseMap = null;
  bumpSave();
  if (oldFile) { try { fs.unlinkSync(path.join(UPLOAD_DIR, oldFile)); } catch (e) {} }
  sendJson(res, 200, stateFor(admin));
}
function canEditItemImage(user, item) {
  if (!item || item.type !== 'building') return false;
  if (isAdminRole(user)) return true;
  return item.createdBy === user.id && (item.status === 'pending' || item.status === 'rejected');
}
function serveItemImage(req, res, id) {
  // 建筑情况图片属于公开只读数据，访客也可查看；上传 / 删除仍单独校验登录与权限。
  const item = findItem(id);
  const img = item.image;
  const fp = img && img.file ? path.join(ITEM_IMAGE_DIR, path.basename(img.file)) : '';
  if (!fp || !fs.existsSync(fp)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end('No item image'); return; }
  const st = fs.statSync(fp);
  res.writeHead(200, { 'Content-Type': img.mime || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': 'private, no-cache', 'X-Content-Type-Options': 'nosniff' });
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(fp).pipe(res);
}
async function handleItemImageUpload(req, res, id) {
  const user = requireUser(req);
  const item = findItem(id);
  if (item.type !== 'building') throw new HttpError(400, '只能为建筑上传情况图片');
  if (!canEditItemImage(user, item)) throw new HttpError(403, '只有管理员，或待审批/已驳回建筑的提交人，可以上传情况图片');
  const buf = await readBinaryBody(req, MAX_ITEM_IMAGE_BYTES);
  if (!buf || buf.length < 32) throw new HttpError(400, '图片内容为空或不完整');
  let ext = '', mime = '';
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) { ext = 'png'; mime = 'image/png'; }
  else if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) { ext = 'jpg'; mime = 'image/jpeg'; }
  else if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') { ext = 'webp'; mime = 'image/webp'; }
  else throw new HttpError(400, '只支持 PNG、JPG 或 WebP 图片');
  let originalName = '';
  try { originalName = decodeURIComponent(String(req.headers['x-file-name'] || '')); } catch (e) { originalName = ''; }
  originalName = path.basename(originalName).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120) || ('建筑情况图片.' + ext);
  fs.mkdirSync(ITEM_IMAGE_DIR, { recursive: true });
  const fileName = 'item-' + Date.now() + '-' + crypto.randomBytes(6).toString('hex') + '.' + ext;
  const dest = path.join(ITEM_IMAGE_DIR, fileName), tmp = dest + '.part-' + process.pid;
  fs.writeFileSync(tmp, buf); fs.renameSync(tmp, dest);
  item.image = { file: fileName, mime: mime, size: buf.length, version: Date.now(), originalName: originalName, uploadedAt: nowIso(), uploadedBy: user.username, uploadedByName: user.displayName };
  addHistory(item, user, 'image_upload', '上传建筑情况图片');
  bumpSave();
  sendJson(res, 200, stateFor(user));
}
async function handleItemImageDelete(req, res, id) {
  const user = requireUser(req);
  const item = findItem(id);
  if (item.type !== 'building') throw new HttpError(400, '只能移除建筑情况图片');
  if (!canEditItemImage(user, item)) throw new HttpError(403, '只有管理员，或待审批/已驳回建筑的提交人，可以移除情况图片');
  if (!item.image) return sendJson(res, 200, stateFor(user));
  delete item.image;
  addHistory(item, user, 'image_remove', '移除建筑情况图片');
  bumpSave();
  sendJson(res, 200, stateFor(user));
}
/* ————————————————————— 悬赏任务（管理员发布，地图显示） ————————————————————— */
function cleanTaskDescription(v) {
  return String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
function validTaskTitle(v) {
  const s = cleanName(v);
  if (!s) throw new HttpError(400, '请填写任务标题');
  if (s.length > 40) throw new HttpError(400, '任务标题最多 40 个字');
  return s;
}
function validTaskReward(v) {
  const s = cleanName(v);
  if (!s) throw new HttpError(400, '请填写任务报酬');
  if (s.length > 60) throw new HttpError(400, '任务报酬最多 60 个字');
  return s;
}
function validTaskDescription(v) {
  const s = cleanTaskDescription(v);
  if (!s) throw new HttpError(400, '请填写任务说明');
  if (s.length > 500) throw new HttpError(400, '任务说明最多 500 个字');
  return s;
}
function findTask(id) {
  const t = data.tasks.find(function (x) { return x.id === id; });
  if (!t) throw new HttpError(404, '找不到这个任务，可能已被删除');
  return t;
}
function unlinkTaskImage(task) {
  const f = task && task.image && task.image.file ? path.basename(String(task.image.file)) : '';
  if (!f) return;
  try { fs.unlinkSync(path.join(TASK_IMAGE_DIR, f)); } catch (e) {}
}
async function handleCreateTask(req, res) {
  const admin = requireAdmin(req);
  const b = await readJson(req);
  const title = validTaskTitle(b.title);
  const reward = validTaskReward(b.reward);
  const description = validTaskDescription(b.description);
  const x = Number(b.x), y = Number(b.y);
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > MAP_W || y < 0 || y > MAP_H) throw new HttpError(400, '请在地图上选择任务位置');
  const now = nowIso();
  const task = { id: newId('t_'), title: title, description: description, reward: reward, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, createdBy: admin.id, createdAt: now, updatedAt: now, image: null, claimedBy: null, claimedAt: null };
  data.tasks.push(task);
  bumpSave();
  const out = stateFor(admin); out.taskId = task.id;
  sendJson(res, 200, out);
}
async function handlePatchTask(req, res, id) {
  const admin = requireAdmin(req);
  const task = findTask(id);
  const b = await readJson(req);
  task.title = b.title === undefined ? task.title : validTaskTitle(b.title);
  task.reward = b.reward === undefined ? task.reward : validTaskReward(b.reward);
  task.description = b.description === undefined ? task.description : validTaskDescription(b.description);
  task.updatedAt = nowIso();
  bumpSave();
  const out = stateFor(admin); out.taskId = task.id;
  sendJson(res, 200, out);
}
async function handleClaimTask(req, res, id) {
  const user = requireUser(req);
  if (user.role !== 'user') throw new HttpError(403, '只有普通用户可以接取任务；管理员可以取消他人的接取');
  const task = findTask(id);
  if (task.claimedBy) {
    if (task.claimedBy === user.id) throw new HttpError(409, '你已经接取了这个任务');
    const who = data.users.find(function (u) { return u.id === task.claimedBy; });
    throw new HttpError(409, '这个任务已经被 ' + (who ? who.displayName : '其他玩家') + ' 接取了');
  }
  const now = nowIso();
  task.claimedBy = user.id; task.claimedAt = now; task.updatedAt = now;
  bumpSave();
  const out = stateFor(user); out.taskId = task.id;
  sendJson(res, 200, out);
}
async function handleReleaseTaskClaim(req, res, id) {
  const user = requireUser(req);
  const task = findTask(id);
  if (!task.claimedBy) { const out = stateFor(user); out.taskId = task.id; return sendJson(res, 200, out); }
  const isAdminActor = isAdminRole(user);
  const isClaimant = task.claimedBy === user.id && user.role === 'user';
  if (!isAdminActor && !isClaimant) throw new HttpError(403, '只有接取人或管理员可以取消接取');
  task.claimedBy = null; task.claimedAt = null; task.updatedAt = nowIso();
  bumpSave();
  const out = stateFor(user); out.taskId = task.id;
  sendJson(res, 200, out);
}
async function handleDeleteTask(req, res, id) {
  const admin = requireAdmin(req);
  const task = findTask(id);
  unlinkTaskImage(task);
  data.tasks.splice(data.tasks.indexOf(task), 1);
  bumpSave();
  const out = stateFor(admin); out.deletedTaskId = id;
  sendJson(res, 200, out);
}
async function handleTaskImageUpload(req, res, id) {
  const admin = requireAdmin(req);
  const task = findTask(id);
  const buf = await readBinaryBody(req, MAX_ITEM_IMAGE_BYTES);
  if (!buf || buf.length < 32) throw new HttpError(400, '图片内容为空或不完整');
  let ext = '', mime = '';
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) { ext = 'png'; mime = 'image/png'; }
  else if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) { ext = 'jpg'; mime = 'image/jpeg'; }
  else if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') { ext = 'webp'; mime = 'image/webp'; }
  else throw new HttpError(400, '只支持 PNG、JPG 或 WebP 图片');
  let originalName = '';
  try { originalName = decodeURIComponent(String(req.headers['x-file-name'] || '')); } catch (e) { originalName = ''; }
  originalName = path.basename(originalName).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120) || ('任务配图.' + ext);
  fs.mkdirSync(TASK_IMAGE_DIR, { recursive: true });
  const fileName = 'task-' + Date.now() + '-' + crypto.randomBytes(6).toString('hex') + '.' + ext;
  const dest = path.join(TASK_IMAGE_DIR, fileName), tmpPath = dest + '.part-' + process.pid;
  fs.writeFileSync(tmpPath, buf); fs.renameSync(tmpPath, dest);
  const oldFile = task.image && task.image.file ? path.basename(task.image.file) : '';
  task.image = { file: fileName, mime: mime, size: buf.length, version: Date.now(), originalName: originalName, uploadedAt: nowIso(), uploadedBy: admin.username, uploadedByName: admin.displayName };
  task.updatedAt = nowIso();
  bumpSave();
  if (oldFile && oldFile !== fileName) { try { fs.unlinkSync(path.join(TASK_IMAGE_DIR, oldFile)); } catch (e) {} }
  const out = stateFor(admin); out.taskId = task.id;
  sendJson(res, 200, out);
}
async function handleTaskImageDelete(req, res, id) {
  const admin = requireAdmin(req);
  const task = findTask(id);
  if (task.image) { unlinkTaskImage(task); delete task.image; task.updatedAt = nowIso(); bumpSave(); }
  const out = stateFor(admin); out.taskId = task.id;
  sendJson(res, 200, out);
}
function serveTaskImage(req, res, id) {
  requireUser(req);
  let task;
  try { task = findTask(id); } catch (e) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end('No task image'); return; }
  const img = task.image;
  const fp = img && img.file ? path.join(TASK_IMAGE_DIR, path.basename(img.file)) : '';
  if (!fp || !fs.existsSync(fp)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end('No task image'); return; }
  const st = fs.statSync(fp);
  res.writeHead(200, { 'Content-Type': img.mime || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' });
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(fp).pipe(res);
}
async function handleLogout(req, res) {
  clearSession(req, res);
  sendJson(res, 200, { ok: true });
}
async function handlePassword(req, res) {
  const user = requireUser(req);
  const b = await readJson(req);
  if (!verifyPassword(user, String(b.currentPassword || ''))) throw new HttpError(400, '当前密码不正确');
  const np = String(b.newPassword || '');
  if (np.length < 6) throw new HttpError(400, '新密码至少需要 6 位');
  if (np.length > 100) throw new HttpError(400, '新密码太长了');
  const pw = hashPassword(np);
  user.passwordSalt = pw.passwordSalt; user.passwordHash = pw.passwordHash;
  saveData();
  sendJson(res, 200, stateFor(user));
}

async function handleLegendUpdate(req, res) {
  const admin = requireAdmin(req);
  const b = await readJson(req);
  if (!Array.isArray(b.entries)) throw new HttpError(400, '图例数据格式不正确');
  const byId = new Map(b.entries.map(function (e) { return [e && e.id, e]; }));
  for (const entry of data.legend) {
    const incoming = byId.get(entry.id);
    if (!incoming) continue;
    const name = cleanName(incoming.name);
    if (!name) throw new HttpError(400, '图例类别名称不能为空');
    if (name.length > 12) throw new HttpError(400, '图例类别名称最多 12 个字');
    entry.name = name;
  }
  bumpSave();
  sendJson(res, 200, stateFor(admin));
}

function clamp7(v, a, b) { return Math.max(a, Math.min(b, v)); }
function nearestLegendCategory(hex) {
  const raw = String(hex || '').replace('#', '').toLowerCase();
  const norm = raw.length === 3 ? raw.split('').map(function (c) { return c + c; }).join('') : raw;
  const exact = data.legend.find(function (e) { return e.color.toLowerCase().replace('#', '') === norm; });
  if (exact) return exact;
  let n = /^[0-9a-f]{6}$/i.test(norm) ? parseInt(norm, 16) : 0xF5EFE0;
  let best = data.legend[0], bd = Infinity;
  for (const e of data.legend) {
    const en = parseInt(e.color.replace('#', ''), 16);
    const d = ((n >> 16 & 255) - (en >> 16 & 255)) ** 2 + ((n >> 8 & 255) - (en >> 8 & 255)) ** 2 + ((n & 255) - (en & 255)) ** 2;
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}
async function handleImportLegacy(req, res) {
  const admin = requireAdmin(req);
  const b = await readJson(req);
  const proj = b && b.project && typeof b.project === 'object' ? b.project : b;
  if (!proj || proj.app !== 'mc-plan-board' || proj.version !== 1 || !Array.isArray(proj.items)) {
    throw new HttpError(400, '这不是旧版「雪原聚落规划台」的工程 JSON（需要 app=mc-plan-board、version=1）');
  }
  if (proj.items.length === 0) throw new HttpError(400, '工程里没有可导入的标注');
  if (proj.items.length > 1000) throw new HttpError(400, '一次导入的标注太多（最多 1000 条）');
  const now = nowIso();
  const existingLegacy = new Set(data.items.map(function (i) { return i.legacyId; }).filter(Boolean));
  let imported = 0, skipped = 0, duplicates = 0;
  for (const old of proj.items) {
    if (!old || typeof old !== 'object') { skipped++; continue; }
    if (old.type !== 'building' && old.type !== 'road' && old.type !== 'zone') { skipped++; continue; }
    if (old.id && existingLegacy.has(String(old.id))) { duplicates++; continue; }
    try {
      const cat = nearestLegendCategory(old.color);
      const item = {
        id: newId('i_'), type: old.type, categoryId: cat.id, status: old.type === 'zone' ? 'zoning' : 'imported',
        createdBy: admin.id, createdAt: now, updatedAt: now,
        history: [{ at: now, by: admin.id, byName: admin.displayName, action: 'import', note: '从旧工程 JSON 导入（' + String(proj.title || '雪原聚落规划图').slice(0, 30) + '）' }]
      };
      if (old.type === 'building') {
        const x = Number(old.x), y = Number(old.y);
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > MAP_W || y < 0 || y > MAP_H) { skipped++; continue; }
        item.name = validName(old.name || '未命名建筑');
        item.purpose = validPurpose(old.use || old.purpose || '');
        item.x = Math.round(x * 10) / 10; item.y = Math.round(y * 10) / 10;
        item.labelScale = clamp7(Number(old.labelScale) || 1, 0.3, 2.0);
        item.labelSide = (old.labelSide === 'left' || old.labelSide === 'right') ? old.labelSide : 'auto';
      } else if (old.type === 'road') {
        item.name = String(old.name == null ? '' : old.name).trim().slice(0, 40);
        item.purpose = validPurpose(old.use || '');
        item.points = validPoints(old.points);
        item.width = clamp7(Number(old.width) || 24, 4, 100);
      } else {
        item.name = String(old.name == null ? '' : old.name).trim().slice(0, 40);
        item.purpose = validPurpose(old.use || '');
        item.points = validPoints(old.points);
        if (item.points.length < 3) { skipped++; continue; }
      }
      if (old.id) { item.legacyId = String(old.id).slice(0, 64); existingLegacy.add(item.legacyId); }
      data.items.push(item); imported++;
    } catch (err) { skipped++; }
  }
  if (imported > 0) bumpSave();
  const out = stateFor(admin);
  out.importResult = { imported: imported, skipped: skipped, duplicates: duplicates, total: proj.items.length };
  sendJson(res, 200, out);
}

/* ————————————————————— 规划条目接口 ————————————————————— */
async function handleCreateItem(req, res) {
  const user = requireUser(req);
  const b = await readJson(req);
  const isAdmin = isAdminRole(user);
  if (b.type !== 'building' && b.type !== 'road' && b.type !== 'zone') throw new HttpError(400, '只能提交建筑、道路或区域');
  if ((b.type === 'road' || b.type === 'zone') && !isAdmin) throw new HttpError(403, '只有管理员可以规划道路和区域');
  let categoryId = 'planning', targetCategoryId = null;
  if (isAdmin) categoryId = b.categoryId === undefined || b.categoryId === null || b.categoryId === '' ? 'planning' : validCategoryId(b.categoryId);
  else targetCategoryId = validTargetCategoryId(b.targetCategoryId);
  const status = isAdmin ? (b.type === 'zone' ? ZONE_STATUS : 'in_progress') : 'pending';
  const base = { id: newId('i_'), type: b.type, name: validName(b.name), purpose: validPurpose(b.purpose), categoryId: categoryId, status: status, createdBy: user.id, createdAt: nowIso(), updatedAt: nowIso(), history: [] };
  if (b.type === 'building') {
    const x = Number(b.x), y = Number(b.y);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > MAP_W || y < 0 || y > MAP_H) throw new HttpError(400, '建筑坐标超出地图范围');
    base.x = Math.round(x * 10) / 10; base.y = Math.round(y * 10) / 10;
    if (isAdmin) {
      const ls = Number(b.labelScale);
      base.labelScale = Number.isFinite(ls) && ls > 0 ? clamp7(ls, 0.3, 2.0) : 1;
      base.labelSide = (b.labelSide === 'left' || b.labelSide === 'right') ? b.labelSide : 'auto';
    } else {
      base.labelScale = 0.4; base.labelSide = 'auto';
      base.targetCategoryId = targetCategoryId;
      base.range = validRange(b.range);
    }
  } else if (b.type === 'road') {
    base.points = validPoints(b.points);
    base.width = isAdmin ? clamp7(Number(b.width) || 24, 4, 100) : 24;
  } else {
    base.points = validPoints(b.points);
    if (base.points.length < 3) throw new HttpError(400, '区域至少需要三个边界点');
  }
  addHistory(base, user, 'submit', isAdmin ? '管理员直接创建' : '');
  data.items.push(base);
  bumpSave();
  sendJson(res, 200, stateFor(user));
}

async function handlePatchItem(req, res, id) {
  const user = requireUser(req);
  const item = findItem(id);
  const own = item.createdBy === user.id;
  const editableByOwner = own && (item.status === 'pending' || item.status === 'rejected');
  if (!isAdminRole(user) && !editableByOwner) throw new HttpError(403, '当前状态不能修改这条规划');
  const b = await readJson(req);
  const metaSnapshot = function () { return JSON.stringify({ name: item.name, purpose: item.purpose, categoryId: item.categoryId, targetCategoryId: item.targetCategoryId, labelScale: item.labelScale, labelSide: item.labelSide, width: item.width }); };
  const geomSnapshot = function () { return JSON.stringify(item.type === 'building' ? { x: item.x, y: item.y } : { points: item.points }); };
  const metaBefore = metaSnapshot(), geomBefore = geomSnapshot();
  validateItemFields(b, item);
  if (isAdminRole(user)) {
    if (b.categoryId !== undefined) item.categoryId = validCategoryId(b.categoryId);
    if (item.type === 'building' && b.targetCategoryId !== undefined) item.targetCategoryId = validTargetCategoryId(b.targetCategoryId);
    if (item.type === 'building') {
      if (b.x !== undefined || b.y !== undefined) {
        const x = b.x !== undefined ? Number(b.x) : Number(item.x);
        const y = b.y !== undefined ? Number(b.y) : Number(item.y);
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > MAP_W || y < 0 || y > MAP_H) throw new HttpError(400, '建筑位置超出地图范围');
        item.x = Math.round(x * 10) / 10; item.y = Math.round(y * 10) / 10;
      }
      if (b.labelScale !== undefined) {
        const ls = Number(b.labelScale);
        if (!Number.isFinite(ls)) throw new HttpError(400, '标签大小必须是数字');
        item.labelScale = clamp7(ls, 0.3, 2.0);
      }
      if (b.labelSide !== undefined) {
        if (b.labelSide !== 'auto' && b.labelSide !== 'left' && b.labelSide !== 'right') throw new HttpError(400, '标签位置无效');
        item.labelSide = b.labelSide;
      }
    } else if (item.type === 'road') {
      if (b.points !== undefined) item.points = validPoints(b.points);
      if (b.width !== undefined) {
        const w = Number(b.width);
        if (!Number.isFinite(w)) throw new HttpError(400, '道路宽度必须是数字');
        item.width = clamp7(w, 4, 100);
      }
    } else if (item.type === 'zone' && b.points !== undefined) {
      const pts = validPoints(b.points);
      if (pts.length < 3) throw new HttpError(400, '区域至少需要三个边界点');
      item.points = pts;
    }
  } else if (item.type === 'building' && b.targetCategoryId !== undefined) {
    item.targetCategoryId = validTargetCategoryId(b.targetCategoryId);
  }
  const metaAfter = metaSnapshot(), geomAfter = geomSnapshot();
  if (metaAfter !== metaBefore || geomAfter !== geomBefore) {
    const onlyMoved = geomAfter !== geomBefore && metaAfter === metaBefore;
    const onlyResized = onlyMoved && item.type === 'zone' && b.resize === true;
    addHistory(item, user, onlyResized ? 'resize' : (onlyMoved ? 'move' : 'edit'), '');
    bumpSave();
  }
  sendJson(res, 200, stateFor(user));
}

async function handleAction(req, res, id) {
  const user = requireUser(req);
  const item = findItem(id);
  const b = await readJson(req);
  const action = String(b.action || '');
  const isAdmin = isAdminRole(user);
  const own = item.createdBy === user.id;
  const note = b.note == null ? '' : cleanName(b.note);
  const now = nowIso();
  const needStatus = function (allowed) {
    if (!allowed.includes(item.status)) throw new HttpError(409, '当前状态（' + STATUS_LABEL[item.status] + '）不能执行这个操作，请刷新页面');
  };
  if (item.type === 'zone') throw new HttpError(400, '区域规划由管理员直接绘制和管理，不参与审批或验收流程');

  if (action === 'resubmit') {
    if (!own) throw new HttpError(403, '只有提交人可以重新提交');
    needStatus(['rejected']);
    item.status = 'pending';
    applyCategoryForStatus(item, 'pending');
    addHistory(item, user, 'resubmit', validNote(note, false));
  } else if (action === 'request_acceptance') {
    if (!own) throw new HttpError(403, '只有提交人可以申请验收');
    needStatus(['in_progress']);
    item.status = 'acceptance_pending';
    applyCategoryForStatus(item, 'acceptance_pending');
    addHistory(item, user, 'acceptance_request', validNote(note, false));
  } else if (action === 'approve') {
    if (!isAdmin) throw new HttpError(403, '只有管理员可以审批');
    needStatus(['pending']);
    item.status = 'in_progress';
    applyCategoryForStatus(item, 'in_progress');
    addHistory(item, user, 'approve', validNote(note, false));
  } else if (action === 'reject') {
    if (!isAdmin) throw new HttpError(403, '只有管理员可以驳回');
    needStatus(['pending']);
    const reason = validNote(note, true);
    item.status = 'rejected';
    applyCategoryForStatus(item, 'rejected');
    addHistory(item, user, 'reject', reason);
  } else if (action === 'accept_completion') {
    if (!isAdmin) throw new HttpError(403, '只有管理员可以验收');
    needStatus(['acceptance_pending']);
    item.status = 'completed';
    applyCategoryForStatus(item, 'completed');
    addHistory(item, user, 'acceptance_pass', validNote(note, false));
  } else if (action === 'reject_completion') {
    if (!isAdmin) throw new HttpError(403, '只有管理员可以退回验收');
    needStatus(['acceptance_pending']);
    const reason = validNote(note, true);
    item.status = 'in_progress';
    applyCategoryForStatus(item, 'in_progress');
    addHistory(item, user, 'acceptance_fail', reason);
  } else if (action === 'admin_set_status') {
    if (!isAdmin) throw new HttpError(403, '只有管理员可以直接设置状态');
    const target = String(b.status || '');
    if (!STATUSES.includes(target) || target === ZONE_STATUS) throw new HttpError(400, '目标状态无效');
    if (target === item.status) throw new HttpError(409, '现在已经是「' + STATUS_LABEL[target] + '」了');
    if (target === 'rejected' && !validNote(note, true)) throw new HttpError(400, '请填写驳回原因');
    const oldStatus = item.status;
    item.status = target;
    applyCategoryForStatus(item, target);
    addHistory(item, user, 'admin_set_status', target === 'rejected' ? validNote(note, true) : validNote(note, false), { from: oldStatus, to: target });
  } else {
    throw new HttpError(400, '不支持的操作');
  }
  bumpSave();
  sendJson(res, 200, stateFor(user));
}
async function handleDeleteItem(req, res, id) {
  const user = requireUser(req);
  const idx = data.items.findIndex(function (i) { return i.id === id; });
  if (idx < 0) throw new HttpError(404, '找不到这条规划，可能已被删除');
  const item = data.items[idx];
  const ownEditable = item.createdBy === user.id && (item.status === 'pending' || item.status === 'rejected');
  if (!isAdminRole(user) && !ownEditable) throw new HttpError(403, '只有管理员，或待审批/已驳回的提交人，可以删除这条规划');
  data.items.splice(idx, 1);
  bumpSave();
  sendJson(res, 200, stateFor(user));
}



async function handleRestoreItem(req, res, id) {
  const admin = requireAdmin(req);
  if (data.items.some(function (i) { return i.id === id; })) throw new HttpError(409, '这个条目现在已存在，不能重复恢复');
  const b = await readJson(req);
  const s = b && b.item && typeof b.item === 'object' ? b.item : null;
  if (!s || s.id !== id) throw new HttpError(400, '恢复快照无效');
  if (s.type !== 'building' && s.type !== 'road' && s.type !== 'zone') throw new HttpError(400, '恢复快照类型无效');
  if (!Array.isArray(s.history)) throw new HttpError(400, '恢复快照缺少经过记录');
  const cat = validCategoryId(s.categoryId);
  const purpose = validPurpose(s.purpose || '');
  const createdAt = String(s.createdAt || nowIso()), updatedAt = String(s.updatedAt || createdAt);
  const creator = data.users.find(function (u) { return u.id === s.createdBy; });
  const status = s.type === 'zone' ? ZONE_STATUS : (STATUSES.includes(s.status) && s.status !== ZONE_STATUS ? s.status : 'in_progress');
  const base = { id: id, type: s.type, name: '', purpose: purpose, categoryId: cat, status: status, createdBy: creator ? creator.id : admin.id, createdAt: createdAt, updatedAt: updatedAt, history: JSON.parse(JSON.stringify(s.history)) };
  if (s.legacyId) base.legacyId = String(s.legacyId).slice(0, 64);
  if (s.type === 'building') {
    const x = Number(s.x), y = Number(s.y);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > MAP_W || y < 0 || y > MAP_H) throw new HttpError(400, '恢复的建筑位置无效');
    base.name = validName(s.name); base.x = Math.round(x * 10) / 10; base.y = Math.round(y * 10) / 10;
    const ls = Number(s.labelScale); base.labelScale = Number.isFinite(ls) && ls > 0 ? clamp7(ls, 0.3, 2.0) : 1;
    base.labelSide = (s.labelSide === 'left' || s.labelSide === 'right') ? s.labelSide : 'auto';
    if (s.targetCategoryId !== undefined) base.targetCategoryId = validTargetCategoryId(s.targetCategoryId);
    if (s.range !== undefined && base.status !== 'completed') base.range = validRange(s.range);
    if (s.image && typeof s.image === 'object' && s.image.file) {
      const imgFile = path.basename(String(s.image.file));
      if (fs.existsSync(path.join(ITEM_IMAGE_DIR, imgFile))) {
        base.image = { file: imgFile, mime: String(s.image.mime || 'image/jpeg'), size: Number(s.image.size) || 0, version: Number(s.image.version) || Date.now(), originalName: String(s.image.originalName || '建筑情况图片').slice(0, 120), uploadedAt: String(s.image.uploadedAt || nowIso()), uploadedBy: String(s.image.uploadedBy || '') };
      }
    }
  } else {
    base.name = String(s.name == null ? '' : s.name).trim().slice(0, 40);
    base.points = validPoints(s.points);
    if (s.type === 'zone') { if (base.points.length < 3) throw new HttpError(400, '恢复的区域至少需要三个边界点'); }
    else { const w = Number(s.width); base.width = Number.isFinite(w) && w > 0 ? clamp7(w, 4, 100) : 24; }
  }
  data.items.push(base);
  bumpSave();
  sendJson(res, 200, stateFor(admin));
}

/* ————————————————————— API 路由 ————————————————————— */
async function handleApi(req, res, url) {
  const p = url.pathname;
  const method = req.method || 'GET';
  if (p === '/api/health' && method === 'GET') return sendJson(res, 200, { ok: true, rev: data.rev, now: nowIso() });
  if (p === '/api/public-rev' && method === 'GET') return sendJson(res, 200, { ok: true, rev: data.rev });
  if (p === '/api/public-state' && method === 'GET') return sendJson(res, 200, stateForGuest());
  if (p === '/api/rev' && method === 'GET') {
    const revUser = currentUser(req);
    if (!revUser) throw new HttpError(401, '请先登录');
    return sendJson(res, 200, { ok: true, rev: data.rev });
  }
  if (p === '/api/state' && method === 'GET') {
    const user = currentUser(req);
    if (!user) throw new HttpError(401, '请先登录');
    return sendJson(res, 200, stateFor(user));
  }
  if (p === '/api/tasks' && method === 'POST') return await handleCreateTask(req, res);
  const timg = p.match(/^\/api\/tasks\/([^/]+)\/image$/);
  if (timg) {
    const tid = decodeURIComponent(timg[1]);
    if (method === 'GET' || method === 'HEAD') return serveTaskImage(req, res, tid);
    if (method === 'POST') return await handleTaskImageUpload(req, res, tid);
    if (method === 'DELETE') return await handleTaskImageDelete(req, res, tid);
  }
  const tclaim = p.match(/^\/api\/tasks\/([^/]+)\/claim$/);
  if (tclaim) {
    const cid = decodeURIComponent(tclaim[1]);
    if (method === 'POST') return await handleClaimTask(req, res, cid);
    if (method === 'DELETE') return await handleReleaseTaskClaim(req, res, cid);
  }
  const tmatch = p.match(/^\/api\/tasks\/([^/]+)$/);
  if (tmatch) {
    const tid = decodeURIComponent(tmatch[1]);
    if (method === 'PATCH') return await handlePatchTask(req, res, tid);
    if (method === 'DELETE') return await handleDeleteTask(req, res, tid);
  }
  if (p === '/api/questionnaire' && method === 'GET') return sendJson(res, 200, { ok: true, questions: qnSchema });
  if (p === '/api/questionnaires' && method === 'POST') return await handleQuestionnaireSubmit(req, res);
  if (p === '/api/questionnaires' && method === 'GET') return await handleQuestionnaireList(req, res);
  const qdm = p.match(/^\/api\/questionnaires\/([^/]+)$/);
  if (qdm && method === 'DELETE') return await handleQuestionnaireDelete(req, res, decodeURIComponent(qdm[1]));
  if (p === '/api/login' && method === 'POST') return await handleLogin(req, res);
  if (p === '/api/logout' && method === 'POST') return await handleLogout(req, res);
  if (p === '/api/account/password' && method === 'POST') return await handlePassword(req, res);
  if (p === '/api/users' && method === 'POST') return await handleCreateAccount(req, res);
  const urm = p.match(/^\/api\/users\/([^/]+)\/role$/);
  if (urm && method === 'POST') return await handleSetUserRole(req, res, decodeURIComponent(urm[1]));
  const um = p.match(/^\/api\/users\/([^/]+)\/password$/);
  if (um && method === 'POST') return await handleResetAccountPassword(req, res, decodeURIComponent(um[1]));
  if (p === '/api/map-base' && (method === 'GET' || method === 'HEAD')) return serveCustomBaseMap(req, res);
  if (p === '/api/map-base' && method === 'POST') return await handleBaseMapUpload(req, res);
  if (p === '/api/map-base/reset' && method === 'POST') return await handleBaseMapReset(req, res);
  if (p === '/api/legend' && method === 'POST') return await handleLegendUpdate(req, res);
  if (p === '/api/import-legacy' && method === 'POST') return await handleImportLegacy(req, res);
  if (p === '/api/items' && method === 'POST') return await handleCreateItem(req, res);
  const im = p.match(/^\/api\/items\/([^/]+)\/image$/);
  if (im) {
    const imgId = decodeURIComponent(im[1]);
    if (method === 'GET' || method === 'HEAD') return serveItemImage(req, res, imgId);
    if (method === 'POST') return await handleItemImageUpload(req, res, imgId);
    if (method === 'DELETE') return await handleItemImageDelete(req, res, imgId);
  }
  const m = p.match(/^\/api\/items\/([^/]+)(?:\/(actions|restore))?$/);
  if (m) {
    const id = decodeURIComponent(m[1]);
    if (m[2] === 'actions' && method === 'POST') return await handleAction(req, res, id);
    if (m[2] === 'restore' && method === 'POST') return await handleRestoreItem(req, res, id);
    if (!m[2] && method === 'PATCH') return await handlePatchItem(req, res, id);
    if (!m[2] && method === 'DELETE') return await handleDeleteItem(req, res, id);
  }
  throw new HttpError(404, '接口不存在');
}

/* ————————————————————— 静态文件 ————————————————————— */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8'
};
function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end('Method Not Allowed'); return; }
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch (e) { res.writeHead(400); res.end('Bad Request'); return; }
  if (pathname === '/') pathname = '/index.html';
  const file = path.resolve(PUBLIC_DIR, '.' + pathname);
  if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.stat(file, function (err, st) {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not Found'); return; }
    const ext = path.extname(file).toLowerCase();
    const etag = ext === '.html'
      ? 'W/"html-' + st.size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + '-' + crypto.createHash('sha1').update(SITE_TITLE + '|' + AUTH_BG).digest('hex').slice(0, 8) + '"'
      : 'W/"' + st.size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + '"';
    const lastModified = st.mtime.toUTCString();
    // 版本化静态资源（?v=...）可长期缓存；HTML 每次协商，其余资源走 ETag / Last-Modified 校验。
    const versioned = /[?&]v=/.test(url.search || '');
    const cacheControl = ext === '.html' ? 'no-cache' : (versioned ? 'public, max-age=31536000, immutable' : 'public, max-age=86400, must-revalidate');
    let notModified = false;
    const inm = req.headers['if-none-match'];
    if (inm) {
      notModified = String(inm).split(',').some(function (tag) { const t = tag.trim(); return t === '*' || t === etag || t === etag.replace(/^W\//, ''); });
    } else if (req.headers['if-modified-since']) {
      const ims = Date.parse(String(req.headers['if-modified-since']));
      notModified = Number.isFinite(ims) && Math.floor(st.mtimeMs / 1000) <= Math.floor(ims / 1000);
    }
    const cacheHeaders = { 'Cache-Control': cacheControl, 'ETag': etag, 'Last-Modified': lastModified };
    if (notModified) { res.writeHead(304, cacheHeaders); res.end(); return; }
    if (ext === '.html') {
      fs.readFile(file, 'utf8', function (readErr, raw) {
        if (readErr) { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Read Error'); return; }
        let html = raw;
        if (SITE_TITLE_HTML !== DEFAULT_SITE_TITLE) {
          html = html.replaceAll('东北小巴黎规划地图', SITE_MAP_TITLE_HTML).replaceAll('东北小巴黎规划台', SITE_TITLE_HTML);
        }
        if (AUTH_BG_STYLE) html = html.replace('</head>', AUTH_BG_STYLE + '\n</head>');
        const body = Buffer.from(html, 'utf8');
        res.writeHead(200, Object.assign({
          'Content-Type': MIME[ext] || 'text/html; charset=utf-8',
          'Content-Length': body.length
        }, cacheHeaders));
        res.end(req.method === 'HEAD' ? undefined : body);
      });
      return;
    }
    res.writeHead(200, Object.assign({
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size
    }, cacheHeaders));
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(file).pipe(res);
  });
}

/* ————————————————————— 服务器 ————————————————————— */
const server = http.createServer(async function (req, res) {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else serveStatic(req, res, url);
  } catch (err) {
    if (res.headersSent) { try { res.end(); } catch (e) {} return; }
    if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message });
    console.error('[server error]', err);
    sendJson(res, 500, { error: '服务器内部错误，请稍后再试' });
  }
});
server.requestTimeout = 30000;
server.headersTimeout = 35000;
server.listen(PORT, HOST, function () {
  console.log(SITE_TITLE + '已启动: http://localhost:' + PORT);
  if (seededAdmin) console.log('管理员账号: ' + ADMIN_USERNAME + '  初始密码: ' + (process.env.ADMIN_PASSWORD ? '（使用 ADMIN_PASSWORD 环境变量）' : ADMIN_PASSWORD) + '  请登录后修改密码');
  console.log('数据文件: ' + DATA_FILE);
});
