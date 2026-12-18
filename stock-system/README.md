# 巴黎自由市场股市系统（自托管）

来源：东北小巴黎网站源码与数据（20261217-2113 快照），从腾讯云 CloudBase 形态改为 A 站自托管。

## 文件
- `server.mjs`：独立 HTTP 服务，路径前缀默认 `/stock`，同端口提供静态页与 API
- `api.cjs`：由原 `functions/api/index.js` 适配，业务接口与鉴权保留；CloudBase SDK/PostgREST 改为本地存储
- `local-db.cjs`：本地 JSON 行存储，支持原查询语法（eq/is.null/select/order/limit/upsert）
- `init-db.mjs`：从全量快照初始化 `data/db.json`
- `public/`：只保留股权交易所的首页、登录/注册、管理后台、样式与像素纹理；原领地介绍/市场/意见箱已移除；后台也已删除领地主页内容、店铺与意见箱，仅保留公司/股东/公告/营收/认购/邀请码/账号/日志/备份；Minecraft 像素风、适配手机，API 基地址为 `/stock/api`。旧 `/stock/shares/…` 会 302 到新根路径

## 本地启动
需要 Node.js 20+。私有数据库和包含管理口令的环境变量不要进 Git，也不要放进 `public/`。

```powershell
node stock-system/init-db.mjs <全量快照.json> stock-system/data/db.json
$env:PORT='3220'; $env:STOCK_BASE_PATH='/stock'; $env:STOCK_DB_FILE=(Resolve-Path 'stock-system/data/db.json').Path; $env:ADMIN_KEY='<原云函数 ADMIN_KEY>'; node stock-system/server.mjs
# http://127.0.0.1:3220/stock/
```

## A 站部署（`/opt/paris-market`）
- 应用：`/opt/paris-market/app`（root:root，只读）
- 数据：`/opt/paris-market/data/db.json`（parismarket:parismarket，600）
- 环境：`/opt/paris-market/stock.env`（root:parismarket，640；含 PORT/HOST/STOCK_BASE_PATH/STOCK_DB_FILE/ADMIN_KEY）
- systemd：`paris-market.service`，User=parismarket，监听 `127.0.0.1:3220`，启用开机自启
- Nginx A 站：`location = /stock` → `/stock/`；`location ^~ /stock/` → `proxy_pass http://127.0.0.1:3220`

浏览器访问：`https://eyescloud.club/stock/`（登录/注册 `/stock/login.html`，后台 `/stock/admin.html`）。原 CloudBase 站点不动；B 站不部署。
