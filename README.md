# hydro-data-log

HydroOJ站点访问 / 登录审计日志插件。访问 **`/data`** 查看列表，**仅超级管理员可见**。

![记录内容](https://img.shields.io/badge/记录-uid%20%7C%20IP%20%7C%20登录%2F登出%20%7C%20页面-informational)

## 访问方式

**直接用 URL 打开 `https://oj.xzy404.top/data`。** 顶栏**不显示**该入口（按站点要求），
只有超级管理员访问才不会被拒绝。

> 早期版本往顶栏注入过「访问日志」导航项，现已移除。

## 记录什么

| 字段 | 说明 |
| --- | --- |
| 时间 | BSON `Date`，因此 Mongo 的 TTL 索引能正常清理 |
| 类型 | `访问` / `登录` / `登出` |
| 用户 | uid + 用户名（用户被删除后回退到日志里的历史快照） |
| IP | **真实 IP**，取法与全站一致（见下） |
| 路径 | 只显示站内路径：`/data`、`/p/1000`，不带域名前缀 |

不记录：静态资源（`/static/`、`/resource/`、主题 CSS、favicon 等）、接口POST 调用、WebSocket。

## 关于「真实 IP」

插件直接使用 Hydro 框架已经解析好的 `request.ip`。`@hydrooj/framework/base.ts` 里是这么算的：

```ts
ip: (ctx.request.headers[xff] || ctx.request.ip).split(',')[0].trim()
```

`xff` 来自系统设置 `server.xff`。这与官方 GeoIP 插件的取 IP 方式相同（它也只用 `h.request.ip`），
所以**日志里的 IP 和站点其他地方显示的 IP 一定是一致的**，不会出现两边不一样的情况。

> ✅ **本机已配置好**：`server.xff = x-forwarded-for`。
> 实测已能拿到真实用户 IP（如 `104.22.49.62`），而不是代理的 `127.0.0.1`。
>
> 如果你以后换了反代（换掉 Caddy / Cloudflare），请重新确认这一项：
> 随便访问一个页面，看 `/data` 里的 IP 是不是自己的公网 IP；
> 若显示 `127.0.0.1`，就是这一项丢了。

## 安装

把插件放到服务器上（推荐 `/home/ubuntu/hydro-addons/hydro-data-log`，该目录属主是 ubuntu），
然后运行：

```bash
bash deploy/deploy.sh
```

脚本会：复制文件 → 去重注册到 `addon.json` → 重启 HydroOJ → 验证 `/data` 是否已生效。
需要 sudo 密码时，脚本会提示输入。

也可以手动注册：

```bash
# 把插件绝对路径追加进 addon.json
echo '["/home/ubuntu/hydro-addons/data"]' >> /root/.hydro/addon.json
sudo bash -lc 'pm2 restart hydrooj'
```

> **插件目录名是 `data/`，但注册名是 `hydro-data-log`**（取自 `package.json`的 `name`）。
> 设置项、事件名都用注册名，与目录名无关。`addon.json` 里必须写**绝对路径**。

### 开发者工具（需要 ssh2）

```bash
export HG_SSH_PASS='<服务器密码>'
WS=<node工作区>/node_modules

node tools/deploy.js# 上传 → 注册 addon.json → 重启 → 验证
node tools/check-live.js         # 确认插件已加载、/data 是否生效
node tools/check-db.js           # 直接查真实库里的data_log 内容
```

密码只从环境变量读，不写进代码库；远端脚本通过 `bash -s` 的 stdin 送过去，密码不进远端 `argv`。

> **重启命令只有这一种写法正确**：`sudo bash -lc 'pm2 restart hydrooj'`
>
> `sudo pm2 restart hydrooj` 和 `su - ubuntu -c 'pm2 restart hydrooj'` 都是错的。
> pm2 由 root 以 nix方式安装，`/root/.nix-profile/bin` 只在 root 的 login shell 里。
> 必须是 **sudo + login shell 同时满足**。

> 这台机器上**不要用 `hydrooj addon add <dir>`**：hydrooj CLI 跑在 Node 18 上，
> 它依赖的 `cac` 用了 Node 19+ 才有的 `CustomEvent`，任何子命令都会在解析参数时崩。
> 该命令的作用只是往 `addon.json` 追加路径，手改文件即可。

## 配置

「控制面板 → 系统设置 → 访问日志」：

| 配置 | 默认 | 说明 |
| --- | --- | --- |
| 是否记录访问日志 | 开 | 总开关 |
| 忽略路径 | `/static/,/resource/,/favicon,/theme-,/hydro-,/apple-touch-icon` | 英文逗号分隔，**带不带结尾斜杠都行** |
| 只记录页面访问 | 开 | 关掉则连接口 POST 一起记录 |
| 日志保留天数 | 30 | 0 表示永不自动清理 |
| 每页显示条数 | 50 | 10～200 |

> 设置项一旦保存过就会覆盖代码默认值。如果改了 `index.ts` 里的默认值但站点没变化，
> 到设置页按「恢复默认」。

## 离线测试

```bash
# 逻辑测试（路径规范化、真实 IP、权限、登录登出、静态资源过滤）
NODE_PATH=<node工作区>/node_modules node tests/run.js

# 模板渲染测试（真实 nunjucks + 官方 ui-default 模板环境）
NODE_PATH=<node工作区>/node_modules node tests/render.js

# 变异测试：注入 6 个真实缺陷，确认每条断言都有牙齿
NODE_PATH=<node工作区>/node_modules node tests/mutate.js
```

`tests/render.js` 依赖 `@hydrooj/ui-default@4.58.4` 的模板与语言包（**官方 locales 是必需的**，
用来验证语言包是「合并」而不是「替换」官方词典）。缺失时会打印一条可执行的修复命令并以非零码退出。

## 实现要点

- **挂在哪**：页面访问用 `server.addServerLayer`，它在 `user` 层之后执行，所以能拿到已认证用户。
- **登录**：框架在 `successfulAuth` 里串行触发 `auth/login`，直接监听即可（覆盖密码登录与 OAuth）。
- **登出**：`UserLogoutHandler` 走的是 `successfulAuth(uid=0)`，**不会**触发 `auth/login`，
  所以另外监听 `handler/after/UserLogout#post`。
- **SU 判定**：`PRIV.PRIV_EDIT_SYSTEM`（`PRIV` 里没有 `PRIV_SUPERUSER` 这个常量）。
- **配置读取**：用 `this.ctx.setting.get('hydro-data-log')`，**不是** `this.setting`——
  `Handler` 上没有 `setting` 字段，写了会在页面上抛
  `Cannot read properties of undefined (reading 'hydro-data-log')`。
  另外插件配置被 scope 包了一层，返回值是 `{ 'hydro-data-log': {...} }`，要再取一层。
  代码里统一走 `readConfig(ctx)`，它同时兼容嵌套与扁平两种形态。
- **⚠️ 绝不要把 `apply(ctx, config)` 收到的 `config` 挂到 `ctx` 上**（如 `ctx.__x = config`）。
  它是 `SettingService` 的 **Proxy**，挂上去后整个 ctx 会在模板渲染时被走到，
  抛 `Cannot mix BigInt and other types` —— 表现为**全站页面 500**（首页、题目页全挂），
  而报错位置在官方 `partials/nav.html` 里，完全看不出是这个插件干的。
  配置要摊平成普通对象（`plainConfig()`，bigint 转 number、丢弃函数）后存在模块级变量里。
- **不写 `public/`**：本插件不需要前端脚本，也就不受「静态资源 24h缓存 + 重启才生效」的影响。
