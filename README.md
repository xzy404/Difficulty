# hydro-plugin-rgb-difficulty

把 Hydro 的「题目难度」改成 **RGB 三维难度**：

| 通道 | 含义 | 颜色 | 取值 |
| --- | --- | --- | --- |
| R | 思维 | 红 | 1-9 / A-F |
| G | 算法 | 绿 | 1-9 / A-F |
| B | 代码 | 蓝 | 1-9 / A-F |

三个通道各占一个十六进制位，整体颜色就是 `#RGB`（例如 `1 | 2 | 3` → `#123`）。

## 效果

**1. 题目列表 `/p`**

- 顶栏的「难度」→ `思维 | 算法 | 代码`（纯红 `#f00` / 纯绿 `#0f0` / 纯蓝 `#00f`，中间的 `|` 为黑色），
  并且**会自动把这一列撑宽**，不会出现「思维…」被省略号截断（站点表格是 `table-layout:fixed`，
  默认 `.col--difficulty` 只有 `4.375rem`，插件会按表头实际文字宽度重设 `<col>` 宽度）
- 每道题显示 `x | x | x`，数值与 `|` 都用整体 RGB 颜色渲染
- 还没设置 RGB 的题显示灰色 `- | - | -`（鼠标悬停能看到 Hydro 原来的难度数字）；
  想改成「保留原数字」就把配置项 `unsetMode` 设为 `keep`

**2. 题目详情 `/p/:pid`**

- 标题下方那一排 tag 里的「难度: 1」→「难度: `x | x | x`」（整体按 RGB 着色；`keepLabelOnDetail` 可控制是否保留「难度:」前缀）
- 未设置时显示「难度: `- | - | -`」，悬停可见原值

**3. 题目编辑 `/p/:pid/edit`**

- 原来的「难度」单输入框 → 三个输入框，标签为 思维 / 算法 / 代码
- 每格只接受 `1-9 / A-F`，下方实时预览颜色与该题的 `#RGB`
- 三个都留空 = 清除该题的 RGB 难度
- 保存时不会影响题目本身的其它内容（题面、标签、隐藏状态等照常提交）

## 安装

> 需要：Hydro ≥ 5（在 Hydro 5.0.4 + ui-default 4.58.4 上验证通过）

插件目录结构：

```
hydro-plugin-rgb-difficulty/
├── index.ts                     # 后端：接口 + 前端脚本注入
├── package.json
├── public/
│   └── rgb-difficulty.js        # 前端脚本（Hydro 会以 /rgb-difficulty.js 提供）
└── locales/                     # 配置项的中文说明
```

1. 把整个 `hydro-plugin-rgb-difficulty` 目录上传到服务器，放到 Hydro 的 addon 目录里（一般是 `~/.hydro/addons/`，Docker 部署就是容器内的 `/root/.hydro/addons/`）：

   ```bash
   # 以 /root/.hydro/addons/ 为例
   mkdir -p /root/.hydro/addons
   # 解压后得到 /root/.hydro/addons/hydro-plugin-rgb-difficulty
   unzip hydro-plugin-rgb-difficulty.zip -d /root/.hydro/addons/
   ```

2. 注册插件（在 addon 列表里写入它的**绝对路径**）：

   ```bash
   hydrooj addon add /root/.hydro/addons/hydro-plugin-rgb-difficulty
   ```

   或者直接编辑 `~/.hydro/addon.json`（一个 JSON 数组），加上这一项：

   ```json
   [
     "/root/.hydro/addons/hydro-plugin-rgb-difficulty"
   ]
   ```

3. 重启 Hydro：

   ```bash
   pm2 restart hydrooj          # 或 systemctl restart hydrooj
   ```

4. 打开 `/p`，顶栏应该已经变成 `思维 | 算法 | 代码`。

**不需要**改任何 Hydro 源码或模板；以后升级 Hydro 也不会被覆盖。

卸载：把 `~/.hydro/addon.json` 里的这一项删掉，重启即可（已存的 `rgbDifficulty` 字段会留在数据库里，不会丢）。

## 使用

1. 进入题目编辑页 `/p/xxx/edit`，在「思维 / 算法 / 代码」三个格子里填 `1-9 / A-F`（例如 `1 / 2 / 3`），点「更新」。
2. 题目列表和题目详情页就会按 `#123` 的颜色显示 `1 | 2 | 3`。

**批量导入已有的难度**（可选）：老题目没有 RGB 数据时会保留 Hydro 原本的难度数字显示。如果想把旧难度一次性铺成 RGB，可以在 `mongosh` 里执行类似下面的脚本（把 `10` 拆成 `1 | 0` 之类的映射请按自己的规则来）：

```js
// 例：把所有 difficulty=10 的题设为 1 | 2 | 3（仅示例，请自行修改规则）
db.document.updateMany(
  { docType: 10, difficulty: 10, rgbDifficulty: { $exists: false } },
  { $set: { rgbDifficulty: [1, 2, 3] } }
);
```

## 配置

插件加载后可以在「系统设置」里看到它的配置项（也可以直接改数据库 `system` 集合里 `hydro-plugin-rgb-difficulty` 的值）：

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 是否启用前端显示（关掉后只保留接口） |
| `pipeColor` | `#000` | 分隔符 `|` 的颜色 |
| `contrastShadow` | `false` | 给深色文字加白色描边，深色主题下更易读 |
| `keepLabelOnDetail` | `true` | 详情页是否保留「难度:」前缀 |
| `labels` | `["思维","算法","代码"]` | 三个通道的显示名 |
| `unsetMode` | `placeholder` | 未设置 RGB 的题怎么显示：`placeholder`=灰色 `- | - | -`，`keep`=保留 Hydro 原数字 |

> 改完 `public/rgb-difficulty.js` 一定要把 `index.ts` 里的 `ASSET_VERSION` 加一（否则浏览器会用 24 小时缓存里的旧脚本），
> 然后重启 Hydro；临时调试也可以直接 Ctrl+F5 强刷。

## 实现说明

- **为什么不用 Hydro 自带的 `difficulty` 字段？** Hydro 的题目编辑接口对它有硬校验：
  `@post('difficulty', Types.PositiveInt, (i) => +i <= 10, true)`，最大只能存 10，装不下 `#123`（=291）。
  所以 RGB 数据存在题目文档的附加字段 **`rgbDifficulty: [r, g, b]`** 上，`difficulty` 字段保持原样、原样提交（不会被清空）。
- **后端**（`index.ts`）只做两件事：
  - `GET /rgb-difficulty/map?domainId=system&ids=1,2,3`（或 `&pid=C1000`）批量/单个读取；
  - `POST /rgb-difficulty/set`（`domainId` / `id` / `r` / `g` / `b`）保存，需要该题目的编辑权限
    （自己的题 `PERM_EDIT_PROBLEM_SELF`，否则 `PERM_EDIT_PROBLEM`）。
  - 再用 `server.addServerLayer()` 在所有 HTML 响应的 `</body>` 前插入
    `window.HydroRgbDifficulty = {...}` 和 `<script src="/rgb-difficulty.js?v=当前 ASSET_VERSION">`。
- **前端**（`public/rgb-difficulty.js`）按页面的 `data-page`（`problem_main` / `problem_detail` / `problem_edit`）分别渲染，
  全部是幂等的 DOM 操作，并监听 DOM 变化，所以 pjax / 局部刷新后也会自动生效。
- 提交编辑表单时的顺序：先拦截 `submit` → 保存 RGB → 再用 `form.requestSubmit()`（保留 `submitter`，因此「删除」按钮的语义不受影响）
  触发真正的提交，Hydro 自己的编辑器同步等逻辑照常执行。

## 已知限制

- **新建题目页 `/problem/create` 不做改造**：此时题目还没创建，无法保存 RGB；请先创建，再进编辑页设置。
  （该页面上的「难度」输入框保持原样，功能正常。）
- 竞赛 / 作业内的题目列表没有改造，只有 `/p` 题目集列表、题目详情、题目编辑三处。
- 需要浏览器支持 `fetch`（现代浏览器均可）；不支持 `form.requestSubmit` 的老浏览器会退化为「离开输入框时自动保存」。
- `public/rgb-difficulty.js` 有 24 小时浏览器缓存；修改该文件后请把 `index.ts` 里的 `ASSET_VERSION` 加一，并重启 Hydro。

## 排查：页面上没看到颜色？

按顺序看这三步，基本能定位：

1. **列表顶栏是不是已经变成「思维 | 算法 | 代码」？** 变了说明插件已经装好并在工作。
2. **每行是不是灰色的 `- | - | -`？** 是 → 插件正常，只是这些题**还没设置 RGB**，去 `/p/xxx/edit` 填三个格子即可。
3. **连灰色占位符都没有、也完全没有彩色？** 说明接口拿不到数据（不会静默失败，右下角会弹一次「RGB 难度数据加载失败」并打 `[rgb-difficulty]` 日志）。
   可以直接在浏览器打开 `https://oj.xzy404.top/rgb-difficulty/map?ids=1,2,3` 验证：
   - 返回 `{"data":{...}}` → 接口正常；
   - 返回 404 / 登录页 → 插件没有真正加载，检查 `~/.hydro/addon.json` 里的路径与 `hydrooj addon list`。

批量给已有题目铺 RGB 数据（可选，`mongosh` 里执行）：

```js
// 例：把难度 10 的题统一设成 3 | 4 | 5
db.document.updateMany({ docType: 10, difficulty: 10 }, { $set: { rgbDifficulty: [3, 4, 5] } });
```

## 开发自测

插件的两部分都用离线测试验证过（前端用 jsdom 复刻真实页面的 DOM 结构，后端用 stub 的 `hydrooj` 模块直接驱动 handler），覆盖：

- 列表页：顶栏三色 + 分隔符颜色、**表头列宽被撑开（`<col>`/`th` 宽度、不影响其它列）**、单元格 `x | x | x` 与 `#RGB` 着色、未设置时的灰色占位符 + tooltip 原值、`unsetMode=keep` 时保留原值、接口 500 时保留原值并提示、不重复请求；
- 详情页：只在 `.problem__tags` 里精确匹配「难度: x」这一项（`ID: 1` / `上传者: x` 等不会被动）、已处理标记不会引发循环请求、`keepLabelOnDetail` 开关；
- 编辑页：生成三个输入框、标签文案、回填、非法字符过滤、颜色预览、提交顺序（先存 RGB 再 `requestSubmit`，并保留被点击的「删除」按钮）、只填部分通道时阻止提交、全部清空 = 清除；
- 后端：`ids` / `pid` 两种查询、id 去重过滤、投影字段、`domainId` 校验与回落、通道校验（`0`/`G`/`16`/`ab` 全部拒绝，`a`/`F` 正确解析）、未登录 / 无权限 / 题目不存在的报错、三个通道全空时 `$unset`、注入只作用于 HTML 响应、注入脚本版本号、配置默认值、`enabled=false` 时只保留接口。

## 参考

- Hydro 插件开发文档：<https://hydro.js.org/docs/Hydro/dev/typescript>
- 验证环境：Hydro `5.0.4`，`@hydrooj/ui-default` `4.58.4`，`@hydrooj/framework` `0.3.0`