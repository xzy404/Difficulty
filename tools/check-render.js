/* 用真实 SU 会话请求 /data，确认页面能渲染（而不是 302/500）。 */
const { Client } = require('ssh2');
const PASS = process.env.HG_SSH_PASS;
const S = `
PW='${PASS}'
sudo_() { printf '%s\\n' "$PW" | sudo -S -p '' "$@"; }
URI=$(sudo_ node -e 'console.log(require("/root/.hydro/config.json").uri)' 2>/dev/null)

# 造一个 SU 会话：直接往 token 集合插一条 session
SID="proftest$(date +%s)"
sudo_ /root/.nix-profile/bin/mongosh --quiet "$URI" --eval "
const sid = '$SID';
db.token.deleteMany({_id: sid});
db.token.insertOne({
  _id: sid, tokenType: 0, uid: 1, scope: "-1", expireAt: new Date(Date.now()+86400000),
  updateAt: new Date(), createAt: new Date(),
  save: true
});
print('session created: ' + sid);
" 2>&1 | tail -3

echo ""
echo "=== 用该会话请求 /data ==="
code=$(curl -s -o /tmp/data_page.html -w '%{http_code}' --max-time 15 -b "sid=$SID" http://127.0.0.1:8888/data)
echo "HTTP=$code"
echo "字节数=$(stat -c %s /tmp/data_page.html 2>/dev/null)"
echo ""
echo "--- 是否报错 ---"
grep -oE "Cannot read properties of undefined|bsod|Hydro meets some issues|Template render error" /tmp/data_page.html | head -3 || echo "无错误特征"
echo ""
echo "--- 关键内容检查 ---"
grep -o 'data-page="[a-z]*"' /tmp/data_page.html | head -2
grep -c '<tr>' /tmp/data_page.html 2>/dev/null | head -1
grep -oE '203\\.0\\.113\\.[0-9]+|104\\.22\\.49\\.[0-9]+' /tmp/data_page.html | head -3
echo ""
echo "--- 中文标题 ---"
grep -oE '访问日志|登录|登出|暂无记录' /tmp/data_page.html | sort -u | head -5
echo ""
echo "--- 路径显示（应为纯站内路径，无域名前缀）---"
grep -oE '<span class="mono">/[^<]*</span>' /tmp/data_page.html | head -5

# 清理
sudo_ /root/.nix-profile/bin/mongosh --quiet "$URI" --eval "db.token.deleteMany({_id:'$SID'}); print('cleaned');" 2>&1 | tail -1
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
