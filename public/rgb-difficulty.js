/*!
 * hydro-plugin-rgb-difficulty — 前端脚本
 *
 * 由插件后端自动注入到每个 HTML 页面（无需手动引入）。
 * 把 Hydro 的「难度」按 R(思维) / G(算法) / B(代码) 显示与编辑，四列布局：
 *
 *   思维  算法  代码  综合
 *    1     2     3     6      ← 综合 = 三个通道之和（十进制，超过 9 也是数字）
 *
 *   /p              题目列表：顶栏四列标题，每行四列数值
 *   /p/:pid         题目详情：难度 tag 显示同样的四列
 *   /p/:pid/edit    题目编辑：难度输入框 → 三个输入框
 *
 * 数据来源优先用后端渲染时内嵌的 window.HydroRgbDifficultyData（不是所有页面都有，
 * pjax 局部刷新后也不会更新），缺失的部分再去请求 /rgb-difficulty/map。
 */
/* eslint-disable no-alert, no-console */
(function () {
    'use strict';

    var DEFAULTS = {
        enabled: true,
        pipeColor: '#000',
        contrastShadow: false,
        keepLabelOnDetail: true,
        labels: ['思维', '算法', '代码'],
        unsetMode: 'placeholder',
    };

    var CFG = (function () {
        var out = {};
        for (var k in DEFAULTS) if (Object.prototype.hasOwnProperty.call(DEFAULTS, k)) out[k] = DEFAULTS[k];
        var injected = window.HydroRgbDifficulty;
        if (injected && typeof injected === 'object') {
            for (var key in injected) {
                if (Object.prototype.hasOwnProperty.call(injected, key) && key in DEFAULTS) out[key] = injected[key];
            }
        }
        if (!Array.isArray(out.labels) || out.labels.length !== 3) out.labels = DEFAULTS.labels.slice();
        return out;
    })();

    if (CFG.enabled === false) return;

    /** 三个通道在表头里的颜色：纯红 / 纯绿 / 纯蓝 */
    var CH_COLORS = ['#f00', '#0f0', '#00f'];
    /** 题目详情页里「难度: x」这个 tag 的标签文案（用于精确定位，不会去动其它 tag） */
    var DIFFICULTY_LABELS = [
        '难度', 'Difficult', 'Difficulty', '難易度', '難度', 'Dificultad', 'Dificuldade',
        'Difficulté', 'Schwierigkeit', 'Difficoltà', 'Moeilijkheid', 'Уровень', 'Trudność',
    ];
    /** 未设置 RGB 时的显示方式：placeholder = 四列灰色 -（默认），keep = 保留 Hydro 原本的难度数字 */
    var UNSET_MODE = CFG.unsetMode === 'keep' ? 'keep' : 'placeholder';
    var UNSET_COLOR = '#aaa';

    /* ---------------------------------------------------------- 四列几何 ----
     * 全部用固定尺寸（不测文字宽度）：字体没加载完也能保证表头与内容列对齐。
     */
    var CELL_W = 32;                 // 每格宽度
    var GAP = 6;                     // 格间距
    var BLOCK_W = CELL_W * 4 + GAP * 3;   // 整块宽度 = 146px
    var COL_EXTRA = 10;              // 列宽除了内边距外再多留一点余量

    var API_MAP = '/rgb-difficulty/map';
    var API_SET = '/rgb-difficulty/set';

    var LANG = (document.documentElement.getAttribute('lang') || '').toLowerCase();
    var ZHS = LANG.indexOf('zh') === 0;
    var T = ZHS ? {
        invalid: '难度只能填 1-9 或 A-F（三个通道都要填，或全部留空表示清除）',
        saveFailed: 'RGB 难度保存失败：',
        saved: 'RGB 难度已保存',
        hint: '每格填 1-9 / A-F，综合 = 三者之和',
        preview: '预览',
        sum: '综合',
        unset: '该题还没有设置 RGB 难度（在题目编辑页填写）',
        apiFailed: 'RGB 难度数据加载失败，请联系管理员检查插件',
    } : {
        invalid: 'Each channel must be 1-9 or A-F (fill all three, or leave all empty to clear)',
        saveFailed: 'Failed to save RGB difficulty: ',
        saved: 'RGB difficulty saved',
        hint: 'Each box: 1-9 / A-F, sum = total',
        preview: 'preview',
        sum: 'Total',
        unset: 'RGB difficulty is not set for this problem yet (set it on the edit page)',
        apiFailed: 'Failed to load RGB difficulty data, please ask the admin to check the plugin',
    };
    /** 第三列/第四列的文案（可被配置覆盖） */
    var LABELS = [CFG.labels[0], CFG.labels[1], CFG.labels[2], T.sum];

    /* ------------------------------------------------------------- helpers */

    function escapeHtml(s) {
        return String(s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function hexDigit(n) {
        return (Number(n) & 15).toString(16).toUpperCase();
    }

    function rgbToColor(rgb) {
        return '#' + hexDigit(rgb[0]) + hexDigit(rgb[1]) + hexDigit(rgb[2]);
    }

    /** 综合 = 三个通道相加，十进制显示（> 9 也是数字，不用 A-F） */
    function rgbSum(rgb) {
        return Number(rgb[0]) + Number(rgb[1]) + Number(rgb[2]);
    }

    function shadowStyle() {
        return CFG.contrastShadow ? ';text-shadow:0 0 4px #fff,0 0 1px #fff' : '';
    }

    /** 渲染一个固定宽度的格子 */
    function cellHtml(text, color, extraStyle, title) {
        return '<span class="rgb-diff-cell" style="display:inline-block;width:' + CELL_W + 'px;text-align:center'
            + ';white-space:nowrap;overflow:hidden;text-overflow:clip'
            + (color ? ';color:' + color : '')
            + (extraStyle || '') + '"'
            + (title ? ' title="' + escapeHtml(title) + '"' : '') + '>' + escapeHtml(text) + '</span>';
    }

    /** 四列网格；cells = [{text, color, style?, title?}] */
    function gridHtml(cells, fontSize) {
        var out = ['<span class="rgb-diff-grid" style="display:inline-flex;justify-content:center;white-space:nowrap'
            + ';font-size:' + (fontSize || 12) + 'px;line-height:1.15">'];
        for (var i = 0; i < cells.length; i += 1) {
            out.push(cellHtml(cells[i].text, cells[i].color, cells[i].style || '', cells[i].title || ''));
            if (i !== cells.length - 1) out.push('<span style="display:inline-block;width:' + GAP + 'px"></span>');
        }
        out.push('</span>');
        return out.join('');
    }

    /** 表头：思维 算法 代码 综合 */
    function headerGrid() {
        return gridHtml([
            { text: LABELS[0], color: CH_COLORS[0] },
            { text: LABELS[1], color: CH_COLORS[1] },
            { text: LABELS[2], color: CH_COLORS[2] },
            { text: LABELS[3], color: CFG.pipeColor },
        ], 12);
    }

    /** 数值：r g b 用各自的纯红/绿/蓝，综合用整体 #RGB（数值小的题颜色会偏深，鼠标悬停可看色号） */
    function valueGrid(rgb) {
        var sh = shadowStyle();
        var code = rgbToColor(rgb).toUpperCase();
        return gridHtml([
            { text: hexDigit(rgb[0]), color: CH_COLORS[0], style: sh, title: LABELS[0] + ' = ' + hexDigit(rgb[0]) },
            { text: hexDigit(rgb[1]), color: CH_COLORS[1], style: sh, title: LABELS[1] + ' = ' + hexDigit(rgb[1]) },
            { text: hexDigit(rgb[2]), color: CH_COLORS[2], style: sh, title: LABELS[2] + ' = ' + hexDigit(rgb[2]) },
            {
                text: String(rgbSum(rgb)),
                color: code,
                style: sh,
                title: code + '（' + rgb[0] + '+' + rgb[1] + '+' + rgb[2] + '=' + rgbSum(rgb) + '）',
            },
        ], 12);
    }

    /** 未设置：四个灰杠 */
    function unsetGrid() {
        return gridHtml([
            { text: '-', color: UNSET_COLOR },
            { text: '-', color: UNSET_COLOR },
            { text: '-', color: UNSET_COLOR },
            { text: '-', color: UNSET_COLOR },
        ], 12);
    }

    /** 详情页 tag：和列表里一行一样，只显示四个数值（不再用 | 分隔），悬停给出每列含义 */
    function detailGrid(rgb) {
        if (!rgb) return unsetGrid();
        var sh = shadowStyle();
        var code = rgbToColor(rgb).toUpperCase();
        var cells = [
            { text: hexDigit(rgb[0]), color: CH_COLORS[0], style: sh },
            { text: hexDigit(rgb[1]), color: CH_COLORS[1], style: sh },
            { text: hexDigit(rgb[2]), color: CH_COLORS[2], style: sh },
            { text: String(rgbSum(rgb)), color: code, style: sh },
        ];
        var title = code + '  ' + LABELS[0] + ' ' + hexDigit(rgb[0]) + ' · ' + LABELS[1] + ' ' + hexDigit(rgb[1])
            + ' · ' + LABELS[2] + ' ' + hexDigit(rgb[2]) + ' · ' + LABELS[3] + ' ' + rgbSum(rgb);
        for (var i = 0; i < cells.length; i += 1) cells[i].title = title;
        return gridHtml(cells, 12);
    }

    function toObj(value) {
        if (!value) return {};
        if (typeof value === 'object') return value;
        if (typeof value === 'string') {
            try { return JSON.parse(value) || {}; } catch (e) { return {}; }
        }
        return {};
    }

    /** Hydro 页面上注入的 UiContext / UiContextNew（后者是字符串形式的 JSON） */
    function uiContext() {
        var base = toObj(window.UiContext);
        var over = toObj(window.UiContextNew);
        var out = {};
        var k;
        for (k in base) if (Object.prototype.hasOwnProperty.call(base, k)) out[k] = base[k];
        for (k in over) if (Object.prototype.hasOwnProperty.call(over, k)) out[k] = over[k];
        return out;
    }

    function currentDomainId() {
        var ctx = uiContext();
        if (typeof ctx.domainId === 'string' && ctx.domainId) return ctx.domainId;
        var m = /^\/d\/([^/]+)\//.exec(location.pathname);
        return m ? decodeURIComponent(m[1]) : 'system';
    }

    function pageName() {
        return document.documentElement.getAttribute('data-page') || '';
    }

    /* ------------------------------------------------- 内嵌数据 / 接口读取 --
     * 后端会把首屏用到的数据直接写进页面：
     *   window.HydroRgbDifficultyData = { data: { "1": [1,2,3] }, ids: [1,2,3] }
     * ids 表示「这些题的答案已经在 data 里了（不在 data 里 = 未设置）」，
     * 于是首屏完全不需要发请求；只有 pjax 换页后新出现的题才会去调接口。
     */

    var EMB = (function () {
        var raw = window.HydroRgbDifficultyData;
        if (!raw || typeof raw !== 'object' || !raw.data) return null;
        var ids = Array.isArray(raw.ids) ? raw.ids.map(String) : null;
        return { data: raw.data, ids: ids };
    })();

    function embedKnows(id) {
        return !!(EMB && EMB.ids && EMB.ids.indexOf(String(id)) >= 0);
    }

    function embedGet(id) {
        var v = EMB && EMB.data ? EMB.data[String(id)] : null;
        return Array.isArray(v) && v.length === 3 ? v : null;
    }

    var apiWarned = false;
    function warnApiOnce(msg) {
        if (window.console && console.warn) console.warn('[rgb-difficulty]', msg);
        if (apiWarned) return;
        apiWarned = true;
        notify(msg, true);
    }

    /** 返回 { ok, data }；失败时会打日志并提示，避免「接口坏了」被当成「没设置」 */
    function fetchMap(params) {
        var qs = ['domainId=' + encodeURIComponent(currentDomainId())];
        if (params.ids) qs.push('ids=' + encodeURIComponent(params.ids));
        if (params.pid) qs.push('pid=' + encodeURIComponent(params.pid));
        return fetch(API_MAP + '?' + qs.join('&'), {
            credentials: 'same-origin',
            headers: { Accept: 'application/json' },
        }).then(function (res) {
            if (!res.ok) return { ok: false, status: res.status, data: {} };
            return res.json().then(function (json) {
                return { ok: true, status: res.status, data: (json && json.data) || {} };
            }, function () {
                return { ok: false, status: res.status, data: {} };
            });
        }, function (err) {
            return { ok: false, status: 0, data: {}, error: err };
        }).then(function (res) {
            if (!res.ok) warnApiOnce(T.apiFailed + ' (' + API_MAP + (res.status ? ' HTTP ' + res.status : '') + ')');
            return res;
        });
    }

    /** rgb 为 null 表示清除 */
    function saveRgb(target, rgb) {
        var body = ['domainId=' + encodeURIComponent(currentDomainId()), 'id=' + encodeURIComponent(target)];
        if (rgb) {
            body.push('r=' + hexDigit(rgb[0]));
            body.push('g=' + hexDigit(rgb[1]));
            body.push('b=' + hexDigit(rgb[2]));
        }
        return fetch(API_SET, {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
            },
            body: body.join('&'),
        }).then(function (res) {
            return res.text().then(function (text) {
                var json = null;
                try { json = JSON.parse(text); } catch (e) { /* 出错时返回的是 html 错误页 */ }
                if (!res.ok || !json || json.ok !== true) {
                    var err = json && json.error;
                    var msg = (err && (err.message || err.name)) || ('HTTP ' + res.status);
                    throw new Error(msg);
                }
                return json;
            });
        });
    }

    /* ---------------------------------------------------------------- 通知 */

    function notify(message, isError) {
        var box = document.getElementById('rgb-difficulty-toast');
        if (!box) {
            box = document.createElement('div');
            box.id = 'rgb-difficulty-toast';
            box.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:99999;max-width:320px'
                + ';padding:10px 14px;border-radius:8px;font-size:13px;line-height:1.5;color:#fff'
                + ';box-shadow:0 4px 16px rgba(0,0,0,.25);transition:opacity .3s;word-break:break-word';
            document.body.appendChild(box);
        }
        box.style.background = isError ? '#c0392b' : '#27ae60';
        box.style.opacity = '1';
        box.textContent = message;
        clearTimeout(box.__timer);
        box.__timer = setTimeout(function () { box.style.opacity = '0'; }, 4000);
    }

    /* ------------------------------------------------------- 单元格处理 -- */

    /** 给一个难度格子写内容：rgb 为 null 表示未设置 */
    function paintCell(cell, rgb, id) {
        if (rgb) {
            cell.innerHTML = valueGrid(rgb);
            cell.removeAttribute('title');
        } else if (UNSET_MODE === 'placeholder') {
            var old = (cell.getAttribute('data-rgb-orig') || cell.textContent || '').trim();
            if (old) {
                cell.setAttribute('data-rgb-orig', old);
                cell.title = T.unset + '（Hydro 原值: ' + old + '）';
            } else {
                cell.title = T.unset;
            }
            cell.innerHTML = unsetGrid();
        }
        if (id !== undefined && id !== null) cell.setAttribute('data-rgb-pid', String(id));
    }

    /* ------------------------------------------------- 1. 题目列表（/p） */

    var listBusy = false;

    function renderList() {
        var th = document.querySelector('th.col--difficulty');
        if (th && th.getAttribute('data-rgb-header') !== '1') {
            th.innerHTML = headerGrid();
            th.setAttribute('data-rgb-header', '1');
            ensureColumnRoom(th);
        }

        var cells = document.querySelectorAll('td.col--difficulty');
        if (!cells.length) return;

        var needFetch = [];
        var i;
        for (i = 0; i < cells.length; i += 1) {
            var cell = cells[i];
            var docId = rowDocId(cell);
            if (!docId || cell.getAttribute('data-rgb-pid') === docId) continue;
            if (embedKnows(docId)) {
                // 首屏：数据是后端渲染进来的，直接画，不用等请求
                paintCell(cell, embedGet(docId), docId);
            } else {
                needFetch.push({ cell: cell, id: docId });
            }
        }

        if (!needFetch.length || listBusy) return;
        var ids = [];
        for (i = 0; i < needFetch.length; i += 1) if (ids.indexOf(needFetch[i].id) < 0) ids.push(needFetch[i].id);

        listBusy = true;
        fetchMap({ ids: ids.join(',') }).then(function (res) {
            listBusy = false;
            if (!res.ok) return; // 接口异常：保留原样，已经提示过了
            for (var j = 0; j < needFetch.length; j += 1) {
                var item = needFetch[j];
                var rgb = res.data[item.id];
                paintCell(item.cell, Array.isArray(rgb) ? rgb : null, item.id);
            }
        });
    }

    function rowDocId(cell) {
        var tr = cell.closest ? cell.closest('tr[data-pid]') : null;
        var pid = tr && tr.getAttribute('data-pid');
        return pid && /^\d+$/.test(pid) ? pid : null;
    }

    /**
     * 站点题目列表是 table-layout:fixed，列宽只由 <colgroup> 里的 <col> 决定，
     * 默认 .col--difficulty 只有 4.375rem（70px），四列显示不下。
     * 这里只用固定几何值 + 量到的内边距来算列宽（不依赖字体），并且保持单元格默认的
     * 裁切行为，避免表头文字溢出到隔壁列造成「错位」。
     */
    function ensureColumnRoom(th) {
        if (th.getAttribute('data-rgb-room') === '1') return;
        var cs = window.getComputedStyle(th);
        var pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
        var border = (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.borderRightWidth) || 0);
        var need = Math.max(BLOCK_W + COL_EXTRA, Math.ceil(BLOCK_W + pad + border + COL_EXTRA));
        var table = th.closest ? th.closest('table') : null;
        var col = table ? table.querySelector('colgroup > col.col--difficulty') : null;
        if (col) col.style.width = need + 'px';
        else th.style.width = need + 'px';
        th.setAttribute('data-rgb-room', '1');
    }

    /* ---------------------------------------------- 2. 题目详情（/p/:pid） */

    var detailBusy = false;

    function renderDetail() {
        if (detailBusy) return;
        var ctx = uiContext();
        var numId = ctx.problemNumId === undefined || ctx.problemNumId === null ? '' : String(ctx.problemNumId);
        var pid = typeof ctx.problemId === 'string' ? ctx.problemId : '';
        if (!numId && !pid) return;

        var tag = findDifficultyTag();
        if (!tag) return;

        var known = null;
        var knownId = null;
        if (numId && embedKnows(numId)) { known = embedGet(numId); knownId = numId; }
        else if (pid && embedKnows(pid)) { known = embedGet(pid); knownId = pid; }

        if (knownId !== null) {
            writeDetailTag(tag, known);
            return;
        }

        var query = numId ? { ids: numId } : { pid: pid };
        var key = numId || pid;
        detailBusy = true;
        fetchMap(query).then(function (res) {
            detailBusy = false;
            if (!res.ok) return; // 接口异常：保持原样
            var rgb = res.data[key];
            writeDetailTag(tag, Array.isArray(rgb) ? rgb : null);
        });
    }

    function writeDetailTag(tag, rgb) {
        var text = (tag.el.textContent || '').trim();
        var prefix = CFG.keepLabelOnDetail ? escapeHtml(tag.label) + ': ' : '';
        if (!rgb && UNSET_MODE === 'keep' && !tag.el.querySelector('.rgb-diff-grid')) {
            tag.el.setAttribute('data-rgb-done', '1');
            return;
        }
        if (!rgb) tag.el.title = T.unset + (text ? '（Hydro 原值: ' + text + '）' : '');
        else tag.el.removeAttribute('title');
        tag.el.innerHTML = prefix + detailGrid(rgb);
        tag.el.setAttribute('data-rgb-done', '1');
    }

    /** 在题目信息 tag 列表里找「难度: x」那一项，找不到就返回 null（不乱改其它 tag） */
    function findDifficultyTag() {
        var nodes = document.querySelectorAll('.problem__tags .problem__tag-item');
        for (var i = 0; i < nodes.length; i += 1) {
            var el = nodes[i];
            if (el.getAttribute('data-rgb-done') === '1') continue;
            if (el.querySelector('.rgb-diff-grid')) continue;
            var text = (el.textContent || '').replace(/\s+/g, ' ').trim();
            var m = /^([^:：\s][^:：]{0,15})\s*[:：]\s*(\S+)$/.exec(text);
            if (!m) continue;
            var label = m[1].trim();
            if (DIFFICULTY_LABELS.indexOf(label) >= 0) return { el: el, label: label, value: m[2] };
        }
        return null;
    }

    /* ---------------------------------------------- 3. 题目编辑（/p/:pid/edit） */

    function editTarget() {
        var m = /\/p\/([^/]+)\/edit\/?$/.exec(location.pathname);
        if (!m) return null;
        var v = decodeURIComponent(m[1]);
        return { value: v, numeric: /^\d+$/.test(v) };
    }

    function renderEdit() {
        var target = editTarget();
        if (!target) return;
        var origin = document.querySelector('form input[name="difficulty"], form select[name="difficulty"]');
        if (!origin) return;
        var item = origin.closest('.form__item')
            || (origin.closest('label') ? origin.closest('label').parentElement : origin.parentElement);
        var form = origin.form || document.querySelector('form');
        if (!item || !form) return;

        if (item.querySelector('.rgb-difficulty-box')) return;

        var inputs = buildEditor(item, origin);
        var hook = installSubmitHook(form, inputs, target);

        var query = target.numeric ? { ids: target.value } : { pid: target.value };
        var known = embedKnows(target.value) ? embedGet(target.value) : undefined;
        var applyRgb = function (rgb) {
            if (rgb) for (var i = 0; i < 3; i += 1) inputs[i].value = hexDigit(rgb[i]);
            hook.setSaved(rgb);
            updatePreview(inputs);
        };
        if (known !== undefined) {
            applyRgb(known);
            return;
        }
        fetchMap(query).then(function (res) {
            applyRgb(res.ok ? (res.data[target.value] || null) : null);
        });
    }

    function buildEditor(item, origin) {
        // 隐藏原来的「难度」输入框及其标签（输入框仍留在表单里，保证原来的 difficulty 值不被清空）
        var originLabel = origin.closest('label');
        if (originLabel) originLabel.style.display = 'none';
        else origin.style.display = 'none';
        var help = item.querySelector('.help-text');
        if (help) help.style.display = 'none';

        var box = document.createElement('div');
        box.className = 'rgb-difficulty-box';
        box.style.cssText = 'display:flex;gap:8px;align-items:flex-start';

        var inputs = [];
        for (var i = 0; i < 3; i += 1) {
            var lab = document.createElement('label');
            lab.style.cssText = 'flex:1 1 0;min-width:0;margin:0';
            lab.appendChild(document.createTextNode(CFG.labels[i]));
            var inp = document.createElement('input');
            inp.type = 'text';
            inp.className = 'textbox rgb-difficulty-input';
            inp.setAttribute('maxlength', '1');
            inp.setAttribute('autocomplete', 'off');
            inp.setAttribute('data-channel', ['r', 'g', 'b'][i]);
            inp.style.cssText = 'width:100%;text-align:center';
            inp.addEventListener('input', function () {
                var v = this.value.replace(/[^0-9a-fA-F]/g, '').slice(0, 1).toUpperCase();
                if (this.value !== v) this.value = v;
                updatePreview(inputs);
            });
            lab.appendChild(inp);
            box.appendChild(lab);
            inputs.push(inp);
        }

        var preview = document.createElement('div');
        preview.className = 'rgb-difficulty-preview';
        preview.style.cssText = 'font-size:12px;color:#888;margin-top:6px';
        item.appendChild(box);
        item.appendChild(preview);
        preview.innerHTML = '<span style="opacity:.75">' + escapeHtml(T.hint) + '</span>';

        return inputs;
    }

    function updatePreview(inputs) {
        var item = inputs[0].closest('.form__item') || inputs[0].parentElement;
        var preview = item ? item.querySelector('.rgb-difficulty-preview') : null;
        if (!preview) return;
        var rgb = readRgb(inputs);
        var hint = '<span style="opacity:.75">' + escapeHtml(T.hint) + '</span>';
        if (!rgb) {
            preview.innerHTML = hint;
            return;
        }
        preview.innerHTML = hint + ' &nbsp;·&nbsp; ' + escapeHtml(T.preview) + ': '
            + '<span style="font-weight:600;' + (CFG.contrastShadow ? 'text-shadow:0 0 4px #fff' : '') + '">'
            + '<span style="color:' + rgbToColor(rgb) + '">' + rgbToColor(rgb).toUpperCase() + '</span>'
            + ' &nbsp;·&nbsp; <span style="color:' + CH_COLORS[0] + '">' + hexDigit(rgb[0]) + '</span>'
            + ' <span style="color:' + CH_COLORS[1] + '">' + hexDigit(rgb[1]) + '</span>'
            + ' <span style="color:' + CH_COLORS[2] + '">' + hexDigit(rgb[2]) + '</span>'
            + ' &nbsp;·&nbsp; ' + escapeHtml(T.sum) + ' <span style="color:' + rgbToColor(rgb) + '">'
            + rgbSum(rgb) + '</span></span>';
    }

    /** 返回 [r,g,b] 数组；三个都空返回 null；非法返回 false */
    function readRgb(inputs) {
        var values = [];
        var filled = 0;
        for (var i = 0; i < 3; i += 1) {
            var v = (inputs[i].value || '').trim().toUpperCase();
            if (v === '') { values.push(null); continue; }
            if (!/^[1-9A-F]$/.test(v)) return false;
            filled += 1;
            values.push(Number.parseInt(v, 16));
        }
        if (filled === 0) return null;
        if (filled !== 3) return false;
        return values;
    }

    function installSubmitHook(form, inputs, target) {
        var saved = null;          // 已知的服务端值
        var passThrough = false;   // 第二次（真正的）提交
        var saving = false;
        var lastSubmitter = null;  // 记录被点击的提交按钮，保证「删除」语义不丢

        form.addEventListener('click', function (e) {
            var el = e.target;
            while (el && el !== form) {
                if (el.tagName === 'BUTTON' || el.tagName === 'INPUT') break;
                el = el.parentElement;
            }
            if (el && el !== form && String(el.type || '').toLowerCase() === 'submit') lastSubmitter = el;
            else if (el === form) lastSubmitter = null;
        }, true);

        /** 放行真正的提交：保留原来的 submitter */
        function proceed(e) {
            var submitter = (e && e.submitter) || lastSubmitter || undefined;
            passThrough = true;
            try {
                if (typeof form.requestSubmit === 'function') form.requestSubmit(submitter);
                else form.submit();
            } finally {
                passThrough = false;
            }
        }

        form.addEventListener('submit', function (e) {
            if (passThrough || saving) return;
            if (typeof form.requestSubmit !== 'function') return; // 老浏览器：交给 change 事件保存

            var rgb = readRgb(inputs);
            if (rgb === false) {
                e.preventDefault();
                notify(T.invalid, true);
                return;
            }
            if (sameRgb(rgb, saved)) return; // 没有改动，正常提交

            e.preventDefault();
            saving = true;
            saveRgb(target.value, rgb).then(function () {
                saved = rgb;
                saving = false;
                notify(T.saved, false);
                proceed(e);
            }, function (err) {
                // 保存失败也不挡住题目本身的提交
                saving = false;
                notify(T.saveFailed + (err && err.message ? err.message : err), true);
                proceed(e);
            });
        }, true);

        if (typeof form.requestSubmit !== 'function') {
            inputs.forEach(function (inp) {
                inp.addEventListener('change', function () {
                    var rgb = readRgb(inputs);
                    if (rgb === false || sameRgb(rgb, saved)) return;
                    saveRgb(target.value, rgb).then(function () {
                        saved = rgb;
                        notify(T.saved, false);
                    }, function (err) {
                        notify(T.saveFailed + (err && err.message ? err.message : err), true);
                    });
                });
            });
        }

        return {
            setSaved: function (rgb) { saved = rgb; },
        };
    }

    function sameRgb(a, b) {
        if (a === null && b === null) return true;
        if (!a || !b) return false;
        return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
    }

    /* ------------------------------------------------------------------ run */

    var scheduled = null;

    function run() {
        var page = pageName();
        try {
            if (page === 'problem_main') renderList();
            else if (page === 'problem_detail') renderDetail();
            else if (page === 'problem_edit') renderEdit();
        } catch (e) {
            if (window.console && console.warn) console.warn('[rgb-difficulty]', e);
        }
    }

    function schedule() {
        if (scheduled) clearTimeout(scheduled);
        scheduled = setTimeout(function () {
            scheduled = null;
            run();
        }, 60);
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', schedule);
    else schedule();

    // 兼容 pjax / 局部刷新：DOM 变化后重新渲染（各渲染函数都是幂等的）
    try {
        new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) { /* 忽略 */ }
})();