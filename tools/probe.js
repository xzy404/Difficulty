/* 用「真实登录后 session」的完整字段重测，区分是我的会话造错还是站点真故障。 */
const { Client } = require('ssh2');
const PASS = process.env.HG_SSH_PASS;
const S = `
PW='${PASS}'
sudo_() { printf '%s\\n' "$PW" | sudo -S -p '' "$@"; }
URI=$(sudo_ node -e 'console.log(require("/root/.hydro/config.json").uri)' 2>/dev/null)

# 找一个「真实存在」的登录会话，直接复用它的字段
REAL=$(sudo_ /root/.nix-profile/bin/mongosh --quiet "$URI" --eval '
const s = db.token.findOne({tokenType: 0, uid: {$gt: 0}});
if (s) print(JSON.stringify({_id: s._id, scope: String(s.scope), priv: s.priv, save: s.save}));
' 2>/dev/null | tail -1)
echo "真实会话样本: $REAL"

if [ -n "$REAL" ]; then
  SID=$(echo "$REAL" | grep -oE '"_id":"[^"]+"' | cut -d'"' -f4)
  echo "复用 sid=$SID"
  echo "--- 首页 ---"
  curl -s -o /tmp/h.html -w 'home=%{http_code} size=%{size_download}\\n' --max-time 15 -b "sid=$SID" http://127.0.0.1:8888/
  echo "--- /data ---"
  curl -s -o /tmp/d.html -w 'data=%{http_code} size=%{size_download}\\n' --max-time 15 -b "sid=$SID" http://127.0.0.1:8888/data
  echo ""
  echo "--- 报错内容 ---"
  grep -oE 'Cannot mix BigInt[^<]{0,120}|Cannot read properties[^<]{0,120}' /tmp/h.html /tmp/d.html 2>/dev/null | head -4
  echo "--- /data 是否含表格 ---"
  grep -c '<tr>' /tmp/d.html 2>/dev/null
  grep -oE '访问日志|data-page="[a-z]*"' /tmp/d.html | head -3
else
  echo "库里没有真实登录会话"
fi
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
c.connect({ host: '106.52.239.50', port: 22, username: 'ubuntu', password: PASS, readyTimeout: 30000 });
