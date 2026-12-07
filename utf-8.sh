cd ~/kahoot-clone && pkill -f "node server.js" || true
cat << 'EOF' > _save.js
const h=require('http'),f=require('fs'),p=require('path'),t=require('crypto').randomBytes(4).toString('hex');
const F=[
  'server.js',
  'public/css/style.css',
  'public/js/common.js',
  'public/js/exporter.js',
  'public/auth.html',
  'public/challenges.html',
  'public/editor.html',
  'public/host.html',
  'public/student.html',
  'public/history.html',
  'public/results.html',
  'public/leaderboard.html',
  'public/settings.html'
];
h.createServer((q,s)=>{
  if(new URL(q.url,'http://x').searchParams.get('k')!==t)return s.writeHead(403).end('403');
  if(q.method==='POST'){const a=[];q.on('data',c=>a.push(c));q.on('end',()=>{
    const d=new URLSearchParams(Buffer.concat(a).toString('utf8')),k=d.get('f')||d.get('custom_f'),v=(d.get('c')||'').replace(/\r\n/g,'\n');
    if(!k)return s.end('Bad');
    f.mkdirSync(p.dirname(k),{recursive:true});f.writeFileSync(k,v,'utf8');
    s.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}).end('Saved '+k+' ('+v.length+'B) <a href="?k='+t+'">Next</a>');
  });return;}
  s.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}).end(
    '<form method=POST style="max-width:820px;margin:24px auto;font-family:sans-serif;">' +
    '<h2>Challenges UTF-8 File Saver</h2>' +
    '<label style="font-weight:bold;">Select File:</label><br>' +
    '<select name=f style="padding:8px;font-size:15px;margin:6px 0 14px;width:100%;">' +
    F.map(x=>'<option value="'+x+'">'+x+'</option>').join('') +
    '</select><br>' +
    '<label style="font-weight:bold;">Or type custom path:</label><br>' +
    '<input name=custom_f placeholder="e.g. public/js/common.js" style="padding:8px;font-size:15px;width:100%;margin:6px 0 14px;box-sizing:border-box;"><br>' +
    '<label style="font-weight:bold;">Content (UTF-8):</label><br>' +
    '<textarea name=c rows=20 style="width:100%;font-family:monospace;font-size:13px;padding:8px;box-sizing:border-box;resize:vertical;"></textarea><br><br>' +
    '<button style="padding:10px 24px;font-size:16px;font-weight:bold;cursor:pointer;background:#09090b;color:#fff;border:none;border-radius:999px;">Save UTF-8 File</button>' +
    '</form>'
  );
}).listen(3000,'0.0.0.0',()=>console.log('\nOpen in browser:\nhttp://localhost:3000/?k='+t+'\nhttps://challenge.503305404.xyz/?k='+t+'\n'));
EOF
node _save.js
