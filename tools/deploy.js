/*
 * 通过 ssh2 部署 hydro-data-log 到服务器。
 *
 * 密码从环境变量读取，不写进代码库：
 *   HG_SSH_PASS=xxx node tools/deploy.js
 *
 * 整段远端脚本通过 `bash -s` 的 stdin 送过去，密码只出现在脚本文本里，
 * 不会进入远端 argv（ps 看不到）。
 */
const fs = require('fs');
const path = require('path');
const { Client } = require('ssh2');

const PKG = path.resolve(__dirname, '..');
const ZIP = process.env.HG_ZIP || path.join(PKG, '..', 'hydro-data-log.zip');
const HOST = process.env.HG_HOST || '106.52.239.50';
const USER = process.env.HG_USER || 'ubuntu';
const PASS = process.env.HG_SSH_PASS;
const REMOTE_DIR = '/home/ubuntu/hydro-addons';
// 目录名与包名不必相同（Hydro 用 package.json 的 name 做 key），按用户指定放在 data/ 下
const REMOTE_ADDON_DIR = `${REMOTE_DIR}/data`;
const ADDON = 'hydro-data-log';

if (!PASS) {
    console.error('缺少 HG_SSH_PASS 环境变量');
    process.exit(1);
}
if (!fs.existsSync(ZIP)) {
    console.error(`找不到压缩包：${ZIP}`);
    process.exit(1);
}

const conn = new Client();
let finished = false;

function done(code, msg) {
    if (finished) return;
    finished = true;
    if (msg) console.log(msg);
    try { conn.end(); } catch (e) { /* ignore */ }
    process.exit(code);
}

conn.on('ready', () => {
    console.log(`已连接 ${USER}@${HOST}`);
    conn.sftp((err, sftp) => {
        if (err) return done(1, `SFTP 失败：${err.message}`);
        // 目录通常已存在，SFTP 的 mkdir 对已存在目录返回笼统的 "Failure"，
        // 所以这里先尝试创建，失败也继续 —— 真正的问题会在后面的 ls / unzip 里暴露。
        const ensure = (p, cb) => sftp.mkdir(p, (e) => {
            if (e && !/Failure|EEXIST/i.test(String(e.message))) cb(e);
            else cb(null);
        });
        ensure(REMOTE_DIR, (e1) => {
            if (e1) return done(1, `创建目录失败：${e1.message}`);
            ensure(REMOTE_ADDON_DIR, (e2) => {
                if (e2) return done(1, `创建插件目录失败：${e2.message}`);
                console.log('上传压缩包…');
                sftp.fastPut(ZIP, `${REMOTE_DIR}/${ADDON}.zip`, (e3) => {
                    if (e3) return done(1, `上传失败：${e3.message}`);
                    console.log('上传完成，开始执行安装脚本…');
                    runRemote();
                });
            });
        });
    });
});

function runRemote() {
    const script = `
set -uo pipefail
PW='${PASS.replace(/'/g, "'\\''")}'
sudo_() { printf '%s\\n' "$PW" | sudo -S -p '' "$@"; }

cd /home/ubuntu/hydro-addons
# 注意顺序：先解压再删 zip。之前把 rm 放在 unzip 前面，
# 结果把刚上传的包删掉了，unzip 报"cannot find or open" —— 站点却看起来一切正常。
unzip -o -q ${ADDON}.zip -d data && echo "UNZIP_OK"
rm -f ${ADDON}.zip
echo "--- INSTALLED ---"
ls -la data | head -20

echo "--- ADDON_JSON_BEFORE ---"
sudo_ cat /root/.hydro/addon.json 2>/dev/null | head -c 2000
echo ""
echo "--- REGISTER ---"
sudo_ node -e '
const fs=require("fs");
const p="/root/.hydro/addon.json";
const target="/home/ubuntu/hydro-addons/data";
let list=[];
try{ list=JSON.parse(fs.readFileSync(p,"utf8")); }catch(e){ list=[]; }
if(!Array.isArray(list)) list=[];
const norm=s=>s.trim().replace(/\\/+/g,"/").replace(/\\/+$/,"");
const last=s=>norm(s).split("/").pop();
const before=list.length;
const kept=list.filter(i=>last(i)!==last(target));
kept.push(target);
fs.writeFileSync(p,JSON.stringify(kept,null,2));
const check=JSON.parse(fs.readFileSync(p,"utf8"));
console.log("entries before="+before+" after="+check.length);
console.log("contains target = "+check.some(x=>norm(x)===norm(target)));
' 2>&1

echo "--- RESTART ---"
sudo_ bash -lc 'pm2 restart hydrooj' 2>&1 | tail -5
sleep 8

echo "--- PM2_STATUS ---"
sudo_ bash -lc 'pm2 jlist' 2>/dev/null | node -e '
let s="";process.stdin.on("data",d=>s+=d);
process.stdin.on("end",()=>{try{
const l=JSON.parse(s);
const p=l.find(i=>i.name==="hydrooj")||l.find(i=>/hydro/i.test(i.name));
console.log(p? p.name+" => "+p.pm2_env.status : "hydrooj NOT FOUND in pm2");
}catch(e){console.log("parse error");}});' 2>&1

echo "--- CONFIG_PORT ---"
sudo_ grep -o '"port"[^,}]*' /root/.hydro/config.json 2>/dev/null | head -1
`;
    conn.exec('bash -s', (err, stream) => {
        if (err) return done(1, `执行失败：${err.message}`);
        stream.on('data', (d) => process.stdout.write(d));
        stream.stderr.on('data', (d) => process.stderr.write(d));
        stream.on('close', (code) => done(code === 0 ? 0 : 1, `\n远端脚本退出码 ${code}`));
        stream.end(script);
    });
}

conn.on('error', (e) => done(1, `连接错误：${e.message}`));
conn.connect({ host: HOST, port: 22, username: USER, password: PASS, readyTimeout: 25000 });
