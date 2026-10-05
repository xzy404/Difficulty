const { Client } = require('ssh2');
const PASS = process.env.HG_SSH_PASS;
const S = `
PW='${PASS}'
sudo_() { printf '%s\\n' "$PW" | sudo -S -p '' "$@"; }
URI=$(sudo_ node -e 'console.log(require("/root/.hydro/config.json").uri)' 2>/dev/null)
echo "=== data_log 内容（真实库）==="
sudo_ /root/.nix-profile/bin/mongosh --quiet "$URI" --eval '
const n = db.data_log.countDocuments({});
print("总条数= " + n);
print("---- 最近 8 条 ----");
db.data_log.find({}).sort({time:-1}).limit(8).forEach(d => {
  print([
    "type=" + d.type,
    "uid=" + d.uid,
    "uname=" + d.uname,
    "ip=" + d.ip,
    "path=" + d.path,
    "isDate=" + (d.time instanceof Date),
  ].join("  "));
});
print("---- 静态资源是否被误记 ----");
print("static 记录数= " + db.data_log.countDocuments({path: /^\\/static|^\\/resource|^\\/theme-|^\\/hydro-/}));
print("---- xff 设置 ----");
const x = db.system.findOne({_id: "server.xff"});
print("server.xff = " + JSON.stringify(x));
' 2>&1 | tail -20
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
