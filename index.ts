/*
 * hydro-data-log — 站点访问 / 登录审计日志
 *
 * 页面：/data （仅超级管理员 PRIV_EDIT_SYSTEM 可访问）
 *
 * 记录内容：uid、真实 IP、访问路径、登录时间、登出时间。
 *
 * 关于「真实 IP」：
 * Hydro 自身的 @hydrooj/framework/base.ts 已经按系统设置 `server.xff` 解析过 IP：
 *     ip: (headers[xff] || ctx.request.ip).split(',')[0].trim()
 * 所以这里直接用 `h.request.ip` 即可拿到与 Hydro 全站一致的「真实 IP」，
 * 与 @hydrooj/geoip 插件的取IP 方式相同（它同样只用 `h.request.ip`）。
 * 站点位于反向代理之后时，需要在「系统设置 → 服务器」里把 `server.xff`
 * 配成 X-Forwarded-For（或实际使用的头），否则拿到的会是代理的地址。
 */
import {
    Context, Handler, PRIV, Schema, UserModel,
} from 'hydrooj';

export const Config = Schema.object({
    enabled: Schema.boolean().default(true).description('是否记录访问日志'),
    // 需要完全忽略的路径前缀（静态资源、健康检查等）
    ignorePaths: Schema.string().default('/static/,/resource/,/favicon,/theme-,/hydro-,/apple-touch-icon')
        .description('这些路径前缀的请求不记录，用英文逗号分隔'),
    // 只记录页面访问，不记录 POST 等接口调用
    onlyPageView: Schema.boolean().default(true).description('只记录页面访问（GET），忽略接口调用'),
    // 保留天数，0 表示永久保留
    retainDays: Schema.number().default(30).description('日志保留天数，0 表示不自动清理'),
    pageSize: Schema.number().default(50).description('每页显示条数'),
}).extra('family', 'setting_data_log');

const COLLECTION = 'data_log';

export interface LogDoc {
    _id: any;
    uid: number;
    uname: string;
    ip: string;
    path: string;
    method: string;
    domainId: string;
    ua: string;
    /** 'view' 页面访问 | 'login' 登录 | 'logout' 登出 */
    type: 'view' | 'login' | 'logout';
    /** 会话 id，用于把同一个会话的访问串起来 */
    sid?: string;
    time: Date;
}

/**
 * 把请求路径规整成「站内路径」。
 *
 * 需求：访问 https://oj.xzy404.top/data 要显示成 /data，即
 *  - 去掉 scheme + host 前缀
 *  - 去掉域名前缀 /d/<domainId>（Hydro 用它区分域名，见 service/layers/domain.ts）
 *  - 去掉查询串（?page=2 之类），只保留路径
 */
export function normalizePath(rawPath: string, _domainId?: string): string {
    if (!rawPath) return '/';
    // 已经是纯路径时直接处理；防止被传入完整 URL
    let p = String(rawPath);
    const schemeIdx = p.indexOf('://');
    if (schemeIdx >= 0) {
        const afterScheme = p.slice(schemeIdx + 3);
        const slash = afterScheme.indexOf('/');
        p = slash >= 0 ? afterScheme.slice(slash) : '/';
    }
    // 去掉查询串与 hash
    p = p.split('#')[0].split('?')[0];
    if (!p.startsWith('/')) p = `/${p}`;
    // 去掉域名路由前缀 /d/<domainId>
    p = p.replace(/^\/d\/[^/]+(?=\/|$)/, '');
    if (!p) p = '/';
    // 归一化重复斜杠，去掉结尾斜杠（根路径除外）
    p = p.replace(/\/{2,}/g, '/');
    if (p.length > 1) p = p.replace(/\/+$/, '');
    return p || '/';
}

/**
 * 判断该请求是否应当被忽略（静态资源等）。
 *
 * 前缀同时兼容带斜杠和不带斜杠两种写法：配置 `/static` 与 `/static/`
 * 都能匹配到 /static/x.js—— 否则管理员少写一个斜杠就会静默漏记。
 */
export function shouldIgnore(path: string, ignorePaths: string[]): boolean {
    for (const prefix of ignorePaths) {
        if (!prefix) continue;
        if (path === prefix || path.startsWith(prefix)) return true;
        if (!prefix.endsWith('/') && path.startsWith(`${prefix}/`)) return true;
    }
    return false;
}

/** 把配置里的逗号分隔字符串解析成前缀数组。 */
export function parseIgnorePaths(raw: string): string[] {
    return String(raw || '')
        .split(',')
        .map((i) => i.trim())
        .filter((i) => i && i.startsWith('/'));
}

/**
 * 取得真实 IP。
 *
 * 与 Hydro 全站保持一致：优先用框架已解析好的 request.ip
 * （framework/base.ts 会按 server.xff 取 XFF 的第一段）。
 * 兜底时才自己解析 X-Forwarded-For，避免被伪造的多段头部带偏。
 */
export function resolveIp(request: any): string {
    const direct = request?.ip;
    if (direct) return String(direct).trim();
    const headers = request?.headers || {};
    const xff = headers['x-forwarded-for'];
    if (xff) return String(xff).split(',')[0].trim();
    return '';
}

/**
 * 插件配置的默认值。
 *
 * 放在模块级而不是 apply() 的局部变量里：handler 与中间件都要读它，
 * 而它们不在 apply() 的作用域内。
 *
 * 必须是**摊平后的普通对象**：loader 传来的 config 是 SettingService 的 Proxy，
 * 既不能直接挂在 ctx 上（见 readConfig 注释第 3 点），也不适合当长期持有的默认值。
 */
let defaults: any = {};

/**
 * 把 SettingService 的 Proxy / bigint 摊平成普通对象。
 * `Object.create(null)` 避免原型链上的 getter 被意外触发。
 */
function plainConfig(value: any): any {
    const out: any = {};
    if (!value || typeof value !== 'object') return out;
    for (const key of Object.keys(value)) {
        let v;
        try { v = value[key]; } catch (e) { continue; }
        if (typeof v === 'bigint') out[key] = Number(v);
        else if (typeof v === 'function') continue;
        else out[key] = v;
    }
    return out;
}

/**
 * 读取本插件的配置。
 *
 * 三个容易踩的点：
 *  1. `Handler` 上**没有** `this.setting`，只有 `this.ctx.setting`（见 service/setting.ts）。
 *     写 `this.setting[...]` 会在页面上抛
 *     `Cannot read properties of undefined (reading 'hydro-data-log')`。
 *  2. 插件配置被 scope 包了一层：loader.ts 的 buildSchema 会把 schema 变成
 *     `Schema.object({ [scope]: schema })`，所以 `ctx.setting.get('hydro-data-log')`
 *     返回的是 `{ 'hydro-data-log': {...} }`，要再取一层才是字段本身。
 *     而 `apply(ctx, config)` 收到的 config 已经是解包后的（loader 里取了 res[configScope]）。
 *  3. **绝不能把 loader 给的 config 挂到 ctx 上**（如 `ctx.__foo = config`）：
 *     它是 SettingService 的 Proxy，往 ctx 上挂会让整个ctx 被序列化时一并走到，
 *     触发 `Cannot mix BigInt and other types` —— 表现为**全站页面 500**
 *     （连 nav.html 里的 ctx.setting.get 都受影响），而不只是本插件的页面。
 *     报错位置在官方模板里，看起来完全不像这里的问题。
 */
export function readConfig(ctx: any): any {
    const scope = 'hydro-data-log';
    try {
        const got = ctx.setting.get(scope);
        return { ...plainConfig(got?.[scope] ?? got), ...defaults };
    } catch (e) {
        return { ...defaults };
    }
}

function unameOf(user: any): string {
    if (!user) return '';
    if (user._id === 0) return '(未登录)';
    return user.uname || `uid ${user._id}`;
}

class DataLogHandler extends Handler {
    async prepare() {
        this.checkPriv(PRIV.PRIV_EDIT_SYSTEM);
    }

    async get({ type, uid, ip, page = 1 }) {
        const cfg = readConfig(this.ctx);
        const limit = Math.min(Math.max(Number(cfg.pageSize) || 50, 10), 200);
        const pageNo = Math.max(Number(page) || 1, 1);

        const query: any = {};
        if (type === 'login' || type === 'logout') query.type = type;
        if (uid) query.uid = Number(uid);
        if (ip) query.ip = { $regex: String(ip).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') };

        const coll = (this.ctx as any).db.collection(COLLECTION);
        const [docs, count] = await Promise.all([
            coll.find(query).sort({ time: -1 }).skip((pageNo - 1) * limit).limit(limit).toArray(),
            coll.countDocuments(query),
        ]);

        // 把涉及的 uid 一次性取回，避免页面上出现「未知用户」
        const uids = [...new Set(docs.map((d) => d.uid).filter((i) => i && i !== 0))];
        const udict = uids.length ? await UserModel.getList('system', uids) : {};

        this.response.body = {
            logs: docs.map((d) => ({ ...d, uname: udict[d.uid]?.uname || d.uname || `uid ${d.uid}` })),
            page: pageNo,
            numPages: Math.max(Math.ceil(count / limit), 1),
            count,
            filters: { type: type || '', uid: uid || '', ip: ip || '' },
            // 供模板判断能否显示分页
            hasPrev: pageNo > 1,
            hasNext: pageNo * limit < count,
        };
        this.response.template = 'data.html';
    }
}

export function apply(ctx: Context, config: typeof Config) {
    // 摊平成普通对象存到模块级，供 handler / 中间件使用
    defaults = plainConfig(config);
    const coll = (ctx as any).db.collection(COLLECTION);

    ctx.inject(['server'], ({ server }) => {
        server.addServerLayer('data_log', async (c, next) => {
            await next();
            const cfgNow: any = readConfig(ctx);
            if (cfgNow.enabled === false) return;
            const request = (c as any).HydroContext?.request;
            if (!request || request.websocket) return;
            const path = normalizePath(request.path);
            if (shouldIgnore(path, parseIgnorePaths(cfgNow.ignorePaths))) return;
            const method = String(request.method || 'get').toLowerCase();
            if (cfgNow.onlyPageView && method !== 'get') return;

            const hydroCtx = (c as any).HydroContext || {};
            const user = hydroCtx.user;
            await coll.insertOne({
                uid: user?._id ?? 0,
                uname: unameOf(user),
                ip: resolveIp(request),
                path,
                method,
                domainId: hydroCtx.domain?._id || hydroCtx.args?.domainId || 'system',
                ua: String(request.headers?.['user-agent'] || '').slice(0, 512),
                type: 'view',
                sid: (c as any).session?._id ? String((c as any).session._id) : undefined,
                time: new Date(),
            } as any).catch(() => {});
        });

        // 登录：框架在 successfulAuth 里串行触发 auth/login（handler/user.ts）
        server.ctx.on('auth/login', async (h: any, udoc: any) => {
            if (udoc?._id === 0) return; // 登出也走 successfulAuth，但不发这个事件
            await coll.insertOne({
                uid: udoc._id,
                uname: udoc.uname,
                ip: resolveIp(h?.request),
                path: normalizePath(h?.request?.path),
                method: String(h?.request?.method || 'post').toLowerCase(),
                domainId: h?.args?.domainId || 'system',
                ua: String(h?.request?.headers?.['user-agent'] || '').slice(0, 512),
                type: 'login',
                sid: h?.session?._id ? String(h.session._id) : undefined,
                time: new Date(),
            } as any).catch(() => {});
        });
    });

    // 登出：UserLogoutHandler 的 post 里不会触发 auth/login，需要单独挂 after 钩子。
    // handler 名由类名去掉 Handler 后缀推导（见 framework/server.ts 的 name 计算）。
    ctx.on('handler/after/UserLogout#post', async (h: any) => {
        const cfgNow: any = readConfig(ctx);
        if (cfgNow.enabled === false) return;
        // 登出后 session.uid 已被置为 0，这里从被踢下线的会话里取原 uid
        const uid = Number(h?.session?.uid ?? 0);
        const uname = typeof h?.session?.uname === 'string' ? h.session.uname : '';
        await coll.insertOne({
            uid,
            uname: uid ? (uname || `uid ${uid}`) : '(未登录)',
            ip: resolveIp(h?.request),
            path: normalizePath(h?.request?.path),
            method: 'post',
            domainId: h?.args?.domainId || 'system',
            ua: String(h?.request?.headers?.['user-agent'] || '').slice(0, 512),
            type: 'logout',
            sid: h?.session?._id ? String(h.session._id) : undefined,
            time: new Date(),
        } as any).catch(() => {});
    });

    ctx.Route('data', '/data', DataLogHandler);

    // 按站点要求：不往顶栏注入入口，只用 /data 直接访问。

    ctx.inject(['db'], (c) => {
        c.db.ensureIndexes(coll as any,
            { name: 'time', key: { time: -1 } },
            { name: 'uid_time', key: { uid: 1, time: -1 } },
            { name: 'type_time', key: { type: 1, time: -1 } },
        );
    });

    // 定期清理过期日志
    ctx.on('app/started', () => {
        const days = Number(readConfig(ctx).retainDays);
        if (!days || days <= 0) return;
        const timer = setInterval(async () => {
            const before = new Date(Date.now() - days * 24 * 3600 * 1000);
            await coll.deleteMany({ time: { $lt: before } } as any).catch(() => {});
        }, 3600 * 1000);
        timer.unref?.();
    });
}

export { DataLogHandler };