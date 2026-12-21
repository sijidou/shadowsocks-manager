[![NPM version][npm-image]][npm-url]
[![npm license][license-image]][download-url]

[npm-image]: https://img.shields.io/npm/v/shadowsocks-manager.svg?style=flat-square
[npm-url]: https://npmjs.org/package/shadowsocks-manager
[download-url]: https://npmjs.org/package/shadowsocks-manager
[license-image]: https://img.shields.io/npm/l/shadowsocks-manager.svg

# shadowsocks-manager

A shadowsocks manager tool for multi user and traffic control, modernized for **Node.js 26 Active LTS**, **AEAD-2022**, **IPv6 / Single-Domain nodes**, and **end-to-end encrypted (`SSM2`) control-plane communication**.

* AI Modernization Branch (`ai/modernize-aead2022-ssm2-security`): https://github.com/sijidou/shadowsocks-manager/tree/ai/modernize-aead2022-ssm2-security
* Legacy docs & v1 branch: [docs](https://shadowsocks.github.io/shadowsocks-manager/) / [version1](https://github.com/shadowsocks/shadowsocks-manager/tree/version1)

---

## 核心升级与特性（Modernization Highlights）

* **现代运行环境与强制 TLSv1.2+**：完整适配 **Node.js 26 Active LTS（已实测 `v26.15.0`，同时兼容 `^22.22.2` / `^24.15.0` LTS）**、**Express 5**、**Knex 3**（`better-sqlite3@13` 内置 N-API 预编译包免源码编译并直接兼容已有 `.sqlite` 库；`mysql2@3` 原生兼容 MySQL 8.0+ `caching_sha2_password` 与 `ONLY_FULL_GROUP_BY`）、**Gulp 5 + Webpack 5** 与 **ESLint 10**；全局强制 `tls.DEFAULT_MIN_VERSION = 'TLSv1.2'`，生产与全量依赖 `npm audit` 均为 0 漏洞。
* **`SSM2` 节点加密通讯协议（`type: s` <-> `type: m`）**：基于临时 **X25519 ECDH**（前向保密 PFS）+ **`crypto.scrypt`** 抗暴力破解密钥拉伸（`N=32768, r=8, p=1`）+ **`HKDF-SHA256`** + 双向 **`HMAC-SHA256`** 认证 + 全帧 **`AES-256-GCM`** 认证加密 + 256 位原子防重放 + 源 IP 认证失败自动封禁；默认禁用旧版 v1 明文降级，首启自动生成 `0600` 高熵密钥，WebGUI 与 CLI 内置随机强密钥生成及强度评估。
* **AEAD-2022（SIP022）加密、单向升级与零停服平滑迁移**：聚焦广泛支持的主流加密——`2022-blake3-aes-256-gcm`、`2022-blake3-aes-128-gcm` 与 `2022-blake3-chacha20-poly1305`（已剔除缺乏客户端普及度的 `chacha8`/`chacha12` 变体，存量记录自动平滑映射至 `chacha20`）。**所有新增服务器、新增账号及默认配置仅允许 AEAD-2022**；配合 `shadowsocks-rust` (`ssmanager`)，存量旧短密码账号继续通过按端口回退至 `aes-256-gcm` 保持可用，WebGUI 登录后弹窗及账号页支持老用户**单向**平滑升级为任意主流 AEAD-2022 算法，升级后可在 3 种 AEAD-2022 算法间自由切换且**不可降级退回**老旧不安全算法。
* **多客户端现代订阅与分流规则**：统一重构 **Shadowrocket**（节点订阅 + 独立 `.conf` 规则配置 + `REMARKS`/`STATUS` 元数据）、**Clash / Mihomo YAML**（Fake-IP + DoH DNS + Sniffer + 13 个策略组）、**`sing-box` 1.12+/1.14+ JSON**（`.srs` 二进制规则集、DoH 类型化 DNS、TUN/Mixed 入站与 WireGuard Endpoints）与 **`shadowsocks-android`（SIP008 JSON）**（标准 RFC 4122 UUID、`route` 分流枚举、`bytes_used`/`bytes_remaining` 与插件参数透传），支持标准 `Subscription-Userinfo` 响应头、`User-Agent` 自动识别与 URL-Safe Base64 SIP002 二维码。
* **单 IPv6 与单域名 `type: s` 节点支持**：支持 `hostMode`（`auto` / `ipv6` / `domain`）与 `clientHost` 客户端连接地址覆盖，彻底避免 IPv6 `:` 误切分，完整适配 `[ipv6]:port` SIP002 URL、订阅、二维码、MAC 终端与 Clash `ipv6: true`。
* **精简冗余插件**：已移除 `telegram`、`webgui_telegram`、`alipay` 与 `webgui_ref`（邀请码）插件及相关前后端功能（旧 YAML 配置文件若仍保留相关字段，启动时会自动告警并跳过）。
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
ssmanager -m aes-256-gcm -U -s :: --tcp-no-delay --tcp-fast-open --tcp-multipath -n 51200 --manager-address 127.0.0.1:6001
```

各启动参数说明如下（详见 [init/runShadowsocks.js](init/runShadowsocks.js)）：

| 参数 | 作用说明 |
| :--- | :--- |
| `-m aes-256-gcm` | **`ssmanager` 进程级必填兜底加密方式**（可在配置文件或 `-r` 中写成 `rust:<method>` 自定义默认值，详见下方说明） |
| `-U` | 同时开启 TCP 与 UDP 转发（Shadowsocks UDP Relay） |
| `-s ::` | 监听 IPv6 `::` 通配地址（在 `bindv6only=0` 的常见 Linux 上同时接收 IPv4-mapped 与 IPv6 客户端连接） |
| `--tcp-no-delay` | 禁用 Nagle 算法，降低交互式连接延迟 |
| `--tcp-fast-open` | 启用 TCP Fast Open（TFO） |
| `--tcp-multipath` | 启用 Multipath TCP（MPTCP）支持 |
| `-n 51200` | 将子进程最大打开文件描述符（`nofile`）上限设为 `51200` |
| `--manager-address 127.0.0.1:6001` | 仅绑定本地回环 UDP 控制端口，与 `s.yml` 的 `shadowsocks.address` 对接（切勿暴露到公网） |

> **为什么子进程命令中必须带有 `-m aes-256-gcm`？是否会影响用户使用 AEAD-2022？**
> 1. `shadowsocks-rust` 的 `ssmanager` CLI 语法强制要求启动时传入 `-m/--encrypt-method` 作为兜底默认值（不可省略；若在此处直接填写 `2022-blake3-*` 且未附带固定长度密钥环境可能校验不通过，也不利于老账号兼容）。
> 2. **不会限制 AEAD-2022**：`ssmgr` 在创建或同步每个用户端口时，都会通过本地 UDP Manager API 发送包含端口独立加密算法的 `add` 指令（见 [services/shadowsocks.js](services/shadowsocks.js)）：
>    `add: {"server_port": 端口, "password": "密钥", "method": "实际加密算法"}`
> 3. `ssmanager` 会以每个端口收到的 `method` 字段**实时覆盖**启动参数里的 `-m aes-256-gcm`。因此**同一 `ssmanager` 进程内可以同时运行 `2022-blake3-*` 端口与历史存量回退的 `aes-256-gcm` 端口**，`ps` 中显示 `-m aes-256-gcm` 是正常且期望的行为。

#### 方式 B：将 `ssmanager` 与 `ssmgr` 分离独立托管（适合 `systemd` 生产维护）

如果希望升级/重启 `ssmgr` 时不中断已连接的 Shadowsocks 代理隧道，可用 `systemd` 或 `supervisor` 单独运行 `ssmanager`：

```bash
ssmanager -m aes-256-gcm -U -s :: --tcp-no-delay --tcp-fast-open --tcp-multipath -n 51200 --manager-address 127.0.0.1:6001
```

再在去掉 `-r` 参数及 `runShadowsocks` 后启动 `ssmgr`：

```bash
node server.js -c /path/to/s.yml
```

> 如暂时使用 `shadowsocks-libev`（不支持 AEAD-2022），可使用 `-r libev` 或单独运行 `ss-manager -m aes-256-gcm -u --manager-address 127.0.0.1:6001`。请确保 `--manager-address` 始终绑定回环地址 `127.0.0.1:6001` 或 `[::1]:6001`。

### 2. 配置并启动 `type: m` 控制端（WebGUI）

创建 `m.yml`：

```yaml
type: m

plugins:
  flowSaver:
    use: true
  user:
    use: true
  account:
    use: true
  macAccount:
    use: true
  email:
    use: true
    type: 'smtp'
    host: 'smtp.your-email.com'
    port: 465
    username: 'username'
    password: 'password'
  webgui:
    use: true
    host: '127.0.0.1'
    port: 8080
    site: 'https://your-domain.example'
    # admin_username: 'admin@example.com'
    # admin_password: 'StrongAdminPassword!'
    # trustProxy: 'loopback, 10.0.0.0/8'   # 异机 Nginx/Caddy 反代时请配置可信代理
    # sessionSecret: '<固定长随机密钥>'      # 留空则在 ~/.ssmgr/.session_secret 自动生成

# SQLite 存储
db: '/root/.ssmgr/webgui.sqlite'

# 或使用 MySQL 5.7 / 8.0+ / MariaDB：
# db:
#   host: '127.0.0.1'
#   port: 3306
#   user: 'ssmgr'
#   password: 'your-db-password'
#   database: 'ssmgr'

redis: false   # 多进程/多实例部署请配置实际 Redis host/port/password/db
```

启动控制端：

```bash
node server.js -c /path/to/m.yml
```

```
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

## 加密方式决策机制、客户自助选择与单向安全升级策略（AEAD-2022 Policy）

### 1. 加密方式由谁决定？

* **实际连接加密方式完全由 `type: m` 控制端（WebGUI / 账号系统）决定并动态下发**，不由 `s.yml` 或 `-r rust` 默认的 `-m aes-256-gcm` 决定。
* 每个用户端口的有效加密算法按以下优先级解析（详见 [init/ciphers.js](init/ciphers.js) `resolveEffectiveMethod`）：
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
  * 管理员或注册/发卡/订单流程/免费试用插件创建新账号；
  * WebGUI 后台「设置 → 账号设置 → 新账号默认加密方式」。
* **存量兼容与单向锁定（不可逆）**：
  * 历史遗留的老加密账号或老节点允许保留**当前原旧算法**维持可用（或仅修改同算法密码），但**禁止横向切换**为其他不安全或弱加密算法（如禁止从 `aes-256-gcm` 切换为 `chacha20-ietf-poly1305` 或 `aes-256-cfb`）；
  * 账号或节点**一旦升级到任意 AEAD-2022 算法，即永久锁定至 AEAD-2022 范围**：后续可在 3 种主流 AEAD-2022 算法之间任意切换，但**无法再降级退回** `aes-256-gcm`、`chacha20-ietf-poly1305`、`aes-256-cfb` 或 `inherit`（WebGUI 下拉选项会自动屏蔽旧算法，后端 API 校验同样拒绝任何降级请求）。

---

## 多客户端订阅与分流规则（Shadowrocket / Clash / sing-box / shadowsocks-android）

订阅接口位于 `/api/user/account/subscribe/:token`（或 `/api/user/account/subscribe/:mac`），由 [plugins/webgui/server/subscribe.js](plugins/webgui/server/subscribe.js) 统一处理，并自动返回标准 HTTP 订阅头：`Subscription-Userinfo`（`upload=0; download=...; total=...; expire=...`）、`Profile-Update-Interval: 24`、`Profile-Title`（UTF-8 Base64）与 `Cache-Control: no-store`。

### 1. 支持的客户端格式与 `type` 参数

若未传 `type` 参数，服务端会根据请求头 `User-Agent` 自动识别客户端（`sing-box`/`SFA`/`SFI`/`SFM`/`SFT` → `sing-box`；`Clash`/`Mihomo`/`Stash`/`FlClash`/`Verge` → `clash`；`shadowsocks-android` → `android`；其余默认返回 `shadowrocket`）：

| 客户端 | 查询参数 `type`（别名） | 输出格式与核心特性 |
| :--- | :--- | :--- |
| **Shadowrocket（节点列表）** | `shadowrocket`（`sr`） | Base64 编码节点列表：顶部携带 `REMARKS=` 与 `STATUS=`（开启 `flow=1` 时显示真实已用/总流量与到期时间，不再插入伪造 `localhost` 假节点）；支持 URL-Safe Base64 SIP002 `ss://`（含 SIP003 插件与 `[ipv6]:port`）、`trojan://` 与 `wg://` |
| **Shadowrocket（独立 `.conf` 规则）** | `shadowrocket-conf`（`srconf`、`conf`） | 输出标准 Shadowrocket `.conf` 配置文件（`[General]`、`[Rule]`、`[Host]`、`[URL Rewrite]`），包含 DoH DNS 覆写、IPv6 支持与完整智能分流策略 |
| **Clash / Mihomo** | `clash`（`mihomo`、`stash`） | 生成完整 YAML 配置（见 [plugins/webgui/server/clash.js](plugins/webgui/server/clash.js)）：`mixed-port: 7890`、Sniffer、`Fake-IP` + DoH DNS（含国内域名直连策略）、13 个策略组（`🔰 节点选择`、`⚡ 自动选优`、`🔄 故障转移`、`🤖 AI 服务`、`📲 Telegram`、`🎬 流媒体`、`📹 YouTube`、`🎥 Netflix`、`🍎 苹果服务`、`Ⓜ️ 微软服务`、`🛑 广告拦截`、`🐟 漏网之鱼`、`🎯 全球直连`），支持 SS（含 `udp: true`、插件与 `ipv6`）、Trojan 与 WireGuard |
| **`sing-box`（1.12+ / 1.14+）** | `sing-box`（`singbox`、`sb`） | 生成现代 `sing-box` JSON（见 [plugins/webgui/server/singbox.js](plugins/webgui/server/singbox.js)）：完全移除已废弃的 `geosite:`/`geoip:`/`block`/`dns` 出站，改用类型化 DoH DNS（`type: "https"`）、远程二进制 `.srs` 规则集、`route.default_domain_resolver`、`route.rules` 动作（`sniff`/`hijack-dns`/`reject`）与 WireGuard `endpoints`；默认使用 `download_detour`（1.12/1.13 兼容），当传入 `sbver=1.14` 或 `User-Agent` 为 `sing-box/1.14+` 时自动切换为 `http_clients` + `default_http_client` |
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

### 插件文档

* [freeAccount](plugins/freeAccount/README.md)
* [webgui](plugins/webgui/README.md)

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
npm test                 # 运行全部 14 个单元与端到端安全测试套件（共 37 个测试用例）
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
     * **一体化拉起**：直接在启动 `type: s` 时传入 `-r rust`（或在 `s.yml` 配置 `runShadowsocks: 'rust'`），例如 `/path/to/bin/ssmgr -c /path/to/s.yml -r rust`，程序会自动拉起 `ssmanager -m aes-256-gcm -U -s :: --tcp-no-delay --tcp-fast-open --tcp-multipath -n 51200 --manager-address 127.0.0.1:6001`；
     * **独立托管**：使用 `systemd` 单独运行上述 `ssmanager` 命令，再不带 `-r` 启动 `ssmgr -c /path/to/s.yml`。
   * 同一 `ssmanager` 实例虽以 `-m aes-256-gcm` 作为兜底启动参数，但会按 `ssmgr` 下发的端口级 `method` 同时运行 `aes-256-gcm`（老账号回退）与 `2022-blake3-*`（新/已升级账号）端口。若个别节点暂留 `shadowsocks-libev`，请将 WebGUI 中该节点加密保持为其原有算法（勿升至 AEAD-2022）。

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
