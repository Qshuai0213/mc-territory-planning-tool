/*
 * CloudBase 云函数：api
 * - 数据：PostgreSQL 表 px_state（id / value jsonb / updated_at）
 * - 用户：表 px_users（id / username / pass / created_at）
 * - 登录：HMAC 签名 token，前端放 localStorage，Authorization: Bearer <token>
 * - 权限：公司归属 ownerId；只有属主或站长口令能改
 */
const crypto = require("crypto");
const localdb = require("./local-db.cjs");


const TABLE = "px_state";
const USERS = "px_users";
const INVITES = "px_invites";
const SITE = "px_site";
const SHOPS = "px_shops";
const BACKUPS = "px_backups";
const FEEDBACK = "px_feedback";
const AUDIT = "px_audit";
const SECRET = process.env.AUTH_SECRET || process.env.ADMIN_KEY || "px-local-secret";
const ADMIN_KEY = process.env.ADMIN_KEY || "";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type,x-admin-key,authorization",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Content-Type": "application/json; charset=utf-8"
};

/* ---------------- 基础工具 ---------------- */
const num = (v, d = 0) => (isFinite(Number(v)) ? Number(v) : d);
const uid = (p) => (p || "u") + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const ok = (o, status = 200) => ({ statusCode: status, headers: CORS, body: JSON.stringify(o) });
const bad = (msg, status = 400) => ok({ ok: false, error: msg }, status);

const b64 = (s) => Buffer.from(s).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (s) => Buffer.from(String(s).replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
const hmac = (s) => crypto.createHmac("sha256", SECRET).update(s).digest("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function signToken(user, isAdmin) {
  const payload = b64(JSON.stringify({
    u: user.id,
    n: user.username,
    a: isAdmin ? 1 : 0,
    tv: Number(user.tv) || 0,
    exp: Date.now() + 30 * 864e5
  }));
  return payload + "." + hmac(payload);
}

function verifyToken(t) {
  if (!t || t.indexOf(".") < 0) return null;
  const [p, sig] = t.split(".");
  if (!p || !sig || sig !== hmac(p)) return null;
  try {
    const o = JSON.parse(unb64(p));
    if (o.exp && Date.now() > o.exp) return null;
    return o;
  } catch (e) {
    return null;
  }
}

function hashPw(pw, salt) {
  const s = salt || crypto.randomBytes(8).toString("hex");
  return s + "$" + crypto.scryptSync(String(pw), s, 32).toString("hex");
}
function checkPw(pw, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 2) return false;
  return hashPw(pw, parts[0]).split("$")[1] === parts[1];
}

/* ---------------- 本地 JSON 存储适配（代替云数据库 PostgREST） ---------------- */
const pgSelect = async (table, query) => localdb.select(table, query);
const pgInsert = async (table, row, prefer) => localdb.insert(table, row, prefer);
const pgPatch = async (table, query, patch) => localdb.patch(table, query, patch);
const pgDelete = async (table, query) => localdb.delete(table, query);

/* ---------------- 状态读写 ---------------- */
const seed = () => ({
  site: { name: "像素聚落 · 股权交易所" },
  companies: [
    {
      id: "c_demo",
      ownerId: "",
      name: "示例商号",
      tagline: "登录后可以创建自己的公司",
      code: "PX-DEMO-1",
      netAsset: 100,
      payoutRatio: 0.7,
      currentWeek: 1,
      shareholders: [{ name: "执事", shares: 6 }, { name: "", shares: 4 }],
      revenues: [],
      announcements: [
        { id: 1, date: new Date().toISOString().slice(0, 10), title: "欢迎", body: "注册账号后，在后台创建你自己的公司。", pinned: true }
      ]
    }
  ]
});

async function loadState() {
  try {
    const rows = await pgSelect(TABLE, "id=eq.state&select=value");
    if (rows && rows[0] && rows[0].value) return rows[0].value;
  } catch (e) {
    console.error("读取失败:", e && e.message);
  }
  const s = seed();
  try {
    await pgInsert(TABLE, { id: "state", value: s, updated_at: Date.now() }, "resolution=merge-duplicates,return=minimal");
  } catch (e) {
    console.error("播种失败:", e && e.message);
  }
  return s;
}

async function saveState(s) {
  await pgInsert(TABLE, { id: "state", value: s, updated_at: Date.now() }, "resolution=merge-duplicates,return=minimal");
}

/* ---------------- 鉴权 ---------------- */
// 用 token 里的 tv 和用户表里的 tv 比对：改过密码就失效旧 token
async function authOf(event) {
  const h = event.headers || {};
  const keyAdmin = !!(ADMIN_KEY && h["x-admin-key"] === ADMIN_KEY);
  const bearer = String(h.authorization || h.Authorization || "");
  const token = bearer.replace(/^Bearer\s+/i, "").trim();
  let user = verifyToken(token);
  if (user) {
    try {
      const rows = await pgSelect(USERS, "id=eq." + encodeURIComponent(user.u) + "&select=id,username,is_admin,tv");
      const row = rows[0];
      if (!row || Number(row.tv || 0) !== Number(user.tv || 0)) {
        user = null; // token 已失效（改过密码 / 用户被删）
      } else {
        user.a = row.is_admin ? 1 : 0;
      }
    } catch (e) {
      // 查库失败时保守放行，避免整站不可用
    }
  }
  const userAdmin = !!(user && user.a === 1);
  return { isAdmin: keyAdmin || userAdmin, keyAdmin, user, token };
}

function canEdit(company, who) {
  if (who.isAdmin) return true;
  return !!(who.user && company && company.ownerId && company.ownerId === who.user.u);
}

/* ---------------- 操作日志 ---------------- */
async function writeAudit(who, action, target, detail) {
  try {
    const rec = {
      id: "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 4),
      by: who && who.user ? who.user.n : (who && who.keyAdmin ? "站长口令" : "匿名"),
      action: String(action).slice(0, 40),
      target: String(target || "").slice(0, 60),
      detail: String(detail || "").slice(0, 200),
      at: new Date().toISOString()
    };
    await pgInsert(AUDIT, { id: rec.id, value: rec, created_at: Date.now() }, "return=minimal");
  } catch (e) {
    console.error("审计写入失败:", e && e.message);
  }
}

/* ---------------- 主入口 ---------------- */
exports.main = async (event) => {
  // 定时触发器：每天自动备份一次
  const isTimer = event && (event.Type === "Timer" || event.type === "timer" || event.TriggerName);
  if (isTimer && !event.httpMethod) {
    try {
      const snapshot = {
        at: new Date().toISOString(),
        auto: true,
        state: await loadState(),
        site: (await pgSelect(SITE, "id=eq.home&select=value").catch(() => []))[0]?.value || {},
        shops: (await pgSelect(SHOPS, "select=value&limit=100").catch(() => [])).map((r) => r.value).filter(Boolean),
        users: await pgSelect(USERS, "select=id,username,is_admin,tv,created_at,pass&limit=500").catch(() => []),
        invites: await pgSelect(INVITES, "select=*&limit=500").catch(() => [])
      };
      const id = "b" + Date.now();
      await pgInsert(BACKUPS, { id, value: snapshot, created_at: Date.now() }, "return=minimal");
      try {
        const rows = await pgSelect(BACKUPS, "select=id&order=created_at.desc&limit=100");
        for (const r of rows.slice(5)) await pgDelete(BACKUPS, "id=eq." + encodeURIComponent(r.id));
      } catch (e) {}
      await writeAudit({ keyAdmin: true }, "自动备份", id, Math.round(JSON.stringify(snapshot).length / 1024) + " KB");
      console.log("定时备份完成", id);
      return { ok: true, id };
    } catch (e) {
      console.error("定时备份失败", e && e.message);
      return { ok: false, error: String(e && e.message) };
    }
  }

  const method = (event.httpMethod || "GET").toUpperCase();
  const path = (event.path || "/").replace(/^\/api/, "") || "/";

  if (method === "OPTIONS") return { statusCode: 204, headers: CORS, body: "" };

  let body = {};
  if (event.body) {
    try {
      const raw = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
      body = JSON.parse(raw || "{}");
    } catch (e) {
      return bad("请求体不是合法 JSON");
    }
  }

  const who = await authOf(event);

  try {
    /* ---------- 注册 / 登录 ---------- */
    if (path === "/auth/register" && method === "POST") {
      const username = String(body.username || "").trim();
      const password = String(body.password || "");
      const invite = String(body.invite || "").trim().toUpperCase();

      if (!/^[A-Za-z0-9_\u4e00-\u9fa5]{2,16}$/.test(username)) return bad("用户名 2–16 个字，只能中英文、数字、下划线");
      if (password.length < 4) return bad("密码至少 4 位");

      // 邀请码：站长可用 x-admin-key 绕过；普通注册必须有且未被使用
      let inv = null;
      if (!who.isAdmin) {
        if (!invite) return bad("需要邀请码");
        const rows = await pgSelect(INVITES, "code=eq." + encodeURIComponent(invite) + "&select=*");
        inv = rows[0];
        if (!inv) return bad("邀请码无效");
        if (inv.used_by) return bad("这个邀请码已经被用过了");
      }

      const exists = await pgSelect(USERS, "username=eq." + encodeURIComponent(username) + "&select=id");
      if (exists.length) return bad("这个用户名已被注册");
      const row = { id: uid("u"), username, pass: hashPw(password), created_at: Date.now() };
      await pgInsert(USERS, row, "return=minimal");

      if (inv) {
        await pgPatch(INVITES, "code=eq." + encodeURIComponent(inv.code), {
          used_by: row.id,
          used_at: Date.now()
        });
      }
      return ok({ ok: true, token: signToken(row, false), user: { id: row.id, username, isAdmin: false } });
    }

    if (path === "/auth/login" && method === "POST") {
      const username = String(body.username || "").trim();
      const password = String(body.password || "");
      const rows = await pgSelect(USERS, "username=eq." + encodeURIComponent(username) + "&select=*");
      const u = rows[0];

      // 锁定检查：连续 5 次失败锁 5 分钟
      if (u && Number(u.locked_until) > Date.now()) {
        const mins = Math.ceil((Number(u.locked_until) - Date.now()) / 60000);
        return bad("密码错误次数过多，请 " + mins + " 分钟后再试", 429);
      }

      if (!u || !checkPw(password, u.pass)) {
        if (u) {
          const fc = (Number(u.fail_count) || 0) + 1;
          const lock = fc >= 5 ? Date.now() + 5 * 60 * 1000 : 0;
          try {
            await pgPatch(USERS, "id=eq." + encodeURIComponent(u.id), { fail_count: lock ? 0 : fc, locked_until: lock });
          } catch (e) { /* 计数失败不影响主流程 */ }
        }
        return bad("用户名或密码不对", 401);
      }

      if (Number(u.fail_count) || Number(u.locked_until)) {
        try { await pgPatch(USERS, "id=eq." + encodeURIComponent(u.id), { fail_count: 0, locked_until: 0 }); } catch (e) {}
      }
      return ok({ ok: true, token: signToken(u, !!u.is_admin), user: { id: u.id, username: u.username, isAdmin: !!u.is_admin } });
    }

    /* ---------- 修改密码 ---------- */
    if (path === "/auth/password" && method === "POST") {
      if (!who.user) return bad("请先登录", 401);
      const oldPw = String(body.oldPassword || "");
      const newPw = String(body.newPassword || "");
      if (newPw.length < 6) return bad("新密码至少 6 位");
      const rows = await pgSelect(USERS, "id=eq." + encodeURIComponent(who.user.u) + "&select=*");
      const u = rows[0];
      if (!u || !checkPw(oldPw, u.pass)) return bad("原密码不对", 401);
      await pgPatch(USERS, "id=eq." + encodeURIComponent(u.id), { pass: hashPw(newPw), fail_count: 0, locked_until: 0, tv: (Number(u.tv) || 0) + 1 });
      return ok({ ok: true });
    }

    /* ---------- 管理员重置他人密码 ---------- */
    if (path === "/admin/reset-password" && method === "POST") {
      if (!who.isAdmin) return bad("需要管理员权限", 403);
      const username = String(body.username || "").trim();
      const newPw = String(body.newPassword || "");
      if (newPw.length < 6) return bad("新密码至少 6 位");
      const rows = await pgSelect(USERS, "username=eq." + encodeURIComponent(username) + "&select=*");
      const u = rows[0];
      if (!u) return bad("没有这个用户", 404);
      await pgPatch(USERS, "id=eq." + encodeURIComponent(u.id), { pass: hashPw(newPw), fail_count: 0, locked_until: 0, tv: (Number(u.tv) || 0) + 1 });
      return ok({ ok: true, username: u.username });
    }

    if (path === "/auth/me" && method === "GET") {
      if (!who.user) return bad("未登录", 401);
      return ok({ ok: true, user: { id: who.user.u, username: who.user.n, isAdmin: who.user.a === 1 } });
    }

    /* ---------- 邀请码 ---------- */
    if (path === "/invites" && method === "GET") {
      if (!who.user && !who.isAdmin) return bad("请先登录", 401);
      const mine = who.user ? who.user.u : "admin";
      const rows = await pgSelect(
        INVITES,
        "created_by=eq." + encodeURIComponent(mine) + "&select=*&order=created_at.desc&limit=30"
      );
      return ok({ ok: true, invites: rows, quota: who.isAdmin ? 50 : 3 });
    }

    if (path === "/invites" && method === "POST") {
      if (!who.user && !who.isAdmin) return bad("请先登录", 401);
      const mine = who.user ? who.user.u : "admin";
      const quota = who.isAdmin ? 50 : 3;
      const unused = await pgSelect(INVITES, "created_by=eq." + encodeURIComponent(mine) + "&used_by=is.null&select=code");
      if (unused.length >= quota) {
        return bad("你手上还有 " + unused.length + " 个没用的邀请码（上限 " + quota + " 个），先用完再生成");
      }
      const n = Math.max(1, Math.min(5, num(body.count, 1)));
      const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
      const made = [];
      for (let i = 0; i < n; i++) {
        let code = "";
        for (let k = 0; k < 8; k++) code += alphabet[Math.floor(Math.random() * alphabet.length)];
        await pgInsert(
          INVITES,
          { code, created_by: mine, created_at: Date.now(), used_by: null, used_at: null, note: String(body.note || "").slice(0, 40) },
          "return=minimal"
        );
        made.push(code);
      }
      return ok({ ok: true, codes: made });
    }

    /* ---------- 数据 ---------- */
    const state = await loadState();

    if (path === "/state") {
      return ok({
        site: state.site,
        companies: state.companies.map((c) => ({
          ...c,
          owned: !!(who.user && c.ownerId === who.user.u),
          canEdit: canEdit(c, who)
        }))
      });
    }

    /* ---------- 领地主页内容（公开读，管理员写） ---------- */
    if (path === "/site" && method === "GET") {
      try {
        const rows = await pgSelect(SITE, "id=eq.home&select=value");
        return ok((rows[0] && rows[0].value) || {});
      } catch (e) {
        return ok({});
      }
    }

    if (path === "/site" && method === "POST") {
      if (!who.isAdmin) return bad("需要管理员权限", 403);
      const payload = body && body.content ? body.content : body;
      if (!payload || typeof payload !== "object") return bad("内容格式不对");
      await pgInsert(SITE, { id: "home", value: payload, updated_at: Date.now() }, "resolution=merge-duplicates,return=minimal");
      return ok({ ok: true });
    }

    /* ---------- 市场店铺 ---------- */
    if (path === "/shops" && method === "GET") {
      try {
        const light = (event.queryStringParameters || {}).light === "1";
        const rows = await pgSelect(SHOPS, "select=value&order=updated_at.desc&limit=60");
        const shops = rows.map((r) => r.value).filter(Boolean).map((s) => {
          if (!light) return s;
          const o = Object.assign({}, s);
          o.hasImg = !!o.img;
          delete o.img;
          return o;
        });
        return ok({ ok: true, shops });
      } catch (e) {
        return ok({ ok: true, shops: [] });
      }
    }

    // 图片单独取，带缓存头，列表接口就不必背几 MB
    if (path === "/shops/img" && method === "GET") {
      const id = String((event.queryStringParameters || {}).id || "");
      if (!id) return bad("缺少 id");
      try {
        const rows = await pgSelect(SHOPS, "id=eq." + encodeURIComponent(id) + "&select=value");
        const s = rows[0] && rows[0].value;
        if (!s || !s.img) return bad("没有图片", 404);
        const m = /^data:(image\/[a-z]+);base64,(.*)$/i.exec(s.img);
        if (!m) return bad("图片格式不对", 400);
        return {
          statusCode: 200,
          headers: {
            "Content-Type": m[1],
            "Cache-Control": "public, max-age=86400",
            "Access-Control-Allow-Origin": "*"
          },
          body: m[2],
          isBase64Encoded: true
        };
      } catch (e) {
        return bad("读取失败", 500);
      }
    }

    if (path === "/shops/save" && method === "POST") {
      if (!who.user && !who.isAdmin) return bad("请先登录", 401);
      const b = body || {};
      const name = String(b.name || "").trim().slice(0, 30);
      if (!name) return bad("店名不能为空");

      // 权限：管理员随便改；普通用户只能开一家、且只能改自己那家
      let ownerId = who.user ? who.user.u : "";
      const all = (await pgSelect(SHOPS, "select=value&limit=100")).map((r) => r.value).filter(Boolean);
      if (b.id) {
        const target = all.find((s) => s.id === b.id);
        if (!target) return bad("店铺不存在", 404);
        if (!who.isAdmin && target.ownerId !== who.user.u) return bad("这不是你的店铺", 403);
        // 编辑时保留原归属（管理员改别人的店也不会把店主改掉）
        if (target.ownerId !== undefined) ownerId = target.ownerId;
      } else if (!who.isAdmin && all.some((s) => s.ownerId === who.user.u)) {
        return bad("每个账号只能开一家店（可以编辑自己那家）");
      }

      const shop = {
        id: b.id || uid("s"),
        ownerId,
        name,
        owner: String(b.owner || (who.user && who.user.n) || "").trim().slice(0, 20),
        desc: String(b.desc || "").trim().slice(0, 300),
        img: String(b.img || ""),
        updatedAt: new Date().toISOString()
      };
      if (shop.img.length > 900000) return bad("图片太大了，换一张小一点的（建议小于 600KB）");
      await pgInsert(SHOPS, { id: shop.id, value: shop, updated_at: Date.now() }, "resolution=merge-duplicates,return=minimal");
      await writeAudit(who, body.id ? "编辑店铺" : "新建店铺", shop.name, shop.id);
      return ok({ ok: true, shop });
    }

    if (path === "/shops/delete" && method === "POST") {
      if (!who.user && !who.isAdmin) return bad("请先登录", 401);
      const id = String((body || {}).id || "");
      if (!id) return bad("缺少 id");
      if (!who.isAdmin) {
        const rows = await pgSelect(SHOPS, "id=eq." + encodeURIComponent(id) + "&select=value");
        const s = rows[0] && rows[0].value;
        if (!s) return bad("店铺不存在", 404);
        if (s.ownerId !== who.user.u) return bad("这不是你的店铺", 403);
      }
      await pgDelete(SHOPS, "id=eq." + encodeURIComponent(id));
      await writeAudit(who, "删除店铺", id, "");
      return ok({ ok: true });
    }

    /* ---------- 自动/手动备份 ---------- */
    if (path === "/backup/run" && method === "POST") {
      if (!who.isAdmin) return bad("需要管理员权限", 403);
      const snapshot = {
        at: new Date().toISOString(),
        state: await loadState(),
        site: (await pgSelect(SITE, "id=eq.home&select=value").catch(() => []))[0]?.value || {},
        shops: (await pgSelect(SHOPS, "select=value&limit=100").catch(() => [])).map((r) => r.value).filter(Boolean),
        users: (await pgSelect(USERS, "select=id,username,is_admin,tv,created_at,pass&limit=500").catch(() => [])),
        invites: (await pgSelect(INVITES, "select=*&limit=500").catch(() => []))
      };
      const id = "b" + Date.now();
      await pgInsert(BACKUPS, { id, value: snapshot, created_at: Date.now() }, "return=minimal");
      // 只留最近 5 份
      try {
        const rows = await pgSelect(BACKUPS, "select=id&order=created_at.desc&limit=100");
        const old = rows.slice(5);
        for (const r of old) await pgDelete(BACKUPS, "id=eq." + encodeURIComponent(r.id));
      } catch (e) { /* 清理失败不影响备份 */ }
      await writeAudit(who, "执行备份", id, Math.round(JSON.stringify(snapshot).length / 1024) + " KB");
      return ok({ ok: true, id, size: JSON.stringify(snapshot).length });
    }

    if (path === "/backup/list" && method === "GET") {
      if (!who.isAdmin) return bad("需要管理员权限", 403);
      try {
        const rows = await pgSelect(BACKUPS, "select=id,created_at&order=created_at.desc&limit=20");
        return ok({ ok: true, list: rows.map((r) => ({ id: r.id, at: new Date(Number(r.created_at)).toISOString() })) });
      } catch (e) {
        return ok({ ok: true, list: [] });
      }
    }

    /* ---------- 操作日志 ---------- */
    if (path === "/audit" && method === "GET") {
      if (!who.isAdmin) return bad("需要管理员权限", 403);
      try {
        const rows = await pgSelect(AUDIT, "select=value&order=created_at.desc&limit=80");
        return ok({ ok: true, list: rows.map((r) => r.value).filter(Boolean) });
      } catch (e) {
        return ok({ ok: true, list: [] });
      }
    }

    /* ---------- 匿名意见箱 ---------- */
    if (path === "/feedback" && method === "POST") {
      const b = body || {};
      const content = String(b.content || "").trim();
      if (content.length < 4) return bad("内容太短了，至少写 4 个字");
      if (content.length > 600) return bad("内容太长了，控制在 600 字以内");
      const rec = {
        id: "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
        category: String(b.category || "其他").slice(0, 8),
        content,
        read: false,
        at: new Date().toISOString()
      };
      await pgInsert(FEEDBACK, { id: rec.id, value: rec, created_at: Date.now() }, "return=minimal");
      return ok({ ok: true, id: rec.id });
    }

    if (path === "/feedback" && method === "GET") {
      if (!who.isAdmin) return bad("需要管理员权限", 403);
      try {
        const rows = await pgSelect(FEEDBACK, "select=value&order=created_at.desc&limit=200");
        const list = rows.map((r) => r.value).filter(Boolean);
        return ok({ ok: true, list, unread: list.filter((x) => !x.read).length });
      } catch (e) {
        return ok({ ok: true, list: [], unread: 0 });
      }
    }

    if (path === "/feedback/read" && method === "POST") {
      if (!who.isAdmin) return bad("需要管理员权限", 403);
      const id = String((body || {}).id || "");
      if (!id) return bad("缺少 id");
      const rows = await pgSelect(FEEDBACK, "id=eq." + encodeURIComponent(id) + "&select=value");
      const v = rows[0] && rows[0].value;
      if (!v) return bad("没有这条意见", 404);
      v.read = body.read === false ? false : true;
      await pgInsert(FEEDBACK, { id, value: v, created_at: Date.now() }, "resolution=merge-duplicates,return=minimal");
      return ok({ ok: true });
    }

    if (path === "/feedback/delete" && method === "POST") {
      if (!who.isAdmin) return bad("需要管理员权限", 403);
      const id = String((body || {}).id || "");
      if (!id) return bad("缺少 id");
      await pgDelete(FEEDBACK, "id=eq." + encodeURIComponent(id));
      return ok({ ok: true });
    }

    if (path === "/backup/get" && method === "GET") {
      if (!who.isAdmin) return bad("需要管理员权限", 403);
      const id = String((event.queryStringParameters || {}).id || "");
      if (!id) return bad("缺少 id");
      const rows = await pgSelect(BACKUPS, "id=eq." + encodeURIComponent(id) + "&select=value");
      if (!rows[0]) return bad("没有这份备份", 404);
      return {
        statusCode: 200,
        headers: Object.assign({}, CORS, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": 'attachment; filename="backup-' + id + '.json"'
        }),
        body: JSON.stringify(rows[0].value, null, 2)
      };
    }

    /* ---------- 数据导出（备份） ---------- */
    if (path === "/export" && method === "GET") {
      if (!who.user && !who.isAdmin) return bad("请先登录", 401);
      const stamp = new Date().toISOString().slice(0, 10);
      return {
        statusCode: 200,
        headers: Object.assign({}, CORS, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": 'attachment; filename="pixelland-backup-' + stamp + '.json"'
        }),
        body: JSON.stringify(state, null, 2)
      };
    }

    /* ---------- 公司 ---------- */
    if (path === "/company" && method === "POST") {
      if (!who.user && !who.isAdmin) return bad("请先登录", 401);
      const c = {
        id: uid("c"),
        ownerId: who.user ? who.user.u : "",
        name: String(body.name || "新公司").trim().slice(0, 24),
        tagline: String(body.tagline || "").trim().slice(0, 60),
        code: String(body.code || "").trim(),
        netAsset: num(body.netAsset, 0),
        payoutRatio: num(body.payoutRatio, 0.7),
        currentWeek: num(body.currentWeek, 1),
        shareholders: [
          { name: who.user ? who.user.n : "执事", shares: 6, ratio: 1 },
          { name: "", shares: 1, ratio: 1 }, { name: "", shares: 1, ratio: 1 },
          { name: "", shares: 1, ratio: 1 }, { name: "", shares: 1, ratio: 1 }
        ],
        revenues: [],
        announcements: [],
        createdAt: new Date().toISOString()
      };
      if (!c.name) return bad("公司名不能为空");
      state.companies.push(c);
      await saveState(state);
      return ok({ ok: true, company: c });
    }

    if (path === "/company/update" && method === "POST") {
      const c = state.companies.find((x) => x.id === body.id);
      if (!c) return bad("公司不存在", 404);
      if (!canEdit(c, who)) return bad("这不是你的公司", 403);
      ["name", "tagline", "code"].forEach((k) => { if (body[k] !== undefined) c[k] = String(body[k]).trim(); });
      if (body.netAsset !== undefined) c.netAsset = num(body.netAsset);
      if (body.payoutRatio !== undefined) c.payoutRatio = num(body.payoutRatio, 0.7);
      if (body.currentWeek !== undefined) c.currentWeek = num(body.currentWeek, 1);
      if (body.rebuildShares !== undefined) {
        const n = Math.max(1, num(body.rebuildShares, 10));
        const k = Math.max(1, Math.min(n, 6));
        const old = c.shareholders || [];
        const arr = [];
        for (let i = 0; i < k; i++) arr.push({ name: i === 0 ? ((old[0] && old[0].name) || "执事") : "", shares: 1 });
        arr[0].shares = n - (k - 1);
        c.shareholders = arr;
      }
      if (Array.isArray(body.shareholders)) {
        c.shareholders = body.shareholders
          .slice(0, 40)
          .map((h) => {
            const ratio = h.ratio === undefined || h.ratio === "" ? 1 : Math.max(0, Math.min(5, num(h.ratio, 1)));
            return {
              name: String(h.name || "").slice(0, 20),
              shares: Math.max(0, num(h.shares)),
              ratio: +ratio.toFixed(2)
            };
          });
      }
      await saveState(state);
      await writeAudit(who, "修改公司", c.name, Object.keys(body).filter((k) => k !== "id").join(","));
      return ok({ ok: true, company: c });
    }

    if (path === "/company/delete" && method === "POST") {
      const c = state.companies.find((x) => x.id === body.id);
      if (!c) return bad("公司不存在", 404);
      if (!canEdit(c, who)) return bad("这不是你的公司", 403);
      const removed = state.companies.find((x) => x.id === body.id);
      state.companies = state.companies.filter((x) => x.id !== body.id);
      await saveState(state);
      await writeAudit(who, "删除公司", removed ? removed.name : body.id, "");
      return ok({ ok: true });
    }

    /* ---------- 公告 ---------- */
    if (path === "/announce" && method === "POST") {
      const c = state.companies.find((x) => x.id === body.companyId);
      if (!c) return bad("公司不存在", 404);
      if (!canEdit(c, who)) return bad("这不是你的公司", 403);
      if (!String(body.title || "").trim()) return bad("标题不能为空");
      const rec = {
        id: Date.now(),
        date: body.date || new Date().toISOString().slice(0, 10),
        title: String(body.title).trim().slice(0, 60),
        body: String(body.body || "").trim().slice(0, 800),
        pinned: !!body.pinned
      };
      c.announcements = c.announcements || [];
      c.announcements.unshift(rec);
      await saveState(state);
      return ok({ ok: true, record: rec });
    }

    if (path === "/announce/delete" && method === "POST") {
      const c = state.companies.find((x) => x.id === body.companyId);
      if (!c) return bad("公司不存在", 404);
      if (!canEdit(c, who)) return bad("这不是你的公司", 403);
      c.announcements = (c.announcements || []).filter((a) => String(a.id) !== String(body.id));
      await saveState(state);
      return ok({ ok: true });
    }

    /* ---------- 营收 ---------- */
    if (path === "/revenue" && method === "POST") {
      const c = state.companies.find((x) => x.id === body.companyId);
      if (!c) return bad("公司不存在", 404);
      if (!canEdit(c, who)) return bad("这不是你的公司", 403);
      const week = num(body.week);
      if (!week) return bad("周数不能为空");
      const income = num(body.income), expense = num(body.expense);
      const net = +(income - expense).toFixed(2);
      const dist = +(net * num(c.payoutRatio, 0.7)).toFixed(2);

      // 加权分红：每个股东可设不同比例，权重 = 股数 × 比例
      const holders = c.shareholders || [];
      let weightSum = 0;
      holders.forEach((h) => {
        const r = h.ratio === undefined ? 1 : num(h.ratio, 1);
        weightSum += num(h.shares) * r;
      });
      const totalShares = holders.reduce((s, h) => s + num(h.shares), 0) || 1;
      const perUnit = weightSum ? dist / weightSum : 0;

      const payouts = holders.map((h) => {
        const r = h.ratio === undefined ? 1 : num(h.ratio, 1);
        const w = num(h.shares) * r;
        return {
          name: h.name || "（空位）",
          shares: num(h.shares),
          ratio: r,
          amount: +(w * perUnit).toFixed(2)
        };
      });

      const rec = {
        week, income, expense, net, distributable: dist,
        perShare: +(dist / totalShares).toFixed(3),   // 基准：按总股本平均
        unitValue: +perUnit.toFixed(3),               // 每「股×比例」单位
        payouts,                                      // 本期每个股东实得（快照）
        paid: false,                                  // 是否已发放
        paidAt: null,
        acks: [],                                     // 已确认收到的股东
        note: String(body.note || "").trim().slice(0, 80),
        onTime: body.onTime !== false,
        createdAt: new Date().toISOString()
      };
      c.revenues = (c.revenues || []).filter((r) => num(r.week) !== week);
      c.revenues.push(rec);
      c.revenues.sort((a, b) => a.week - b.week);
      if (week > num(c.currentWeek)) c.currentWeek = week;
      await saveState(state);
      return ok({ ok: true, record: rec });
    }

    if (path === "/revenue/delete" && method === "POST") {
      const c = state.companies.find((x) => x.id === body.companyId);
      if (!c) return bad("公司不存在", 404);
      if (!canEdit(c, who)) return bad("这不是你的公司", 403);
      c.revenues = (c.revenues || []).filter((r) => num(r.week) !== num(body.week));
      await saveState(state);
      return ok({ ok: true });
    }

    /* ---------- 分红：标记已发放 / 股东确认收到 ---------- */
    if (path === "/revenue/pay" && method === "POST") {
      const c = state.companies.find((x) => x.id === body.companyId);
      if (!c) return bad("公司不存在", 404);
      if (!canEdit(c, who)) return bad("这不是你的公司", 403);
      const r = (c.revenues || []).find((x) => num(x.week) === num(body.week));
      if (!r) return bad("没有这一周的营收", 404);
      r.paid = body.paid === false ? false : true;
      r.paidAt = r.paid ? new Date().toISOString() : null;
      await saveState(state);
      return ok({ ok: true, record: r });
    }

    if (path === "/revenue/ack" && method === "POST") {
      if (!who.user) return bad("请先登录", 401);
      const c = state.companies.find((x) => x.id === body.companyId);
      if (!c) return bad("公司不存在", 404);
      const me = who.user.n;
      const isHolder = (c.shareholders || []).some((h) => h.name === me);
      if (!isHolder) return bad("你不是这家公司的股东", 403);
      const r = (c.revenues || []).find((x) => num(x.week) === num(body.week));
      if (!r) return bad("没有这一周的营收", 404);
      if (!r.paid) return bad("这期还没发放", 400);
      r.acks = r.acks || [];
      if (r.acks.indexOf(me) < 0) r.acks.push(me);
      await saveState(state);
      return ok({ ok: true, acks: r.acks });
    }

    /* ---------- 认购：申请 / 确认 / 拒绝 ---------- */
    if (path === "/subscribe" && method === "POST") {
      if (!who.user) return bad("请先登录", 401);
      const c = state.companies.find((x) => x.id === body.companyId);
      if (!c) return bad("公司不存在", 404);
      const shares = Math.max(1, Math.min(99, num(body.shares, 1)));
      const me = who.user.n;
      c.applications = c.applications || [];
      if (c.applications.some((a) => a.uid === who.user.u && a.status === "pending")) {
        return bad("你已经有一份待处理的申请了");
      }
      if ((c.shareholders || []).some((h) => h.name === me)) {
        return bad("你已经是这家公司的股东");
      }
      const app = {
        id: uid("a"),
        uid: who.user.u,
        name: me,
        shares,
        note: String(body.note || "").trim().slice(0, 100),
        status: "pending",
        at: new Date().toISOString()
      };
      c.applications.unshift(app);
      await saveState(state);
      return ok({ ok: true, application: app });
    }

    if (path === "/subscribe/confirm" && method === "POST") {
      const c = state.companies.find((x) => x.id === body.companyId);
      if (!c) return bad("公司不存在", 404);
      if (!canEdit(c, who)) return bad("这不是你的公司", 403);
      const app = (c.applications || []).find((a) => a.id === body.appId);
      if (!app) return bad("没有这份申请", 404);
      if (app.status !== "pending") return bad("这份申请已经处理过了");
      const exist = (c.shareholders || []).find((h) => h.name === app.name);
      if (exist) {
        exist.shares = num(exist.shares) + num(app.shares);
      } else {
        c.shareholders = c.shareholders || [];
        c.shareholders.push({ name: app.name, shares: num(app.shares), ratio: 1 });
      }
      app.status = "approved";
      app.confirmedAt = new Date().toISOString();
      await saveState(state);
      return ok({ ok: true });
    }

    if (path === "/subscribe/reject" && method === "POST") {
      const c = state.companies.find((x) => x.id === body.companyId);
      if (!c) return bad("公司不存在", 404);
      if (!canEdit(c, who)) return bad("这不是你的公司", 403);
      const app = (c.applications || []).find((a) => a.id === body.appId);
      if (!app) return bad("没有这份申请", 404);
      app.status = "rejected";
      await saveState(state);
      return ok({ ok: true });
    }

    if (path === "/subscribe/mine" && method === "GET") {
      if (!who.user) return ok({ ok: true, list: [] });
      const list = [];
      (state.companies || []).forEach((c) => {
        (c.applications || []).forEach((a) => {
          if (a.uid === who.user.u) list.push({ company: c.name, companyId: c.id, ...a });
        });
      });
      return ok({ ok: true, list });
    }

    return bad("接口不存在：" + path, 404);
  } catch (e) {
    return bad(String((e && e.message) || e), 500);
  }
};


module.exports = { main: exports.main };
