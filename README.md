[![NPM version][npm-image]][npm-url]
[![npm license][license-image]][download-url]

[npm-image]: https://img.shields.io/npm/v/shadowsocks-manager.svg?style=flat-square
[npm-url]: https://npmjs.org/package/shadowsocks-manager
[download-url]: https://npmjs.org/package/shadowsocks-manager
[license-image]: https://img.shields.io/npm/l/shadowsocks-manager.svg

# shadowsocks-manager

A shadowsocks manager tool for multi user and traffic control, modernized for **Node.js 26 Active LTS**, **AEAD-2022**, **IPv6 / Single-Domain nodes**, and **end-to-end encrypted (`SSM2`) control-plane communication**.

* AI Modernization Branch (`ai/modernize-aead2022-ssm2-security`): https://github.com/sijidou/shadowsocks-manager/tree/ai/modernize-aead2022-ssm2-security

---

## 核心升级与特性（Modernization Highlights）

* **现代运行环境与强制 TLSv1.2+**：完整适配 **Node.js 26 Active LTS（已实测 `v26.15.0`，同时兼容 `^22.22.2` / `^24.15.0` LTS）**、**Express 5**、**Knex 3**（`better-sqlite3@13` 内置 N-API 预编译包免源码编译并直接兼容已有 `.sqlite` 库；`mysql2@3` 原生兼容 MySQL 8.0+ `caching_sha2_password` 与 `ONLY_FULL_GROUP_BY`）、**Gulp 5 + Webpack 5** 与 **ESLint 10**；全局强制 `tls.DEFAULT_MIN_VERSION = 'TLSv1.2'`，生产与全量依赖 `npm audit` 均为 0 漏洞。
* **`SSM2` 节点加密通讯协议（`type: s` <-> `type: m`）**：基于临时 **X25519 ECDH**（前向保密 PFS）+ **`crypto.scrypt`** 抗暴力破解密钥拉伸（`N=32768, r=8, p=1`）+ **`HKDF-SHA256`** + 双向 **`HMAC-SHA256`** 认证 + 全帧 **`AES-256-GCM`** 认证加密 + 256 位原子防重放 + 源 IP 认证失败自动封禁；默认禁用旧版 v1 明文降级，首启自动生成 `0600` 高熵密钥，WebGUI 与 CLI 内置随机强密钥生成及强度评估。
* **AEAD-2022（SIP022）加密、单向升级与零停服平滑迁移**：聚焦广泛支持的主流加密——`2022-blake3-aes-256-gcm`、`2022-blake3-aes-128-gcm` 与 `2022-blake3-chacha20-poly1305`（已剔除缺乏客户端普及度的 `chacha8`/`chacha12` 变体，存量记录自动平滑映射至 `chacha20`）。**所有新增服务器、新增账号及默认配置仅允许 AEAD-2022**；配合 `shadowsocks-rust` (`ssmanager`)，存量旧短密码账号继续通过按端口回退至 `aes-256-gcm` 保持可用，WebGUI 登录后弹窗及账号页支持老用户**单向**平滑升级为任意主流 AEAD-2022 算法，升级后可在 3 种 AEAD-2022 算法间自由切换且**不可降级退回**老旧不安全算法。
* **多客户端现代订阅与强制 HTTPS**：统一重构 **Shadowrocket**（节点订阅 + 独立 `.conf` 规则配置 + `REMARKS`/`STATUS` 元数据）、**Clash / Mihomo YAML**（Fake-IP + DoH DNS + Sniffer + 13 个策略组）、**`sing-box` 1.12+/1.14+ JSON**（`.srs` 二进制规则集、DoH 类型化 DNS、TUN/Mixed 入站与 WireGuard Endpoints）与 **`shadowsocks-android`（SIP008 JSON）**（标准 RFC 4122 UUID、`route` 分流枚举、`bytes_used`/`bytes_remaining` 与插件参数透传），支持标准 `Subscription-Userinfo` 响应头、`User-Agent` 自动识别、URL-Safe Base64 SIP002 二维码，并**强制生成 `https://` 订阅链接**。
* **单 IPv6 与单域名 `type: s` 节点支持**：支持 `hostMode`（`auto` / `ipv6` / `domain`）与 `clientHost` 客户端连接地址覆盖，彻底避免 IPv6 `:` 误切分，完整适配 `[ipv6]:port` SIP002 URL、订阅、二维码、MAC 终端与 Clash `ipv6: true`。
* **精简冗余插件**：已移除 `telegram`、`webgui_telegram`、`alipay`、`webgui_ref`（邀请码）、`freeAccount` 与 `webgui_free_account` 插件及相关前后端功能（旧 YAML 配置文件若仍保留相关字段，启动时会自动告警并跳过）。
* **全面安全加固与流量统计重构**：
  * 用户密码升级为加盐 `crypto.scrypt` 哈希并无感迁移旧 `MD5` 密码；
  * 持久化随机 `sessionSecret`、`helmet` 安全头、登录/重置/订阅接口限流、子管理员组隔离、一次性邮箱验证码、防 SSRF IP 归属查询、AngularJS SCE 与 Markdown 净化；
  * 两阶段防丢数防重复采集流量、跨夏令时自然日聚合、复合索引（`idx_saveFlow*_id_accountId_time`）加速、`TB`/`PB` 单位展示；
  * 内置 TTL 内存存储，单进程场景下可设 `redis: false` 免依赖 Redis 运行。

---

## 环境依赖与安装（Dependencies & Install）

### 运行环境要求

* **Node.js**：推荐 **Node.js 26 Active LTS（`>= 26.0.0`，已实测 `v26.15.0`，见 `.nvmrc`）**；同时兼容维护期 LTS `^22.22.2` 与 `^24.15.0`（精简 Linux 系统使用官方/NodeSource Node 26 二进制时需安装 `libatomic1`）
* **Shadowsocks 核心（`type: s` 节点）**：推荐 **`shadowsocks-rust`**（`ssmanager >= 1.15`，推荐 `1.25.0+`；若仅跑非 2022 算法可继续使用 `shadowsocks-libev`）
* **数据库**：SQLite 3（默认，使用 `better-sqlite3@13`）或 MySQL 5.7 / 8.0+ / MariaDB（无需关闭 `ONLY_FULL_GROUP_BY`）
* **Redis**：多核 / 多实例部署推荐使用；单机轻量部署可在配置中设置 `redis: false` 使用内存回退存储

### 从源码安装

1. **控制端 / WebGUI（`type: m`）**（执行完整安装以触发 Gulp 5 + Webpack 5 编译前端 `plugins/webgui/libs/bundle.js`）：

```bash
git clone -b ai/modernize-aead2022-ssm2-security https://github.com/sijidou/shadowsocks-manager.git
cd shadowsocks-manager
npm install
node server.js -c /path/to/m.yml
```

2. **被控节点端（`type: s`）**（`package.json` 的 `prepare` 已兼容 `--omit=dev`，无需安装前端构建依赖）：

```bash
git clone -b ai/modernize-aead2022-ssm2-security https://github.com/sijidou/shadowsocks-manager.git
cd shadowsocks-manager
npm install --omit=dev
node server.js -c /path/to/s.yml
```

### 从 npm / CLI 运行

```bash
npm install -g shadowsocks-manager
ssmgr -c /path/to/config.yml
```

### 从 Docker 运行与构建

```bash
docker run --name ssmgr -idt -v ~/.ssmgr:/root/.ssmgr --net=host gyteng/ssmgr [ssmgr params...]
```

现代镜像构建参考（Ubuntu 24.04 + Node.js 26 LTS + `shadowsocks-rust`，详情可查看 `docker/` 目录下的各 `Dockerfile`）：

```dockerfile
FROM ubuntu:24.04
ARG SS_RUST_VERSION=1.25.0
RUN apt-get update && \
    export DEBIAN_FRONTEND=noninteractive && \
    apt-get install -y --no-install-recommends tzdata iproute2 curl ca-certificates xz-utils git sudo libatomic1 && \
    curl -fsSL https://deb.nodesource.com/setup_26.x | bash - && \
    apt-get install -y --no-install-recommends nodejs && \
    ARCH="$(uname -m)" && \
    case "$ARCH" in \
      x86_64) SS_ARCH="x86_64-unknown-linux-musl" ;; \
      aarch64) SS_ARCH="aarch64-unknown-linux-musl" ;; \
      *) echo "Unsupported arch: $ARCH"; exit 1 ;; \
    esac && \
    curl -fsSL "https://github.com/shadowsocks/shadowsocks-rust/releases/download/v${SS_RUST_VERSION}/shadowsocks-v${SS_RUST_VERSION}.${SS_ARCH}.tar.xz" -o /tmp/ss.tar.xz && \
    tar -xJf /tmp/ss.tar.xz -C /usr/local/bin ssmanager ssserver sslocal ssservice && \
    rm -f /tmp/ss.tar.xz && \
    npm install -g shadowsocks-manager && \
    rm -rf /var/lib/apt/lists/*
CMD ["ssmgr"]
```

---

## 快速配置与使用（Usage）

### 1. 在被控节点启动 Shadowsocks Core（`ssmanager`）与 `type: s` 节点端

被控节点（`type: s`）需要 `shadowsocks-rust` 提供的 `ssmanager` 二进制（推荐 `1.25.0+`；若仅跑非 2022 存量节点可继续使用 `shadowsocks-libev` 的 `ss-manager`）。支持以下**两种部署方式**：

#### 方式 A：使用 `-r rust`（或 `s.yml` 配置）由 `ssmgr` 一体化自动拉起 `shadowsocks-rust`（推荐单机快速部署）

确保系统 `PATH` 中已安装 `ssmanager`（如 `/usr/local/bin/ssmanager`），先生成 32 位高熵管理密钥：

```bash
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
```

创建 `s.yml`：

```yaml
type: s

shadowsocks:
  address: 127.0.0.1:6001
  # plugin: 'v2ray-plugin'       # 可选：全局 SIP003 插件路径
  # plugin-opts: 'server;tls'    # 可选：全局 SIP003 插件参数

manager:
  address: '0.0.0.0:6002'        # 单 IPv6 或双栈环境请使用 '[::]:6002' 或 '[你的IPv6]:6002'
  password: '<替换为生成的32位高熵随机密钥>'
  # rejectWeakPassword: true     # 可选：开启后若配置了弱密码则拒绝启动

# runShadowsocks: 'rust'         # 若不想每次命令行传 -r rust，可直接写入配置文件
db: '/root/.ssmgr/s.sqlite'
redis: false                     # 单机免 Redis 部署；若需启用请填 host/port/password/db
```

通过 `-r rust` 一键启动 `type: s` 节点并由其托管 `ssmanager` 子进程（`--multiCore` 模式下仅主 Worker 会拉起一次并在退出时自动清理）：

```bash
/path/to/shadowsocks-manager/bin/ssmgr -c /path/to/s.yml -r rust
# 或通过源码入口启动：
node server.js -c /path/to/s.yml -r rust
```

启动后在系统进程列表中看到的如下子进程命令**完全符合预期**：

```text
ssmanager -U -s :: --tcp-no-delay --tcp-fast-open -n 51200 --manager-addr 127.0.0.1:6001
```

各启动参数说明如下（详见 `init/runShadowsocks.js`）：

| 参数 | 作用说明 |
| :--- | :--- |
| `-U` | 同时开启 TCP 与 UDP 转发（Shadowsocks UDP Relay） |
| `-s ::` | 监听 IPv6 `::` 通配地址（在 `bindv6only=0` 的常见 Linux 上同时接收 IPv4-mapped 与 IPv6 客户端连接） |
| `--tcp-no-delay` | 禁用 Nagle 算法，降低交互式连接延迟 |
| `--tcp-fast-open` | 启用 TCP Fast Open（TFO） |
| `-n 51200` | 将子进程最大打开文件描述符（`nofile`）上限设为 `51200` |
| `--manager-addr 127.0.0.1:6001` | 仅绑定本地回环 UDP 控制端口，与 `s.yml` 的 `shadowsocks.address` 对接（与 `--manager-address` 互为等效别名，切勿暴露到公网） |

> **说明：关于省略 `-m` 与移除 `--tcp-multipath`**
> 1. **为何不再默认传入 `-m`？** 经核对 `shadowsocks-rust`（1.25.0）源码与 CLI 帮助，`-m / --encrypt-method` 是**可选参数**（`Option<CipherKind>`），可以省略。`ssmgr` 在创建或同步每个用户端口时，都会通过本地 UDP Manager API 显式发送端口级 `"method"`（见 `services/shadowsocks.js`）：
>    `add: {"server_port": 端口, "password": "密钥", "method": "实际加密算法"}`
>    `ssmanager` 会按每个端口收到的 `method` 字段启动对应实例，因此**同一 `ssmanager` 进程内可以同时运行 `2022-blake3-*` 端口与历史存量回退的 `aes-256-gcm` 端口**（未传 `method` 的第三方调用会回退至 `chacha20-ietf-poly1305`）。如确有需要指定进程级兜底算法，仍可通过 `-r rust:aes-256-gcm` 或在 `s.yml` 写 `runShadowsocks: 'rust:aes-256-gcm'` 显式传入。
> 2. **为何移除 `--tcp-multipath`？** MPTCP（Multipath TCP）在部分 Linux 内核、云厂商网络栈与中间路由设备上尚不稳定，因此已从默认启动参数中移除。

#### 方式 B：将 `ssmanager` 与 `ssmgr` 分离独立托管（适合 `systemd` 生产维护）

如果希望升级/重启 `ssmgr` 时不中断已连接的 Shadowsocks 代理隧道，可用 `systemd` 或 `supervisor` 单独运行 `ssmanager`：

```bash
ssmanager -U -s :: --tcp-no-delay --tcp-fast-open -n 51200 --manager-addr 127.0.0.1:6001
```

再在去掉 `-r` 参数及 `runShadowsocks` 后启动 `ssmgr`：

```bash
node server.js -c /path/to/s.yml
```

> 如暂时使用 `shadowsocks-libev`（不支持 AEAD-2022），可使用 `-r libev` 或单独运行 `ss-manager -m aes-256-gcm -u --manager-address 127.0.0.1:6001`。请确保 `--manager-addr` / `--manager-address` 始终绑定回环地址 `127.0.0.1:6001` 或 `[::1]:6001`。

### 2. 配置并启动 `type: m` 控制端（WebGUI 完整指南）

控制端（`type: m`）负责管理多个 `type: s` 节点、用户账号、流量统计、邮件验证码、充值与订阅链接。创建 `m.yml`（例如 `~/.ssmgr/webgui.yml`）：

```yaml
type: m

# 数据库：新手推荐 SQLite（无需额外安装数据库服务，自动建表）
db: '/root/.ssmgr/webgui.sqlite'

# 若改为使用 MySQL 5.7 / 8.0+ / MariaDB，请注释上面 db 并取消下面注释：
# db:
#   host: '127.0.0.1'
#   port: 3306
#   user: 'ssmgr'
#   password: 'your-db-password'
#   database: 'ssmgr'

# 单机/单进程部署可设为 false（内置内存存储，无需安装 Redis）
# 多核（--multiCore）或多实例部署请改为 Redis 连接配置：
# redis:
#   host: '127.0.0.1'
#   port: 6379
#   password: ''
#   db: 0
redis: false

plugins:
  # ===== 核心必选插件 =====
  flowSaver:
    use: true          # 定时采集并聚合各节点流量
  user:
    use: true          # 用户系统与 scrypt 密码鉴权
  account:
    use: true          # 代理账号、端口、到期与流量限额
  macAccount:
    use: true          # 可选：路由器/MAC 绑定账号支持
  group:
    use: true          # 用户分组与子管理员隔离（webgui 依赖）
  webgui_order:
    use: true          # 套餐/订单模板（webgui 依赖）
  account_checker:
    use: true          # 定时将账号变更同步到各 type: s 节点
  webgui_tag:
    use: true          # 服务器标签（如 #hide 隐藏节点）

  # ===== 邮件插件（用于注册验证码、找回密码、订单通知；详见下一节）=====
  email:
    use: true
    type: 'mailgun'                          # 推荐 mailgun（HTTPS 443，无 SMTP 封端口问题）；也支持 smtp / sendgrid
    region: 'us'                             # 域名所在区域：'us'（美国）、'eu'（欧盟）或 'au'（澳大利亚，仅合同版）
    domain: 'mg.example.com'                 # 在 Mailgun 验证通过的发信域名（建议二级域名）
    apiKey: 'your-mailgun-sending-api-key'   # Mailgun 的 Sending API Key（最小权限）或 Private API Key
    email: 'noreply@mg.example.com'          # 发件人邮箱（可选，默认 noreply@<domain>）
    name: 'My SSMGR'                         # 发件人显示名称（可选）
    tracking: false                          # 建议设为 false，避免验证码/重置密码链接被追踪域名改写

  # ===== WebGUI 面板核心配置 =====
  webgui:
    use: true
    host: '127.0.0.1'                        # 配合 Nginx/Caddy 反代时仅监听本机回环更安全；直连公网可改为 '0.0.0.0'
    port: 8080                               # 面板监听端口
    site: 'https://panel.example.com'        # 对外访问的完整 HTTPS 地址（末尾不要加 /），用于重置密码链接、PayPal 回调与订阅地址
    # trustProxy: 'loopback'                 # 反向代理在本机时默认为 'loopback'；异机反代请填写代理 IP/CIDR，如 'loopback, 10.0.0.0/8'
    # sessionSecret: '<固定长随机密钥>'        # 可选；留空时首次启动会自动生成并保存到 ~/.ssmgr/.session_secret（0600）
    # admin_username: 'admin@example.com'    # 可选；空数据库首次启动时自动创建 id=1 管理员
    # admin_password: 'StrongAdminPassword!' # 可选；仅当用户表为空时生效
    # tls:                                   # 可选；若不使用 Nginx/Caddy 反代，可直接配置证书开启原生 HTTPS（TLSv1.2+）
    #   key: '/etc/ssl/private/panel.key'
    #   cert: '/etc/ssl/certs/panel.crt'
    #   # ca: '/etc/ssl/certs/chain.pem'
    # language: 'zh-CN'                      # 默认界面语言（如 'zh-CN' / 'en-US' / 'ja-JP' / 'ko-KR' / 'ru-RU'）
    # skin: 'default'                        # 首页皮肤（default / bing / fs_bing）
    # icon: '/path/to/icon.png'              # 自定义网页图标路径
    # cdn: 'https://cdn.example.com'         # 可选静态资源 CDN 前缀
    # cors: ['https://panel.example.com']    # 可选跨域白名单

  # ===== 可选扩展插件 =====
  # giftcard:
  #   use: true                              # 充值码/兑换码功能
  # paypal:
  #   use: true                              # PayPal 在线支付
  #   mode: 'live'                           # 'sandbox' 或 'live'
  #   client_id: 'your-paypal-client-id'
  #   client_secret: 'your-paypal-client-secret'
  # webgui_crisp:
  #   use: true                              # Crisp 在线客服
  #   websiteId: 'your-crisp-website-id'
  # webgui_autoban:
  #   use: true                              # 短时超流量自动临时封禁端口
  #   speed: 10
  #   data:
  #     - accountId: '1-100'
  #       serverId: '1-10'
  #       time: '30m'
  #       flow: '10g'
  #       banTime: '10m'
```

#### `plugins.webgui` 常用配置项说明

| 配置项 | 必填 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `use` | 是 | `false` | 是否启用 WebGUI 面板 |
| `host` | 否 | `'0.0.0.0'` | 监听地址；前置 Nginx / Caddy 反代时强烈建议填 `'127.0.0.1'` |
| `port` | 否 | `8080` | 监听端口 |
| `site` | 是 | — | 站点公网地址，**请填写 `https://你的域名` 且末尾不要加 `/`**（影响重置密码邮件、PayPal 回调及订阅链接） |
| `trustProxy` | 否 | `'loopback'` | Express 信任代理设置，用于正确识别访客真实 IP 与 `X-Forwarded-Proto` |
| `sessionSecret` | 否 | 自动生成 | 会话签名密钥；不填则持久化在 `~/.ssmgr/.session_secret` |
| `admin_username` / `admin_password` | 否 | — | 仅在全新空数据库首启时自动创建主管理员；也可留空，首启后直接在网页注册第一个用户成为管理员 |
| `tls.key` / `tls.cert` / `tls.ca` | 否 | — | 直接由 Node.js 提供原生 HTTPS（TLSv1.2+），适合不装 Nginx/Caddy 的场景 |

#### 为 WebGUI 配置 HTTPS 反向代理（强烈推荐）

由于部分代理客户端在拉取订阅时**不会自动跟随 `http://` -> `https://` 跳转**，且为了保护面板登录与订阅令牌安全，请务必为 WebGUI 启用 HTTPS。

* **方式 1：Caddy（自动申请并续期 SSL 证书，最简单）**

  ```caddyfile
  panel.example.com {
      reverse_proxy 127.0.0.1:8080
  }
  ```

* **方式 2：Nginx（需提前准备证书，如 Certbot / acme.sh）**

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

#### 启动控制端与新手后台初始化步骤

启动 `type: m` 控制端：

```bash
/path/to/shadowsocks-manager/bin/ssmgr -c /path/to/m.yml
# 或通过源码入口启动：
node server.js -c /path/to/m.yml
```

> 首次启动时若在日志中看到 `Ignoring invalid configuration option ...`，说明仍在运行旧版本代码；当前版本已移除 `mysql2` 无效 `collate` 参数并兼容 MySQL 8.0+。

启动成功后，按以下 4 步完成新手初始化：

1. **创建并登录管理员账号**：
   * 打开 `https://panel.example.com`。若未在 `m.yml` 中配置 `admin_username` / `admin_password`，**第一个注册成功的邮箱账号会自动成为主管理员（`id = 1`）**。
   * 如尚未配好邮件服务，也可直接在 `m.yml` 中填入 `admin_username` 和 `admin_password`（需空库首启），即可直接登录。
2. **添加 `type: s` 服务器节点**：
   * 登录后台 → **服务器** → 点击右下角 **`+`** 新增节点。
   * 填写节点名称、**地址方式 (Type S)**（`自动识别` / `单 IPv6 节点` / `单域名节点`）、服务器地址（裸 IPv4、裸 IPv6 如 `2001:db8::1` 或域名）、管理端口（对应 `s.yml` 的 `manager.address` 端口，如 `6002`）、管理密码（与 `s.yml` 的 `manager.password` 完全一致）、AEAD-2022 加密方式、端口偏移与流量倍率。
   * 保存后等待约 1 分钟，回到服务器列表确认能看到节点版本号与状态心跳即说明 `SSM2` 通讯已建立。
3. **检查面板基础设置与账号设置**：
   * **设置 → 基本设置**：修改站点标题、主题色，并决定是否开启「开放注册」。
   * **设置 → 账号设置**：设置端口分配范围（如 `50000-51000`）、「新账号默认加密方式」（仅限 3 种主流 AEAD-2022 算法）及「订阅链接」开关。
   * **设置 → 邮件设置**：可自定义注册验证码、重置密码、订单完成邮件的标题与正文（验证码邮件中使用 `${code}` 占位符）。
4. **分配账号并获取 HTTPS 订阅链接**：
   * 在 **账号** 页面点击右下角 **`+`** 新建账号并关联用户（或在 **用户** 详情页分配），然后在账号详情页点击 **「订阅链接」**。
   * 面板生成的所有订阅与导入链接均已**强制以 `https://` 开头**，直接复制到 Shadowrocket / Clash / `sing-box` / `shadowsocks-android` 即可使用。

```text
+-------------+    +-------------+       +------+
| Shadowsocks |    | Shadowsocks |  ...  |      |
| ssmanager   |    | ssmanager   |       |      |
+-------------+    +-------------+       +------+
       |                 |                  |
       | UDP             | UDP              |
+-------------+    +-------------+       +------+
| ssmgr       |    | ssmgr       |  ...  |      |
| with type s |    | with type s |       |      |
+-------------+    +-------------+       +------+
       |                 |                  |
       +------------+----+--------  ...  ---+
                    |
                    | SSM2 (X25519 + scrypt + AES-256-GCM)
             +---------------+
             | ssmgr plugins |
             |  with type m  |
             +---------------+
```

---

## 邮件发送配置详解（Mailgun 推荐接入 / SMTP / SendGrid）

注册验证码、找回密码和订单通知依赖 `plugins.email` 插件。很多云服务器厂商默认封禁了 `25`、`465`、`587` 等出站 SMTP 端口，因此**新手优先推荐使用 Mailgun HTTP API（走标准 HTTPS 443 端口，且无需维护邮箱密码）**。

### 1. Mailgun 接入步骤（新手向，基于最新 Mailgun API v3）

#### 第一步：在 Mailgun 添加并验证发信域名

1. 注册并登录 Mailgun 控制台，进入 **Sending → Domains → Add New Domain**。
2. 推荐使用子域名作为发信域（例如 `mg.example.com`），避免影响主域名原有邮箱解析。
3. **记下创建时选择的区域（Region）**：
   * **US（美国区域）**：API 端点为 `https://api.mailgun.net`（默认）
   * **EU（欧盟区域）**：API 端点为 `https://api.eu.mailgun.net`
   * **AU（澳大利亚区域）**：API 端点为 `https://api.au.mailgun.net`（仅合同版支持）
4. 按照控制台提示，前往你的 DNS 服务商（如 Cloudflare）添加相应的 **`TXT`（SPF 与 DKIM）** 记录，以及按需添加 `MX` / `CNAME` 记录（仅发验证码邮件时 `CNAME` 追踪记录可跳过并关闭 Tracking）。
5. 返回 Mailgun 点击 **Verify DNS Settings**，等待 SPF 与 DKIM 状态均变为绿色已验证。

#### 第二步：创建发信 API Key

* **推荐（最小权限）**：进入 **Sending → Domain settings → Sending API keys → Add sending key**，创建一个仅允许该域名发信的密钥并妥善保存（密钥仅显示一次）。
* **备用**：也可在 **API Security** 中使用账户级 Private API Key。
* **注意**：不要误填 `Public validation key` 或 `HTTP webhook signing key`。

#### 第三步：写入 `m.yml` 配置

```yaml
plugins:
  email:
    use: true
    type: 'mailgun'
    region: 'us'                             # 必须与发信域名所在区域一致：'us' / 'eu' / 'au'
    domain: 'mg.example.com'                 # 你的已验证域名（或 sandboxXXXX.mailgun.org）
    apiKey: '替换为你的 Sending API Key'
    email: 'noreply@mg.example.com'          # 发件人地址（可选；不填则默认 noreply@<domain>）
    name: 'SSMgr 通知'                       # 发件人显示名（可选；不填则不加多余空引号）
    tracking: false                          # 强烈建议 false：防止重置密码链接被重写或触发垃圾邮件拦截
    # trackingClicks: false                  # 可选：单独关闭点击追踪
    # trackingOpens: false                   # 可选：单独关闭打开追踪
    # requireTls: true                       # 可选：强制 Mailgun 投递到对方邮箱服务器时使用 TLS
    # replyTo: 'support@example.com'         # 可选：用户点击回复时的默认收件邮箱
    # tag: 'ssmgr'                           # 可选：标签（字符串或数组），方便在 Mailgun 控制台筛选日志
    # testMode: false                        # 可选：设为 true 时只验证请求参数、不真实投递
    # deliverWithin: '30m'                   # 可选：最大投递重试时间窗口（5m ~ 24h）
    # timeout: 15000                         # 可选：HTTP 请求超时时间（毫秒），默认 15000
```

> **向后兼容说明**：程序同时兼容旧版 `baseUrl` 写法（例如 `baseUrl: 'https://api.mailgun.net/v3/mg.example.com'` 或 EU 区域 `baseUrl: 'https://api.eu.mailgun.net/v3/mg.example.com'`），且不再把 `apiKey` 拼在 URL 中，改用更安全的标准 **HTTP Basic Auth（`Authorization: Basic`）** 与强制 TLSv1.2+ 连接。

#### 第四步：Mailgun 新手常见问题排查

| 现象 / 报错 | 常见原因与解决办法 |
| :--- | :--- |
| `401 Unauthorized` | 检查两件事：① `region`（`us` / `eu` / `au`）是否与域名创建时的区域一致（常见误用 US 默认地址调用 EU 域名）；② `apiKey` 是否为有效的 Sending / Private API Key，而非 Public 或 Webhook Key |
| `403 Forbidden` | ① 使用 Mailgun 免费 **Sandbox 沙盒域名**时，必须在控制台 **Authorized Recipients** 中预先添加并确认收件人邮箱；② 若使用 Sending Key，确认该 Key 属于 `domain` 对应域名且域名已完成 DNS 验证 |
| `404 Not Found` | 检查 `domain` 是否拼写错误（不要带 `https://` 或 `/messages` 路径），以及 `region` 是否正确 |
| 邮件能发但重置密码链接异常 | 在 `m.yml` 设置 `tracking: false`，避免 Mailgun 将重置链接替换为 HTTP 追踪跳转域名 |
| 邮件进入垃圾箱 | 确认 Mailgun 控制台 SPF 与 DKIM 均为绿色已验证；使用 `noreply@你的已验证子域` 作为 `email` |
| 刚配置完不生效 | 修改 `m.yml` 后务必重启 `ssmgr`，并在 **Sending → Logs** 查看投递状态 |

### 2. SMTP 发信示例（自建邮局 / 腾讯企业邮 / Gmail 应用专用密码）

```yaml
plugins:
  email:
    use: true
    type: 'smtp'
    host: 'smtp.your-email.com'
    port: 465                                # SSL/TLS 通常用 465（secure: true）；STARTTLS 用 587（secure: false）
    secure: true
    username: 'noreply@your-email.com'
    password: 'your-smtp-app-password'
    name: 'SSMgr 通知'
    # proxy: 'socks5://127.0.0.1:1080'       # 可选：若 VPS 封禁出站 SMTP 端口，可通过 SOCKS5/HTTP 代理转发
```

### 3. SendGrid HTTP API 示例

```yaml
plugins:
  email:
    use: true
    type: 'sendgrid'
    apiKey: 'SG.xxxxxxxx'
    email: 'noreply@your-domain.com'         # 需在 SendGrid 完成 Sender Verification
    name: 'SSMgr 通知'
```

---

## 加密方式决策机制、客户自助选择与单向安全升级策略（AEAD-2022 Policy）

### 1. 加密方式由谁决定？

* **实际连接加密方式完全由 `type: m` 控制端（WebGUI / 账号系统）决定并动态下发**，不由 `s.yml` 或 `-r rust` 默认的 `-m aes-256-gcm` 决定。
* 每个用户端口的有效加密算法按以下优先级解析（详见 `init/ciphers.js` `resolveEffectiveMethod`）：
  1. **账号独立指定算法**（用户在 WebGUI 自行选定或管理员在编辑账号时设置）；
  2. **仅存量旧账号为 `inherit` 或留空时**继承所属服务器节点配置 `server.method`；若存量账号的密码仍为旧版短密码、不符合 AEAD-2022 规范所需定长 Base64 PSK 长度，则自动为该端口**平滑回退至 `aes-256-gcm`**，避免老客户端断连。

### 2. 可选 AEAD-2022 算法说明与选型建议

| 加密方式 | 密钥长度（PSK） | Base64 字符串长度 | 适用设备与特点 |
| :--- | :--- | :--- | :--- |
| `2022-blake3-aes-256-gcm` | 32 Bytes | 44 字符 | **默认推荐**：x86 AES-NI / ARMv8 Crypto 硬件加速首选，兼顾强安全性与高吞吐 |
| `2022-blake3-aes-128-gcm` | 16 Bytes | 24 字符 | 在支持硬件 AES 加速的设备上吞吐更高、首包与加解密开销更低 |
| `2022-blake3-chacha20-poly1305` | 32 Bytes | 44 字符 | 无硬件 AES 加速的移动端、老旧 ARM 路由器或低功耗 VPS 首选 |

> **说明**：缺乏广泛客户端兼容性的 `chacha8` 与 `chacha12` 变体已从可选与新增列表中移除；若升级前数据库仍存有上述历史加密标识，系统会在节点同步与订阅生成阶段自动平滑映射至 `2022-blake3-chacha20-poly1305`（旧短密码账号自动回退至 `aes-256-gcm`），且仅允许变更到上述 3 种主流 AEAD-2022 算法之一。

### 3. 客户在 WebGUI 自助选择与升级方式

* **存量旧加密账号（升级过渡）**：登录 WebGUI 后会看到升级提示弹窗（或在账号详情页进入升级向导），可**任选上述 3 种 AEAD-2022 算法之一**，支持：
  * **一键 CSPRNG 生成标准 Base64 随机密钥**（推荐，安全性最高）；
  * **由原密码经 HMAC-SHA256 确定性派生**合规长度密钥（仅升级向导可选）。
  * 如老客户端暂时不支持 AEAD-2022，也可点击 **稍后提醒 / 暂不升级** 继续保留原旧加密。
* **已使用 AEAD-2022 的账号（自助切换）**：用户在个人账号页打开 **「修改密码 / 加密方式」** 对话框，即可**在 3 种主流 AEAD-2022 算法间自由切换**：
  * 当新算法所需密钥字节长度变化（例如从 32 字节的 `2022-blake3-aes-256-gcm` 切换到 16 字节的 `2022-blake3-aes-128-gcm`）或当前密码长度不符合目标算法要求时，界面会自动生成匹配长度的标准 Base64 密钥；
  * 保存后控制端会实时向所有 `type: s` 节点下发最新 `method` 与 `password`，**客户需同步更新代理客户端配置 / 重新扫码或刷新订阅链接**。

### 4. 严格单向安全升级规则（不可退回不安全加密）

为防止弱加密回滚或意外引入不安全算法，前后端与命令行已统一强制如下策略：

* **仅允许 AEAD-2022 的新增入口**：
  * 管理员通过 WebGUI、HTTP API 或 CLI 新建 `Shadowsocks` 节点服务器；
  * 管理员或注册/发卡/订单流程创建新账号；
  * WebGUI 后台「设置 → 账号设置 → 新账号默认加密方式」。
* **存量兼容与单向锁定（不可逆）**：
  * 历史遗留的老加密账号或老节点允许保留**当前原旧算法**维持可用（或仅修改同算法密码），但**禁止横向切换**为其他不安全或弱加密算法（如禁止从 `aes-256-gcm` 切换为 `chacha20-ietf-poly1305` 或 `aes-256-cfb`）；
  * 账号或节点**一旦升级到任意 AEAD-2022 算法，即永久锁定至 AEAD-2022 范围**：后续可在 3 种主流 AEAD-2022 算法之间任意切换，但**无法再降级退回** `aes-256-gcm`、`chacha20-ietf-poly1305`、`aes-256-cfb` 或 `inherit`（WebGUI 下拉选项会自动屏蔽旧算法，后端 API 校验同样拒绝任何降级请求）。

---

## 多客户端订阅与分流规则（Shadowrocket / Clash / sing-box / shadowsocks-android）

订阅接口位于 `/api/user/account/subscribe/:token`（或 `/api/user/account/subscribe/:mac`），由 `plugins/webgui/server/subscribe.js` 统一处理，并自动返回标准 HTTP 订阅头：`Subscription-Userinfo`（`upload=0; download=...; total=...; expire=...`）、`Profile-Update-Interval: 24`、`Profile-Title`（UTF-8 Base64）与 `Cache-Control: no-store`。

> **强制 HTTPS 订阅链接**：WebGUI 订阅弹窗及 App 端会自动将订阅与规则地址规范化为 **`https://`**（即使配置中 `site` 误填为 `http://` 或省略协议），防止部分代理客户端因不跟随 `http -> https` 重定向而拉取失败。部署时请务必为 `plugins.webgui.site` 配置有效 HTTPS 证书（推荐 Caddy / Nginx 反代或原生 `tls` 配置）。

### 1. 支持的客户端格式与 `type` 参数

若未传 `type` 参数，服务端会根据请求头 `User-Agent` 自动识别客户端（`sing-box`/`SFA`/`SFI`/`SFM`/`SFT` → `sing-box`；`Clash`/`Mihomo`/`Stash`/`FlClash`/`Verge` → `clash`；`shadowsocks-android` → `android`；其余默认返回 `shadowrocket`）：

| 客户端 | 查询参数 `type`（别名） | 输出格式与核心特性 |
| :--- | :--- | :--- |
| **Shadowrocket（节点列表）** | `shadowrocket`（`sr`） | Base64 编码节点列表：顶部携带 `REMARKS=` 与 `STATUS=`（开启 `flow=1` 时显示真实已用/总流量与到期时间，不再插入伪造 `localhost` 假节点）；支持 URL-Safe Base64 SIP002 `ss://`（含 SIP003 插件与 `[ipv6]:port`）、`trojan://` 与 `wg://` |
| **Shadowrocket（独立 `.conf` 规则）** | `shadowrocket-conf`（`srconf`、`conf`） | 输出标准 Shadowrocket `.conf` 配置文件（`[General]`、`[Rule]`、`[Host]`、`[URL Rewrite]`），包含 DoH DNS 覆写、IPv6 支持与完整智能分流策略 |
| **Clash / Mihomo** | `clash`（`mihomo`、`stash`） | 生成完整 YAML 配置（见 `plugins/webgui/server/clash.js`）：`mixed-port: 7890`、Sniffer、`Fake-IP` + DoH DNS（含国内域名直连策略）、13 个策略组（`🔰 节点选择`、`⚡ 自动选优`、`🔄 故障转移`、`🤖 AI 服务`、`📲 Telegram`、`🎬 流媒体`、`📹 YouTube`、`🎥 Netflix`、`🍎 苹果服务`、`Ⓜ️ 微软服务`、`🛑 广告拦截`、`🐟 漏网之鱼`、`🎯 全球直连`），支持 SS（含 `udp: true`、插件与 `ipv6`）、Trojan 与 WireGuard |
| **`sing-box`（1.12+ / 1.14+）** | `sing-box`（`singbox`、`sb`） | 生成现代 `sing-box` JSON（见 `plugins/webgui/server/singbox.js`）：完全移除已废弃的 `geosite:`/`geoip:`/`block`/`dns` 出站，改用类型化 DoH DNS（`type: "https"`）、远程二进制 `.srs` 规则集、`route.default_domain_resolver`、`route.rules` 动作（`sniff`/`hijack-dns`/`reject`）与 WireGuard `endpoints`；默认使用 `download_detour`（1.12/1.13 兼容），当传入 `sbver=1.14` 或 `User-Agent` 为 `sing-box/1.14+` 时自动切换为 `http_clients` + `default_http_client` |
| **`shadowsocks-android`（SIP008）** | `android`（`sip008`、`shadowsocks-android`） | 严格遵循官方 SIP008 JSON 规范（无虚假 `localhost` 节点）：`version: 1`、`remarks`、`bytes_used`、`bytes_remaining`；每个 `servers` 项均包含确定性 RFC 4122 UUID `id`、`route`（合法值：`all`、`bypass-lan`、`bypass-china`、`bypass-lan-china`、`gfwlist`、`china-list`、`custom-rules`，默认 `bypass-lan-china`）、`remote_dns`、`ipv6: true`、`udpdns: false` 以及 `plugin` / `plugin_opts`（并将 `simple-obfs` 自动规范化为 `obfs-local`） |
| **标准 SIP002 / 兼容格式** | `sip002`（`ss`）、`ssd`、`ssr`、`mellow`、`potatso` | 标准 URL-Safe Base64 `ss://` 列表及存量兼容格式 |

### 2. 扩展查询参数与 WebGUI 订阅弹窗

* **常用查询参数**：
  * `flow=1`：在支持流量展示的响应中附带剩余/已用统计（如 Shadowrocket `STATUS=` 行、SIP008 `bytes_*`、`Subscription-Userinfo` HTTP 头始终返回）；
  * `ip=1`：将域名节点地址解析为 IP 后下发；
  * `route=...` & `dns=...`（仅 `type=android`）：指定 `shadowsocks-android` 预设路由与 `remote_dns`（默认 `dns.google`）；
  * `inbound=tun|mixed` & `sbver=1.14`（仅 `type=sing-box`）：切换 `TUN` 全局模式（默认）或本地 `Mixed` 端口模式（`127.0.0.1:2080`），以及 `1.14+` HTTP 客户端字段格式。
* **内置精细分流规则**：统一覆盖局域网与保留段（IPv4/IPv6）直连、广告与追踪域名拦截、AI 服务（OpenAI / ChatGPT / Claude / Gemini / Grok / Perplexity / Cursor / Copilot 等）、Telegram 域名与官方 AS IPv4/IPv6 网段、流媒体（YouTube / Netflix / Disney+ / TikTok / Spotify 等）、GitHub 与海外开发平台（优先级高于微软直连规则）、Apple / Microsoft / Steam CN 国内分流、中国大陆域名与 `GEOIP,CN` 直连，其余流量统一走代理兜底。
* **WebGUI 订阅弹窗**：支持一键切换客户端类型、配置 Android 分流策略与 `sing-box` 入站模式，并提供 **Shadowrocket**（`shadowrocket://add/sub://...` 与 `.conf` 一键导入）、**Clash / Mihomo**（`clash://install-config?url=...`）及 **`sing-box`**（`sing-box://import-remote-profile?url=...`）一键跳转导入按钮。

---

### 命令行参数（CLI Parameters）

`ssmgr --help` 支持如下参数（命令行参数优先级高于配置文件）：

```text
Usage: ssmgr [options]

  Options:
    -V, --version                output the version number
    -c, --config [file]          config file, default: ~/.ssmgr/default.yml
    -d, --db [file]              sqlite3 file, sample: ~/.ssmgr/db.sqlite
    -t, --type [type]            type, s for server side, m for manager side
    -s, --shadowsocks [address]  ss-manager address, sample: 127.0.0.1:6001
    -m, --manager [address]      manager address, sample: 0.0.0.0:6002
    -p, --password [password]    manager password, both server side and manager side must be equals
    -r, --run [type]             run shadowsocks from child_process, sample: rust / rust:aes-256-gcm / libev / python
    --debug                      show debug message
    --multiCore                  multi core
    --isGfwUrl [isGfwUrl]        custom gfw status url
    -h, --help                   display help for command
```

### 开发与测试命令

```bash
npm run build            # 使用 Gulp 5 + Webpack 5 编译 WebGUI 前端资源
npm run check            # 运行 ESLint 10 静态检查
npm test                 # 运行全部 16 个单元与端到端安全测试套件（共 41 个测试用例）
npm audit --omit=dev     # 检查生产依赖安全漏洞
```

---

## 从现有版本平滑迁移指南（Migration Guide）

### 一、迁移前准备与备份（必做）

1. **停止运行中的旧版 `ssmgr` 进程**（如 `pm2 stop all` 或 `systemctl stop ssmgr`）。
2. **备份数据库**：
   * **SQLite**：备份所有 `.sqlite` 数据库文件（默认位于 `~/.ssmgr/` 下）。
   * **MySQL / MariaDB**：
     ```bash
     mysqldump -u root -p --single-transaction ssmgr > ssmgr_backup_$(date +%F).sql
     ```
3. **备份配置文件**：
   ```bash
   cp -a ~/.ssmgr ~/.ssmgr.bak.$(date +%F)
   ```

### 二、基础运行环境升级

1. **升级 Node.js 至最新 Node.js 26 Active LTS（已实测 `v26.15.0`；亦兼容 `^22.22.2` / `^24.15.0`）**：
   ```bash
   # 使用 nvm（推荐）
   nvm install 26 && nvm use 26

   # 或 Ubuntu/Debian 使用 NodeSource 26.x（Linux 下 Node 26 官方/NodeSource 二进制依赖 libatomic1）
   sudo apt-get update && sudo apt-get install -y libatomic1
   curl -fsSL https://deb.nodesource.com/setup_26.x | sudo -E bash -
   sudo apt-get install -y nodejs
   node -v
   ```
2. **节点端切换至 `shadowsocks-rust`（启用 AEAD-2022 前提）**：
   * 安装 `shadowsocks-rust` 的 `ssmanager`（推荐 `1.25.0+`），可采用以下任意一种启动方式：
     * **一体化拉起**：直接在启动 `type: s` 时传入 `-r rust`（或在 `s.yml` 配置 `runShadowsocks: 'rust'`），例如 `/path/to/bin/ssmgr -c /path/to/s.yml -r rust`，程序会自动拉起 `ssmanager -U -s :: --tcp-no-delay --tcp-fast-open -n 51200 --manager-addr 127.0.0.1:6001`（默认已省略可选 `-m` 并移除不稳定的 `--tcp-multipath`）；
     * **独立托管**：使用 `systemd` 单独运行上述 `ssmanager` 命令，再不带 `-r` 启动 `ssmgr -c /path/to/s.yml`。
   * `ssmgr` 会按端口在 UDP `add` 指令中显式下发 `method`，因此同一 `ssmanager` 实例可同时运行 `aes-256-gcm`（老账号回退）与 `2022-blake3-*`（新/已升级账号）端口。若个别节点暂留 `shadowsocks-libev`，请将 WebGUI 中该节点加密保持为其原有算法（勿升至 AEAD-2022）。

### 三、核心升级顺序与 `SSM2` 协议切换

新版默认启用 **`SSM2`** 双向认证加密协议，并**默认拒绝旧版 v1 明文请求**以防降级攻击。请按节点规模选择以下方案之一：

* **方案 A：停机同步升级（节点较少时推荐）**
  1. 生成 32 位高熵随机密钥（可用上文 `crypto.randomBytes(24).toString('base64url')`）。
  2. 更新所有 `type: s` 节点至 `ai/modernize-aead2022-ssm2-security` 分支，运行 `npm install --omit=dev`，修改 `s.yml` 中的 `manager.password` 为高熵随机密钥后启动。
  3. 更新 `type: m` 控制端至新分支，运行 `npm install`（自动构建前端静态包）并启动。
  4. 登录 WebGUI → 编辑各服务器，更新对应的节点管理密码并保存（可开启 `manager.rejectWeakPassword: true` 强化校验）。
* **方案 B：多节点零停机滚动升级（灰度过渡）**
  * **若先升 `type: s`、后升 `type: m`**：在先升级的 `s.yml` 中临时加上 `allowLegacyV1: true`（允许暂接旧版 v1 请求）；待全部 `type: m` 升级完成并正常使用 `SSM2` 后，**务必删除 `allowLegacyV1: true`** 并轮换节点 `manager.password`。
  * **若先升 `type: m`、后升 `type: s`**：在 `m.yml` 中临时加上 `manager.protocol: 'v1'`；待全部 `type: s` 节点完成升级后，**删除 `m.yml` 中的 `protocol: 'v1'`** 并轮换节点 `manager.password`。

### 四、数据库、密码与会话的自动迁移机制

首次启动新版后，程序会自动完成幂等结构升级，无需人工执行 SQL：

1. **字段与索引自动补齐**：自动为表增加 `account.method`、`account_plugin.method`、`server.hostMode`、`server.clientHost`、`saveFlow*.accountId` 列，以及 `idx_saveFlow*_id_accountId_time` 与 `idx_command_time` 索引。SQLite 默认驱动已迁移至内置 N-API 预编译包的 `better-sqlite3@13`，直接复用原有 `.sqlite` 数据文件且无需构建阶段编译。
   > ⚠️ 若旧库 `saveFlow*` 表已有数百万行历史流量，首次建复合索引可能需要数十秒至数分钟，请等待日志完成启动，勿强杀进程。
2. **MySQL 8 兼容**：通过 `mysql2` 兼容 `caching_sha2_password` 与 `ONLY_FULL_GROUP_BY`（不再需要关闭系统级 SQL 严格模式）。
3. **用户密码无感升级**：原有 `MD5` 密码哈希保持可读，老用户首次登录时自动验证通过并在后台升级为加盐 `crypto.scrypt` 哈希。
4. **会话与反向代理**：WebGUI 首次启动会自动将随机密钥保存至 `~/.ssmgr/.session_secret`（或读取 `plugins.webgui.sessionSecret`），升级后已登录浏览器需重新登录一次。如部署在异机 Nginx/Caddy 反代后，请配置 `plugins.webgui.trustProxy` 以获取真实客户端 IP。
5. **Redis**：多 Worker 保留现有 Redis 配置；单进程部署可直接配置 `redis: false`。

### 五、新功能启用与用户平滑迁移到 AEAD-2022

1. **节点开启 AEAD-2022（单向升级）**：在 WebGUI 进入已运行 `ssmanager` 的节点编辑页，将加密方式升级为任意 AEAD-2022 算法（如 `2022-blake3-aes-256-gcm`），勾选 **立即同步所有端口** 并保存（**注意：节点一旦升入 AEAD-2022 即永久锁定，无法退回旧加密**）。旧短密码账号仍会自动在节点与订阅侧平滑回退为 `aes-256-gcm`，原有连接不断。
2. **新账号与新节点默认加密**：**所有新建服务器与新建账号仅允许 AEAD-2022**；进入 **设置 → 账号设置**，可将 **新账号默认加密方式** 在 3 种主流 AEAD-2022 算法中按需调整（默认 `2022-blake3-aes-256-gcm`）。
3. **引导老用户单向迁移**：老用户登录 WebGUI 后会看到升级弹窗，支持在 **3 种主流 AEAD-2022 算法中任选其一**并 **立即升级**（一键 CSPRNG 生成合规密钥或由原密码平滑派生），也可点击 **稍后提醒** / **暂不升级** 暂留原加密；一旦完成升级即**不可退回不安全旧加密**，后续可在 **修改密码 / 加密方式** 弹窗中于 3 种主流 AEAD-2022 算法间自由切换并刷新客户端订阅或重新扫码。历史库中遗留的 `chacha8`/`chacha12` 将自动无缝切换为 `2022-blake3-chacha20-poly1305`。
4. **单 IPv6 / 单域名节点**：
   * **单 IPv6**：`s.yml` 配置 `manager.address: '[你的IPv6]:6002'`，WebGUI 节点 **地址方式 (Type S)** 选择 `单 IPv6 节点`，**地址** 填裸 IPv6（如 `2001:db8::1`）。
   * **单域名 / CDN**：WebGUI 节点 **地址方式 (Type S)** 选择 `单域名节点`，需要分离管理地址与客户端连接域名时填写 **客户端连接地址覆盖 (可选)**（`clientHost`）。

### 六、升级后验收与回滚预案

* **验收检查**：确认节点端/控制端 `node -v` 满足要求（如 `v26.15.0`）；WebGUI 页面加载无 404（`plugins/webgui/libs/bundle.js` 已生成）；服务器列表心跳与版本探测正常且无 `Rejected legacy v1` / `authentication failed` 日志；分别验证旧短密码回退账号与 `2022-blake3-aes-256-gcm` 账号均可正常连接并统计流量。
* **紧急回滚**：停止 `ssmgr` → `git checkout master && npm install` → 使用迁移前备份的数据库文件（或 `.sql` 备份）及 `~/.ssmgr.bak.*` 恢复后重启。
