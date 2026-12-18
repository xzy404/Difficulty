/**
 * hydro-plugin-rgb-difficulty
 * ---------------------------------------------------------------------------
 * 让 Hydro 的「题目难度」按 RGB 三维显示与编辑：
 *   R(Red)   思维   1~F
 *   G(Green) 算法   1~F
 *   B(Blue)  代码   1~F
 * 三个通道各占一位十六进制（1-9 / A-F），整体颜色 = #RGB。
 *
 * 覆盖范围：
 *   1. 题目列表  /p                 —— 顶栏「难度」→「思维 | 算法 | 代码」，每行显示 x | x | x
 *   2. 题目详情  /p/:pid            —— 标题下方的难度 tag 显示 x | x | x
 *   3. 题目编辑  /p/:pid/edit       —— 难度输入框 → 思维 / 算法 / 代码 三个输入框
 *
 * 实现方式：
 *   - 数据存放在题目文档的附加字段 rgbDifficulty: [r, g, b] 上，
 *     不动 Hydro 自带的 difficulty 字段（它被后端限制为 1~10，无法直接存 #RGB）。
 *   - 后端提供两个接口：
 *       GET  /rgb-difficulty/map   批量 / 单个读取（按 docId 或 pid）
 *       POST /rgb-difficulty/set   保存（需要该题目的编辑权限）
 *   - 通过 addServerLayer 往所有 HTML 页面 </body> 前注入一段脚本 + public/rgb-difficulty.js，
 *     全部界面改动都在前端完成，因此不覆盖任何 Hydro 模板，升级 Hydro 时不会失效。
 */

import {
    Context, DocumentModel, Handler, PERM, PRIV, ProblemModel, ProblemNotFoundError, Schema, ValidationError,
} from 'hydrooj';
import { safeJson } from '../Shared/safe-json';

/** 附加在题目文档上的字段名（数组 [r, g, b]，取值 0~15） */
const RGB_FIELD = 'rgbDifficulty';
/** public/ 下的前端脚本，会被 Hydro 以 /rgb-difficulty.js 提供 */
const ASSET_PATH = '/rgb-difficulty.js';
/** 改了 public/rgb-difficulty.js 之后请把这个数字 +1，用来刷新浏览器缓存（对应 <script src="...?v=N">） */
const ASSET_VERSION = '4';
/** 单次批量查询最多接受多少个 docId */
const MAX_IDS = 500;

export const name = 'rgb-difficulty';

export const Config = Schema.object({
    enabled: Schema.boolean().default(true).description('Enable RGB difficulty'),
    pipeColor: Schema.string().default('#000').description('Color of the "Total" column in the table header'),
    contrastShadow: Schema.boolean().default(false).description('Add a white outline for dark colors (better on dark themes)'),
    keepLabelOnDetail: Schema.boolean().default(true).description('Keep the "Difficulty:" prefix on the problem detail page'),
    labels: Schema.array(Schema.string()).default(['思维', '算法', '代码']).description('Display names of the three channels'),
    unsetMode: Schema.union(['placeholder', 'keep']).default('placeholder').description('Display mode for problems without RGB difficulty'),
});

interface RgbConfig {
    enabled: boolean;
    pipeColor: string;
    contrastShadow: boolean;
    keepLabelOnDetail: boolean;
    labels: string[];
    unsetMode: 'placeholder' | 'keep';
}

const DEFAULT_CONFIG: RgbConfig = {
    enabled: true,
    pipeColor: '#000',
    contrastShadow: false,
    keepLabelOnDetail: true,
    labels: ['思维', '算法', '代码'],
    unsetMode: 'placeholder',
};

let config: RgbConfig = { ...DEFAULT_CONFIG };
let logger: any = console;

/* ------------------------------------------------------------------ utils */

function toStr(value: unknown): string {
    if (value === undefined || value === null) return '';
    return `${value}`.trim();
}

/** 只接受能拼进 URL 的域名 id，避免拼出奇怪的东西 */
function normalizeDomainId(raw: unknown): string | null {
    const v = toStr(raw);
    return /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : null;
}

/** 读取数据库里存的 [r, g, b]，非法值视为「未设置」 */
function parseStoredRgb(value: unknown): number[] | null {
    if (!Array.isArray(value) || value.length < 3) return null;
    const out: number[] = [];
    for (let i = 0; i < 3; i += 1) {
        const n = Math.trunc(Number(value[i]));
        if (!Number.isFinite(n) || n < 0 || n > 15) return null;
        out.push(n);
    }
    return out;
}

/** 解析一个通道：空 → null（清除），非法 → 抛错 */
function parseChannel(value: unknown, field: string): number | null {
    const raw = toStr(value);
    if (!raw) return null;
    if (!/^[0-9a-fA-F]$/.test(raw)) throw new ValidationError(field);
    const n = Number.parseInt(raw, 16);
    if (n < 1 || n > 15) throw new ValidationError(field, '1-9 / A-F');
    return n;
}

/** 题目编辑权限：自己的题需要 PERM_EDIT_PROBLEM_SELF，否则需要 PERM_EDIT_PROBLEM */
function assertCanEditProblem(handler: Handler, pdoc: any) {
    if (!handler.user.own(pdoc, PERM.PERM_EDIT_PROBLEM_SELF)) handler.checkPerm(PERM.PERM_EDIT_PROBLEM);
}

/* --------------------------------------------------------------- handlers */

/** GET /rgb-difficulty/map?domainId=system&ids=1,2,3  或  ...&pid=C1000 */
class RgbMapHandler extends Handler {
    noCheckPermView = true;

    async get() {
        const domainId = normalizeDomainId(this.args.domainId) || this.domain?._id || 'system';
        const idsRaw = toStr(this.args.ids);
        const pidRaw = toStr(this.args.pid);
        const data: Record<string, number[]> = {};
        try {
            if (idsRaw) {
                const ids = Array.from(new Set(
                    idsRaw.split(',')
                        .map((i) => Number.parseInt(i.trim(), 10))
                        .filter((i) => Number.isSafeInteger(i) && i > 0),
                )).slice(0, MAX_IDS);
                if (ids.length) {
                    const pdocs = await DocumentModel.getMulti(
                        domainId,
                        DocumentModel.TYPE_PROBLEM,
                        { docId: { $in: ids } } as any,
                        ['docId', RGB_FIELD] as any,
                    ).toArray();
                    for (const pdoc of pdocs) {
                        const rgb = parseStoredRgb((pdoc as any)[RGB_FIELD]);
                        if (rgb) data[`${pdoc.docId}`] = rgb;
                    }
                }
            } else if (pidRaw) {
                const pdoc = await ProblemModel.get(domainId, pidRaw, ['docId', RGB_FIELD] as any);
                const rgb = pdoc ? parseStoredRgb((pdoc as any)[RGB_FIELD]) : null;
                if (rgb) data[pidRaw] = rgb;
            }
        } catch (e: any) {
            logger.warn('query failed (%s): %s', domainId, e?.message || e);
        }
        this.response.body = { data };
    }
}

/** POST /rgb-difficulty/set   body: domainId, id(=pid 或 docId), r, g, b */
class RgbSetHandler extends Handler {
    noCheckPermView = true;

    async post() {
        this.checkPriv(PRIV.PRIV_USER_PROFILE);
        const domainId = normalizeDomainId(this.args.domainId) || this.domain?._id || 'system';
        const id = toStr(this.args.id) || toStr(this.args.pid);
        if (!id) throw new ValidationError('id');

        const pdoc = await ProblemModel.get(domainId, id, ['docId', 'pid', 'owner', 'maintainer'] as any);
        if (!pdoc) throw new ProblemNotFoundError(domainId, id);
        assertCanEditProblem(this, pdoc);

        const r = parseChannel(this.args.r, 'r');
        const g = parseChannel(this.args.g, 'g');
        const b = parseChannel(this.args.b, 'b');
        const filled = [r, g, b].filter((i) => i !== null).length;
        if (filled !== 0 && filled !== 3) throw new ValidationError('rgb', '3 channels');

        if (filled === 0) {
            await DocumentModel.set(domainId, DocumentModel.TYPE_PROBLEM, pdoc.docId, null, { [RGB_FIELD]: '' } as any);
        } else {
            await DocumentModel.set(
                domainId, DocumentModel.TYPE_PROBLEM, pdoc.docId, { [RGB_FIELD]: [r, g, b] } as any,
            );
        }
        this.response.body = { ok: true, docId: pdoc.docId, rgb: filled === 0 ? null : [r, g, b] };
    }
}

/* ------------------------------------------------------------ injection */

/** 列表页：抓出所有 tr[data-pid] 的数字 docId */
function extractListDocIds(html: string): number[] {
    const out: number[] = [];
    const re = /data-pid="(\d+)"/g;
    let m: RegExpExecArray | null = re.exec(html);
    while (m) {
        const n = Number(m[1]);
        if (Number.isSafeInteger(n) && n > 0 && out.indexOf(n) < 0) out.push(n);
        m = re.exec(html);
    }
    return out;
}

/** 详情页：优先取 UiContextNew 里的 problemNumId，退而求其次取 canonical 链接里的 pid */
function extractDetailTarget(html: string): { key: string; docId?: number; pid?: string } | null {
    const numId = /problemNumId\D{0,4}(\d+)/.exec(html);
    if (numId) return { key: numId[1], docId: Number(numId[1]) };
    const canon = /rel="canonical" href="[^"]*\/p\/([^"/?#]+)/.exec(html);
    if (canon) {
        const pid = decodeURIComponent(canon[1]);
        return { key: pid, pid };
    }
    return null;
}

/**
 * 首屏数据直接渲染进 HTML：这样页面不用再请求 /rgb-difficulty/map。
 * ids 表示「这些题的答案已经在 data 里了（不在 data 里 = 未设置）」，
 * pjax 换页后新出现的题目才会回落到接口查询。
 */
async function buildEmbedPayload(html: string, domainId: string) {
    const isList = html.includes('data-page="problem_main"');
    const isDetail = html.includes('data-page="problem_detail"');
    if (!isList && !isDetail) return null;

    const data: Record<string, number[]> = {};
    const ids: string[] = [];

    if (isList) {
        const docIds = extractListDocIds(html).slice(0, MAX_IDS);
        if (!docIds.length) return null;
        for (const docId of docIds) ids.push(`${docId}`);
        const pdocs = await DocumentModel.getMulti(
            domainId, DocumentModel.TYPE_PROBLEM, { docId: { $in: docIds } } as any, ['docId', RGB_FIELD] as any,
        ).toArray();
        for (const pdoc of pdocs) {
            const rgb = parseStoredRgb((pdoc as any)[RGB_FIELD]);
            if (rgb) data[`${pdoc.docId}`] = rgb;
        }
        return { data, ids };
    }

    const target = extractDetailTarget(html);
    if (!target) return null;
    const pdoc = await ProblemModel.get(
        domainId, target.docId ?? target.pid, ['docId', 'pid', RGB_FIELD] as any,
    );
    const rgb = pdoc ? parseStoredRgb((pdoc as any)[RGB_FIELD]) : null;
    // 前端可能按 docId 也可能按 pid 查，两种 key 都塞进去
    const keys = Array.from(new Set([target.key, `${pdoc?.docId ?? ''}`, pdoc?.pid || ''].filter((i) => i)));
    for (const key of keys) {
        ids.push(key);
        if (rgb) data[key] = rgb;
    }
    return { data, ids };
}

async function injectAsset(koaCtx: any) {
    const body = koaCtx.body;
    if (typeof body !== 'string') return;
    const type = `${koaCtx.response?.type || koaCtx.type || ''}`;
    if (type && !type.includes('html')) return;
    if (body.includes(ASSET_PATH)) return;

    let dataScript = '';
    try {
        const payload = await buildEmbedPayload(body, koaCtx.domainId || 'system');
        if (payload) dataScript = `<script>window.HydroRgbDifficultyData=${safeJson(payload)};</script>`;
    } catch (e: any) {
        logger.warn('embed rgb data failed: %s', e?.message || e);
    }

    const tag = dataScript
        + `<script>window.HydroRgbDifficulty=${safeJson(config)};</script>`
        + `<script src="${ASSET_PATH}?v=${ASSET_VERSION}"></script>`;
    const idx = body.lastIndexOf('</body>');
    koaCtx.body = idx >= 0 ? `${body.slice(0, idx)}${tag}${body.slice(idx)}` : body + tag;
}

/* ------------------------------------------------------------------ apply */

export async function apply(ctx: Context, rawConfig?: Partial<RgbConfig>) {
    config = { ...DEFAULT_CONFIG, ...(rawConfig || {}) };
    if (!Array.isArray(config.labels) || config.labels.length !== 3) config.labels = [...DEFAULT_CONFIG.labels];
    logger = (ctx as any).logger ? (ctx as any).logger('rgb-difficulty') : console;

    ctx.Route('rgb_difficulty_map', '/rgb-difficulty/map', RgbMapHandler);
    ctx.Route('rgb_difficulty_set', '/rgb-difficulty/set', RgbSetHandler);

    if (config.enabled === false) {
        logger.info('disabled by config, only api routes are registered');
        return;
    }

    ctx.inject(['server'], (childCtx: any) => {
        childCtx.server.addServerLayer('rgb-difficulty-inject', async (c: any, next: any) => {
            await next();
            try {
                await injectAsset(c);
            } catch (e: any) {
                logger.warn('inject failed: %s', e?.message || e);
            }
        });
    });
    logger.info('loaded, frontend: %s?v=%s', ASSET_PATH, ASSET_VERSION);
}