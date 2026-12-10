// Local dev server: serves the scanner page and two fake connectors.
//   http://localhost:8787/?api=http://localhost:8787/exec/tdcs
//   http://localhost:8787/?api=http://localhost:8787/exec/seminar&key=demo-key-123
// Add ?down=1 to /admin to simulate the network dropping (connector returns 503).
const http = require('http');
const fs = require('fs');
const path = require('path');
const { tdcsDemo, seminarDemo } = require('./dummy-events');

const ROOT = path.join(__dirname, '..');
const events = { tdcs: tdcsDemo(), seminar: seminarDemo() };
let down = false;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain' };

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const m = /^\/exec\/(\w+)$/.exec(u.pathname);
  if (u.pathname === '/admin') {
    if (u.searchParams.has('down')) down = u.searchParams.get('down') === '1';
    const name = u.searchParams.get('log');
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ down, log: name ? Object.values(events[name].ss.sheets).map(s => ({ name: s.name, rows: s.values })) : undefined }));
  }
  if (m) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (down) { res.statusCode = 503; return res.end('down'); }
    const ev = events[m[1]];
    if (!ev) { res.statusCode = 404; return res.end(); }
    const params = Object.fromEntries(u.searchParams);
    if (req.method === 'POST') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(ev.post(JSON.parse(body || '{}'), params))); });
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify(ev.get(params)));
  }
  let f = path.join(ROOT, decodeURIComponent(u.pathname));
  if (!f.startsWith(ROOT)) { res.statusCode = 403; return res.end(); }
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { res.statusCode = 404; return res.end('not found'); }
  res.setHeader('Content-Type', TYPES[path.extname(f)] || 'application/octet-stream');
  fs.createReadStream(f).pipe(res);
}).listen(process.env.PORT || 8787, () => console.log('Scanner dev server on http://localhost:' + (process.env.PORT || 8787)));
