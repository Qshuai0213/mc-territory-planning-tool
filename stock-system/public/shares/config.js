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
    location.href = "/stock/shares/login.html";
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
})();
