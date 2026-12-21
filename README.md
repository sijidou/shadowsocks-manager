# shadowsocks-manager `v1.1.0`

Shadowsocks 多用户与流量管理面板，适配 **Node.js 26 LTS**、**AEAD-2022**、**IPv6 / 单域名节点**、**`SSM2` 控制端加密协议** 与 **跟随系统深浅色切换的 WebGUI**。

> 分支：`ai/modernize-aead2022-ssm2-security`

## 核心特性

- **现代运行时与 TLSv1.2+**：适配 Node.js `v26.15.0`（兼容 `^22.22.2` / `^24.15.0`）、Express 5、Knex 3（`better-sqlite3@13` / `mysql2@3`）、Gulp 5 + Webpack 5、ESLint 10；强制 `tls.DEFAULT_MIN_VERSION = 'TLSv1.2'`。
- **`SSM2` 加密通讯（`type: s` <-> `type: m`）**：X25519 ECDH（前向保密）+ `scrypt` + HKDF-SHA256 + 双向 HMAC-SHA256 + AES-256-GCM + 防重放 + 失败 IP 自动封禁；默认拒绝旧版 v1 明文降级。
- **AEAD-2022 单向安全策略**：支持 `2022-blake3-aes-256-gcm`、`2022-blake3-aes-128-gcm`、`2022-blake3-chacha20-poly1305`；新增节点/账号仅限 AEAD-2022，存量旧短密码账号自动回退 `aes-256-gcm`，登录后支持**单向**升级。
- **强制 HTTPS 多客户端订阅**：支持 Shadowrocket（节点 + `.conf` 规则）、Clash / Mihomo YAML、`sing-box` 1.12+/1.14+ JSON、`shadowsocks-android`（SIP008 JSON）及 SIP002；所有订阅链接统一规范化为 `https://`。
- **单 IPv6 / 单域名节点**：支持 `hostMode`（`auto` / `ipv6` / `domain`）与 `clientHost` 连接地址覆盖。
- **自动暗色主题与多皮肤 WebGUI**：类似 OpenWrt LuCI 随系统 `prefers-color-scheme` 实时切换深浅色，内置 10 款皮肤（含标准与全屏）。
- **精简与安全加固**：已移除 `telegram`、`webgui_telegram`、`alipay`、`webgui_ref`（邀请码）、`freeAccount`、`webgui_free_account`；用户密码升级为加盐 `scrypt`（兼容旧 MD5 无感迁移）；两阶段防丢数流量统计 + 复合索引；单机支持 `redis: false`。

---

## 环境要求与安装

| 组件 | 要求 |
| :--- | :--- |
| Node.js | 推荐 `>= 26.0.0`（已测 `v26.15.0`），兼容 `^22.22.2` / `^24.15.0`（精简 Linux 需 `libatomic1`） |
| 核心 | 推荐 `shadowsocks-rust` `ssmanager >= 1.15`（推荐 `1.25.0+`）；非 2022 可用 `shadowsocks-libev` |
| 数据库 | SQLite 3（默认，免配置）或 MySQL 5.7 / 8.0+ / MariaDB |
| Redis | 多核/多实例推荐；单进程可设 `redis: false` |

**控制端（`type: m`）**（完整安装以构建前端静态资源）：

```bash
git clone -b ai/modernize-aead2022-ssm2-security https://github.com/sijidou/shadowsocks-manager.git
cd shadowsocks-manager
npm install
node server.js -c /path/to/m.yml
```

**节点端（`type: s`）**（免前端构建依赖）：

```bash
git clone -b ai/modernize-aead2022-ssm2-security https://github.com/sijidou/shadowsocks-manager.git
cd shadowsocks-manager
npm install --omit=dev
node server.js -c /path/to/s.yml
```

**全局 CLI / Docker**：

```bash
npm install -g shadowsocks-manager
ssmgr -c /path/to/config.yml

docker run --name ssmgr -idt -v ~/.ssmgr:/root/.ssmgr --net=host gyteng/ssmgr [ssmgr params...]
```

---

## 节点端配置（`type: s`）

生成 32 位高熵管理密钥：

```bash
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
```

创建 `s.yml`：

```yaml
type: s

shadowsocks:
  address: 127.0.0.1:6001
  # plugin: 'v2ray-plugin'       # 可选：SIP003 插件
  # plugin-opts: 'server;tls'

manager:
  address: '0.0.0.0:6002'        # 单 IPv6 / 双栈使用 '[::]:6002' 或 '[你的IPv6]:6002'
  password: '<替换为32位高熵随机密钥>'
  # rejectWeakPassword: true     # 可选：弱密码拒绝启动

# runShadowsocks: 'rust'         # 等效于命令行 -r rust
db: '/root/.ssmgr/s.sqlite'
redis: false
```

- **方式 A（推荐单机一体化）**：由 `ssmgr` 自动托管 `ssmanager` 子进程：

```bash
/path/to/shadowsocks-manager/bin/ssmgr -c /path/to/s.yml -r rust
```

拉起进程：`ssmanager -U -s :: --tcp-no-delay --tcp-fast-open -n 51200 --manager-addr 127.0.0.1:6001`（如需指定默认兜底算法可用 `-r rust:aes-256-gcm`）。

| 参数 | 说明 |
| :--- | :--- |
| `-U` | 启用 TCP + UDP 转发 |
| `-s ::` | 监听 IPv6 通配地址（常见 Linux 双栈同时接 IPv4/IPv6） |
| `--tcp-no-delay` | 关闭 Nagle 算法，降低延迟 |
| `--tcp-fast-open` | 启用 TCP Fast Open |
| `-n 51200` | 设置 `nofile` 上限 |
| `--manager-addr` | 本地 UDP 管理端口（切勿暴露公网） |

- **方式 B（分离托管，适合 `systemd`）**：独立运行上方 `ssmanager` 命令后，去掉 `-r` 启动 `node server.js -c /path/to/s.yml`（`shadowsocks-libev` 仅支持非 2022 算法，可用 `-r libev`）。

```text
ssmanager --UDP--> ssmgr (type: s) --SSM2 (X25519+AES-256-GCM)--> ssmgr (type: m / WebGUI)
```

---

## 控制端与 WebGUI 完整指南（`type: m`）

创建 `m.yml`（如 `~/.ssmgr/webgui.yml`）：

```yaml
type: m

# 数据库：默认 SQLite；MySQL 请改为 host/port/user/password/database
db: '/root/.ssmgr/webgui.sqlite'
# 单进程可设 false；多核（--multiCore）请配置 Redis host/port/password/db
redis: false

plugins:
  flowSaver: { use: true }
  user: { use: true }
  account: { use: true }
  macAccount: { use: true }
  group: { use: true }
  webgui_order: { use: true }
  account_checker: { use: true }
  webgui_tag: { use: true }

  email:
    use: true
    type: 'mailgun'                      # 推荐 mailgun（HTTPS 443）；另支持 smtp / sendgrid
    region: 'us'                         # 'us' / 'eu' / 'au'
    domain: 'mg.example.com'
    apiKey: 'your-mailgun-sending-api-key'
    email: 'noreply@mg.example.com'
    name: 'My SSMGR'
    tracking: false                      # 防止重置链接被重写

  webgui:
    use: true
    host: '127.0.0.1'                    # 前置 Nginx/Caddy 反代建议仅监听本机
    port: 8080
    site: 'https://panel.example.com'    # 务必使用 https://，末尾不要加 /
    # trustProxy: 'loopback'             # 异机反代填代理 IP/CIDR
    # sessionSecret: '<固定长随机密钥>'    # 留空自动持久化至 ~/.ssmgr/.session_secret
    # admin_username: 'admin@example.com' # 仅空库首启生效
    # admin_password: 'StrongPassword!'
    # tls: { key: '/path/key', cert: '/path/cert' }  # 可选原生 HTTPS（TLSv1.2+）
    # language: 'zh-CN'                  # zh-CN / en-US / ja-JP / ko-KR / ru-RU
    skin: 'default'                      # 详见下方「主题与皮肤一览」
    # googleAnalytics: 'G-XXXXXXXXXX'    # 可选 GA4 衡量 ID（亦可在后台基本设置动态配置）
    # googleAnalyticsPropertyId: '123456789' # 可选 GA4 媒体资源 ID（用于一键直达报表）
    # icon: '/path/to/icon.png'
    # cdn: 'https://cdn.example.com'
    # cors: ['https://panel.example.com']

  # 可选：giftcard / paypal / webgui_crisp / webgui_autoban
```

### `plugins.webgui` 常用参数

| 参数 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `host` / `port` | `'0.0.0.0'` / `8080` | 监听地址与端口（配合反代建议 `127.0.0.1`） |
| `site` | 必填 | 对外访问完整 `https://` 地址，末尾不要加 `/` |
| `trustProxy` | `'loopback'` | 反向代理信任设置，用于识别真实 IP 与协议 |
| `sessionSecret` | 自动生成 | 会话签名密钥，默认存于 `~/.ssmgr/.session_secret`（`0600`） |
| `admin_username` / `admin_password` | — | 空数据库首启自动创建 `id=1` 管理员 |
| `tls.key` / `tls.cert` / `tls.ca` | — | 原生 HTTPS（TLSv1.2+） |
| `skin` | `'default'` | 首页皮肤标识，支持自定义 `~/.ssmgr/skin/<name>.html` |
| `googleAnalytics` | — | GA4 衡量 ID（如 `G-XXXXXXXXXX` 或 `GT-XXXXXXXX`）；旧版 `UA-*` 已停用并自动忽略 |
| `googleAnalyticsPropertyId` | — | 可选纯数字 GA4 媒体资源 ID，用于后台一键直达该媒体资源报表 |

### Google Analytics 4 访问统计

- **获取 ID**：在 Google Analytics 控制台进入 **管理 → 数据流 → Web** 获取衡量 ID（`G-XXXXXXXXXX`）；如需直达报表，在 **管理 → 媒体资源设置** 复制纯数字媒体资源 ID。
- **配置方式**：支持写入 `m.yml`（`plugins.webgui.googleAnalytics`）或在后台 **设置 → 基本设置** 在线填写（立即生效，无需重启；未配置时不加载任何第三方统计脚本，且会自动忽略已停用的 `UA-*` 旧 ID）。
- **快捷查看访问情况**：启用后，主管理员（`id=1`）在管理后台首页会看到 **「站点访问概况」** 卡片，直接展示 **30 分钟在线人数** 与 **今日 / 昨日 / 近 7 日 UV 与 PV**（仅按每日随机加盐哈希聚合计数，不保存访客原始 IP，并自动过滤爬虫与敏感 Token 路径）；点击卡片右上角 **「GA4 报表」** 即可一键跳转 Google Analytics 查看完整分析。

### WebGUI 主题与皮肤一览

WebGUI **全站自动跟随系统主题**（`prefers-color-scheme: dark`）：在浅色/暗色系统间切换时，AngularJS Material 组件、卡片、弹窗、侧边栏、表单与版本标识会自动实时切换（二维码保持白底以便扫码）。

后台 **设置 → 基本设置 → 主题配色方案** 提供 12 组经典双色成品卡片（点击单张同时应用「主色 + 第二色」，深浅色模式均经对比度校验）：`Nord`、`Dracula`、`Tokyo Night`、`Gruvbox`、`Catppuccin`、`Rosé Pine`、`Everforest`、`Solarized`、`One Dark`、`DaisyUI Sunset`、`DaisyUI Emerald`、`DaisyUI Corporate`。

| `skin` 值 | 布局 | 明暗模式 | 风格说明 |
| :--- | :--- | :--- | :--- |
| `default` | 标准 | **随系统自动切换** | 默认简洁门户，暗色下为 OpenWrt 风格深灰石板色调 |
| `openwrt` | 标准 | **随系统自动切换** | OpenWrt LuCI 状态卡片风，展示 `SSM2` / `AEAD-2022` / `TLSv1.2+` 状态 |
| `fs_openwrt` | 全屏 | **随系统自动切换** | 工程网格背景网关门户，带右上角语言切换 |
| `fs_aurora` | 全屏 | 固定暗色 | 极光毛玻璃卡片风，支持减少动态效果偏好 |
| `fs_terminal` | 全屏 | 固定暗色 | 极客 SSH/CLI 终端窗口风，带状态行与闪烁光标 |
| `bing` | 标准 | 浅色工具栏 + 壁纸 | 随机壁纸背景（依赖外部壁纸源） |
| `fs_bing` | 全屏 | 壁纸 + 半透明按钮 | 全屏随机壁纸（依赖外部壁纸源） |
| `fs_sample` | 全屏 | 暗遮罩 + 壁纸 | 极简线条居中门户（依赖外部壁纸源） |
| `fs_zelda` | 全屏 | 图片背景 | 塞尔达本地图片背景 |
| `fs_dinosaur` | 全屏 | 浅色小游戏 | Chrome 恐龙小游戏页面 |

> 自定义皮肤：将 `<name>.html` 放入 `~/.ssmgr/skin/` 并设置 `skin: '<name>'`（以 `fs_` 开头即为全屏首页）。修改皮肤或启用 Service Worker 时，可在后台 **设置 → 基本设置** 切换 Service Worker 开关刷新缓存。

### HTTPS 反向代理

- **Caddy**：

```caddyfile
panel.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

- **Nginx**：

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name panel.example.com;
    return 301 https://$host$request_uri;
}
server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name panel.example.com;
    ssl_certificate     /etc/letsencrypt/live/panel.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/panel.example.com/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;
    location / {
        proxy_pass         http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header   Host              $host;
        proxy_set_header   X-Real-IP         $remote_addr;
        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;
    }
}
```

### 启动与新手初始化

```bash
/path/to/shadowsocks-manager/bin/ssmgr -c /path/to/m.yml
```

1. **创建管理员**：打开 `https://panel.example.com`，若未预设 `admin_username`，首个注册账号自动成为 `id=1` 管理员。
2. **添加节点**：后台 **服务器 → `+`**，选择地址方式（`自动识别` / `单 IPv6 节点` / `单域名节点`），填地址、管理端口、`manager.password` 与 AEAD-2022 算法；约 1 分钟后显示心跳即成功。
3. **调整设置**：在 **设置 → 基本设置 / 账号设置 / 邮件设置** 配置站点标题、主题色、端口范围、新账号默认 AEAD-2022 算法及邮件模板（验证码用 `${code}`）。
4. **分配账号与订阅**：在 **账号 → `+`** 创建账号并关联用户，打开 **「订阅链接」** 复制 `https://` 订阅。

---

## 邮件配置（Mailgun / SMTP / SendGrid）

### Mailgun API v3（推荐，走 HTTPS 443）

1. 在控制台 **Sending → Domains** 添加验证发信子域（如 `mg.example.com`），记下区域：`us`（`api.mailgun.net`）、`eu`（`api.eu.mailgun.net`）或 `au`（`api.au.mailgun.net`），并完成 SPF/DKIM DNS 验证。
2. 在 **Sending → Domain settings → Sending API keys** 创建最小权限 Sending API Key（勿用 Public 或 Webhook Key）。
3. 写入 `m.yml`（程序使用 HTTP Basic Auth + TLSv1.2+，兼容旧版 `baseUrl` 写法）：

```yaml
plugins:
  email:
    use: true
    type: 'mailgun'
    region: 'us'
    domain: 'mg.example.com'
    apiKey: 'your-sending-api-key'
    email: 'noreply@mg.example.com'
    name: 'SSMgr 通知'
    tracking: false
    # requireTls: true
    # replyTo: 'support@example.com'
    # tag: 'ssmgr'
    # timeout: 15000
```

| 报错 | 排查 |
| :--- | :--- |
| `401 Unauthorized` | 核对 `region` 是否与域名区域一致，以及 `apiKey` 是否为 Sending / Private Key |
| `403 Forbidden` | Sandbox 域名需在 Authorized Recipients 授权收件人；确认域名已完成验证 |
| `404 Not Found` | `domain` 仅填裸域名，不要带 `https://` 或 `/messages` |
| 重置链接异常 | 设置 `tracking: false` |

### SMTP / SendGrid 示例

```yaml
# SMTP
plugins:
  email:
    use: true
    type: 'smtp'
    host: 'smtp.your-email.com'
    port: 465
    secure: true
    username: 'noreply@your-email.com'
    password: 'your-app-password'
    name: 'SSMgr 通知'
    # proxy: 'socks5://127.0.0.1:1080'

# SendGrid
plugins:
  email:
    use: true
    type: 'sendgrid'
    apiKey: 'SG.xxxxxxxx'
    email: 'noreply@your-domain.com'
    name: 'SSMgr 通知'
```

---

## AEAD-2022 加密策略

实际加密方式由 **`type: m` 控制端** 按端口下发（不依赖 `ssmanager` 全局默认）：

| 算法 | 密钥字节 | Base64 长度 | 推荐场景 |
| :--- | :--- | :--- | :--- |
| `2022-blake3-aes-256-gcm` | 32 | 44 | 默认推荐，AES-NI / ARMv8 Crypto 硬件加速 |
| `2022-blake3-aes-128-gcm` | 16 | 24 | 硬件 AES 下开销更低、吞吐更高 |
| `2022-blake3-chacha20-poly1305` | 32 | 44 | 无 AES 硬件加速的移动端或低功耗路由器 |

- **仅限 AEAD-2022 新增**：新建服务器、新建账号与新账号默认加密仅允许上述 3 种算法（历史 `chacha8`/`chacha12` 自动映射为 `chacha20`）。
- **单向升级**：存量旧短密码账号自动回退 `aes-256-gcm` 保持可用；老用户登录弹窗或账号页可任选上述 3 种算法之一（支持 CSPRNG 随机生成或由原密码 HMAC-SHA256 派生），一旦升级**不可降级退回**旧算法，后续仅可在 3 种 AEAD-2022 间切换。

---

## 多客户端订阅（强制 `https://`）

接口：`/api/user/account/subscribe/:token`（支持 `Subscription-Userinfo`、`Profile-Update-Interval: 24`、`Profile-Title` 响应头，未传 `type` 时按 `User-Agent` 自动识别）。

| 客户端 | `type`（别名） | 说明 |
| :--- | :--- | :--- |
| Shadowrocket | `shadowrocket`（`sr`） | Base64 节点列表（`REMARKS=`/`STATUS=`，含 `[ipv6]:port` 与插件） |
| Shadowrocket 规则 | `shadowrocket-conf`（`srconf`/`conf`） | 独立 `.conf` 分流与 DoH 配置 |
| Clash / Mihomo | `clash`（`mihomo`/`stash`） | YAML 配置（Fake-IP + DoH + Sniffer + 13 个策略组） |
| `sing-box` | `sing-box`（`singbox`/`sb`） | 1.12+/1.14+ JSON（`.srs` 规则集、DoH、TUN/Mixed、WG endpoints） |
| `shadowsocks-android` | `android`（`sip008`） | 标准 SIP008 JSON（UUID、路由枚举、流量字段、插件透传） |
| 通用 / 兼容 | `sip002`（`ss`）、`ssd`、`ssr`、`mellow`、`potatso` | 标准 URI 列表与存量格式 |

常用参数：`flow=1`（附加流量信息）、`ip=1`（域名转 IP）、`route=...&dns=...`（Android）、`inbound=tun|mixed&sbver=1.14`（`sing-box`）。

---

## CLI 与开发命令

```text
ssmgr [options]
  -V, --version                output the version number
  -c, --config [file]          config file, default: ~/.ssmgr/default.yml
  -d, --db [file]              sqlite3 file, sample: ~/.ssmgr/db.sqlite
  -t, --type [type]            s (server) / m (manager)
  -s, --shadowsocks [address]  ss-manager address, e.g. 127.0.0.1:6001
  -m, --manager [address]      manager address, e.g. 0.0.0.0:6002
  -p, --password [password]    shared manager password
  -r, --run [type]             spawn shadowsocks: rust / rust:aes-256-gcm / libev / python
  --debug / --multiCore / --isGfwUrl [url]
```

```bash
npm run build            # Gulp 5 + Webpack 5 构建前端资源
npm run check            # ESLint 10 静态检查
npm test                 # 运行单元与安全测试套件
npm audit --omit=dev     # 检查生产依赖漏洞
```

---

## 从旧版本迁移步骤

1. **停服与备份**：停止旧进程，备份 `.sqlite`（或 `mysqldump --single-transaction`）及 `~/.ssmgr`。
2. **升级运行时**：安装 Node.js 26 LTS（Linux 需 `libatomic1`）；节点端安装 `shadowsocks-rust` `ssmanager` 并用 `-r rust` 或 `systemd` 托管。
3. **切换 `SSM2` 协议**：
   - *同步升级*：生成 32 位随机密钥，更新并重启所有 `type: s`（`npm install --omit=dev`）与 `type: m`（`npm install`），在 WebGUI 同步节点密码。
   - *滚动升级*：先升 `s` 时临时加 `allowLegacyV1: true`；先升 `m` 时临时加 `manager.protocol: 'v1'`。全部升级完成后**立即移除临时字段**并轮换密码。
4. **自动结构与密码迁移**：首启自动补齐字段和复合索引（大流量表建索引可能需数十秒）；`mysql2` 原生兼容 MySQL 8；用户旧 MD5 密码首次登录自动无感升级为 `scrypt`；会话密钥持久化至 `~/.ssmgr/.session_secret`（需重新登录一次）。
5. **启用新功能**：在节点编辑页升入 AEAD-2022 并勾选同步端口；按需配置 `单 IPv6 节点` / `单域名节点` 及 `plugins.webgui.skin`。
6. **验收**：确认无 `Rejected legacy v1` / `authentication failed` 日志，验证旧回退账号与 AEAD-2022 账号均可正常连接、订阅与统计流量；异常时停服还原备份即可回滚。
