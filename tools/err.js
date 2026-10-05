const { Client } = require('ssh2');
const PASS = process.env.HG_SSH_PASS;
const S = `
PW='${PASS}'
sudo_() { printf '%s\\n' "$PW" | sudo -S -p '' "$@"; }
URI=$(sudo_ node -e 'console.log(require("/root/.hydro/config.json").uri)' 2>/dev/null)
SID="errtest$(date +%s)"
sudo_ /root/.nix-profile/bin/mongosh --quiet "$URI" --eval "
const sid='$SID';
db.token.deleteMany({_id:sid});
db.token.insertOne({_id:sid,tokenType:0,uid:1,scope:'-1',updateAt:new Date(),createAt:new Date(),expireAt:new Date(Date.now()+86400000),save:true});
" 2>&1 | tail -1
curl -s --max-time 15 -b "sid=$SID" http://127.0.0.1:8888/data > /tmp/e.html
echo "=== 错误详情 ==="
grep -oE 'Template render error[^<]*|Error: [^<]{0,200}|Cannot [^<]{0,160}|undefined[^<]{0,120}' /tmp/e.html | head -10
echo ""
echo "=== bsod 内容片段 ==="
grep -oE "[A-Za-z]*Error[^<]{0,180}" /tmp/e.html | head -5
echo ""
echo "=== 全部 error 标签 ==="
grep -oE '<h[12][^>]*>[^<]{0,200}</h[12]>' /tmp/e.html | head -5
grep -oE 'class="[^"]*error[^"]*"[^>]*>[^<]{0,200}' /tmp/e.html | head -5
sudo_ /root/.nix-profile/bin/mongosh --quiet "$URI" --eval "db.token.deleteMany({_id:'$SID'})" 2>&1 | tail -1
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
