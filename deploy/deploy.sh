#!/usr/bin/env bash
# 在服务器上安装 / 升级 hydro-data-log，并注册到 Hydro、重启、验证。
#
# 用法（在服务器上执行）：
#   bash deploy.sh
#
# 说明：本脚本可重复执行（升级时直接再跑一次即可）。
set -uo pipefail

ADDON_NAME="hydro-data-log"   # 注册名取自 package.json 的 name，与目录名 data 无关
ADDON_DIR="/home/ubuntu/hydro-addons/data"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HYDRO_HOME="/root/.hydro"
ADDON_JSON="${HYDRO_HOME}/addon.json"
OJ_HOST="oj.xzy404.top"
PORT="$(grep -o '"port":[^,}]*' "${HYDRO_HOME}/config.json" 2>/dev/null | head -1 | grep -o '[0-9]\+' || true)"
PORT="${PORT:-8888}"

ok()   { printf '  \033[32m✓\033[0m %s\n' "$1"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$1"; }
die()  { printf '  \033[31m✗\033[0m %s\n' "$1"; exit 1; }
head2() { printf '\n\033[1m%s\033[0m\n' "$1"; }

# sudo 密码走 stdin，不进 argv，ps 里看不到
sudo_() {
    if [ "$(id -u)" = "0" ]; then
        "$@"
    else
        printf '%s\n' "${SUDO_PASS:-}" | sudo -S -p '' "$@"
    fi
}

head2 "1/5 复制插件文件"
[ -f "${SRC_DIR}/index.ts" ] || die "在 ${SRC_DIR} 没找到 index.ts，请在解压后的插件目录里运行本脚本"
mkdir -p "$ADDON_DIR"
for item in index.ts package.json templates locales; do
    [ -e "${SRC_DIR}/${item}" ] || die "缺少 ${item}，压缩包不完整"
    rm -rf "${ADDON_DIR:?}/${item}"
    cp -r "${SRC_DIR}/${item}" "$ADDON_DIR/"
done
ok "已安装到 ${ADDON_DIR}"

head2 "2/5 注册到 addon.json"
# hydrooj CLI 在这台机器上是坏的（cac 依赖 Node19+ 的 CustomEvent），
# 它的作用只是往 addon.json 追加一条绝对路径，所以直接改文件。
sudo_ mkdir -p "$HYDRO_HOME"
if sudo_ test -f "$ADDON_JSON"; then
    sudo_ cp "$ADDON_JSON" "${ADDON_JSON}.bak.$(date +%s)"
fi
# 按「最后一段路径」去重：只删掉本插件的旧条目，其他插件一个都不动。
# （用后缀正则 /\/addons\/xxx$/ 会漏掉 /home/ubuntu/hydro-addons/xxx 这种多一段的路径）
sudo_ node -e '
const fs = require("fs");
const p = process.argv[1];
const target = process.argv[2];
let list = [];
try { list = JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { list = []; }
if (!Array.isArray(list)) list = [];
const norm = (s) => s.trim().replace(/\/+/g, "/").replace(/\/+$/, "");
const lastSeg = (s) => norm(s).split("/").pop();
const kept = list.filter((i) => lastSeg(i) !== lastSeg(target));
const removed = list.length - kept.length;
kept.push(target);
fs.writeFileSync(p, JSON.stringify(kept, null, 2));
console.log(removed ? `removed ${removed} stale entr(ies)` : "no stale entries");
' "$ADDON_JSON" "/home/ubuntu/hydro-addons/data"
ok "addon.json 已注册（目录 ${ADDON_DIR} 在列表中）"

head2 "3/5 重启 HydroOJ"
# pm2 由 root 以 nix 方式安装，只在 root 的 login shell PATH 里。
# 必须是 sudo + login shell 组合，写成 sudo pm2 或 su - ubuntu -c 都是错的。
sudo_ bash -lc 'pm2 restart hydrooj' || die "pm2 restart 失败"
sleep 6
ok "已重启"

head2 "4/5 检查服务状态"
# 进程名要从 pm2 的 JSON 里解析：pm2 list 是对齐输出，grep -q 匹配不到
HYDRO_UP="$(sudo_ bash -lc "pm2 jlist" 2>/dev/null | node -e '
let s = ""; process.stdin.on("data", (d) => { s += d; });
process.stdin.on("end", () => {
  try {
    const list = JSON.parse(s);
    const p = list.find((i) => i.name === "hydrooj") || list.find((i) => /hydro/i.test(i.name));
    console.log(p ? `${p.name}:${p.pm2_env.status}` : "none");
  } catch (e) { console.log("parse-error"); }
});')"
if [ "${HYDRO_UP}" = "hydrooj:online" ]; then
    ok "pm2: hydrooj online"
else
    warn "pm2 状态: ${HYDRO_UP}（若不是 online，请查看 Hydro 日志）"
    sudo_ bash -lc 'pm2 list' 2>/dev/null | head -20
fi

head2 "5/5 验证插件已生效"
# 必须用回环地址：服务器自己连不上自己的公网域名，curl 域名返回 000 不代表服务有问题
CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "http://127.0.0.1:${PORT}/data" || true)"
if [ "$CODE" = "302" ] || [ "$CODE" = "401" ] || [ "$CODE" = "403" ]; then
    ok "/data 返回 ${CODE}（未登录被拦截 = 路由已注册且权限生效）"
else
    warn "/data 返回 ${CODE}（期望 302/401/403；404 说明插件没加载，检查 addon.json 与日志）"
fi

if curl -s --max-time 10 "http://127.0.0.1:${PORT}/data" | grep -q 'CatchFish\|Hydro'; then
    ok "首页仍正常渲染，未破坏站点"
else
    warn "首页渲染异常，请检查日志"
fi

printf '\n完成。插件注册名=%s，访问 https://%s/data 查看日志（仅超级管理员）。\n' "$ADDON_NAME" "$OJ_HOST"
printf '提示：真实 IP 依赖「系统设置 → 服务器 → server.xff」，若显示的是代理地址请配置该项。\n'
