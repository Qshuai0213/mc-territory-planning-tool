(function () {
  // CloudBase build: the API lives on a cloud function, so calls must be absolute.
  // Change this one line if the service domain ever changes.
  window.PX_API_BASE = window.PX_API_BASE || "/stock/api";

  window.pxToken = function () {
    try { return localStorage.getItem("px_token") || ""; } catch (e) { return ""; }
  };
  window.pxUser = function () {
    try { return JSON.parse(localStorage.getItem("px_user") || "null"); } catch (e) { return null; }
  };
  window.pxLogout = function () {
    try {
      localStorage.removeItem("px_token");
      localStorage.removeItem("px_user");
    } catch (e) {}
    location.href = "/stock/login.html";
  };

  var orig = window.fetch.bind(window);
  window.fetch = function (url, opts) {
    var u = String(url);
    var isApi = u.indexOf("/api/") === 0;
    if (window.PX_API_BASE && isApi) {
      u = window.PX_API_BASE.replace(/\/$/, "") + u.slice(4); // "/api/x" -> BASE + "/x"
    }
    opts = opts || {};
    var t = window.pxToken();
    if (isApi && t) {
      opts.headers = Object.assign({}, opts.headers || {}, { Authorization: "Bearer " + t });
    }
    return orig(u, opts);
  };
  window.pxRenderAuthUI = function () {
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
    var t = pxToken(), u = pxUser(), logged = !!(t && u);
    var nav = document.getElementById('navAuth');
    if (nav) {
      nav.innerHTML = logged
        ? '<span class="nav-who">' + esc(u.username) + '</span><a class="btn gold sm" href="admin.html">管理后台</a><a class="btn plain sm" href="javascript:void(0)" data-px-logout>退出</a>'
        : '<a class="btn sm" href="login.html">登录</a><a class="btn gold sm" href="login.html?mode=reg">注册</a>';
    }
    var hero = document.getElementById('heroAuth');
    if (hero) {
      hero.innerHTML = logged
        ? '<div class="auth-copy"><b>已登录：' + esc(u.username) + '</b><span>进入管理后台，管理自己的公司、股东名册和每期分红。</span></div><div class="auth-actions"><a class="btn gold" href="admin.html">进入管理后台 →</a></div>'
        : '<div class="auth-copy"><b>登录后参与股权交易</b><span>创建并管理自己的公司，查看股东名册、公告和每周分红。还没有账号可以用邀请码注册。</span></div><div class="auth-actions"><a class="btn gold" href="login.html">登录</a><a class="btn plain" href="login.html?mode=reg">注册新账号</a></div>';
    }
    var los = document.querySelectorAll('[data-px-logout]');
    for (var i = 0; i < los.length; i++) los[i].onclick = function () { pxLogout(); };
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', window.pxRenderAuthUI); else window.pxRenderAuthUI();

  // 未登录点「管理后台」直接去登录页，不再先加载 admin 页面再跳回。
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href="admin.html"], a[href="./admin.html"], a[href="/stock/admin.html"]') : null;
    if (!a) return;
    if (window.pxToken && window.pxToken()) return;
    e.preventDefault();
    location.href = '/stock/login.html';
  }, true);
})();
