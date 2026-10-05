const { Client } = require('ssh2');
const PASS = process.env.HG_SSH_PASS;
const S = `
PW='${PASS}'
sudo_() { printf '%s\\n' "$PW" | sudo -S -p '' "$@"; }
echo "=== addon.json 是否含 data ==="
sudo_ node -e 'const a=require("/root/.hydro/addon.json");console.log("count="+a.length);console.log("has data = "+a.some(x=>x.includes("/data")));'
echo ""
echo "=== 插件加载日志（Template init / addon）==="
sudo_ bash -lc 'pm2 logs hydrooj --lines 200 --nostream' 2>&1 | grep -iE "hydro-addons/data|data_log|hydro-data-log|Error|Failed|Cannot get template" | head -20
echo ""
echo "=== 访问 /data（回环，未登录应被拦截）==="
curl -s -o /dev/null -w "status=%{http_code}\\n" --max-time 10 http://127.0.0.1:8888/data
echo ""
echo "=== 首页是否仍正常 ==="
curl -s -o /dev/null -w "home=%{http_code}\\n" --max-time 10 http://127.0.0.1:8888/
`;
const c = new Client();
c.on('ready', () => c.exec('bash -s', (e, s) => {
  if (e) { console.error(e.message); process.exit(1); }
  s.on('data', d => process.stdout.write(d));
  s.stderr.on('data', d => process.stderr.write(d));
  s.on('close', () => { c.end(); process.exit(0); });
  s.end(S);
}));
c.on('error', e => { console.error('ERR', e.message); process.exit(1); });
c.connect({ host: '106.52.239.50', port: 22, username: 'ubuntu', password: PASS, readyTimeout: 25000 });
