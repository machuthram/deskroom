// Self-check: node test.js  (runs the API against a throwaway root, never your real files)
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), { spawn, spawnSync } = require('child_process');
setTimeout(() => { console.error('test.js still runs after 2 minutes: something hangs (a request, or a terminal that never closed)'); process.exit(1); }, 120000).unref();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deskroom-'));
const root = path.join(tmp, 'root'), data = path.join(tmp, 'data'), outside = path.join(tmp, 'outside');
fs.mkdirSync(root); fs.mkdirSync(data); fs.mkdirSync(outside);
fs.writeFileSync(path.join(outside, 'secret'), 'nope');
fs.symlinkSync(outside, path.join(root, 'escape'));
// A stand-in for the Docker Engine API (on a Unix socket and on TCP, like a socket proxy): no real Docker is touched.
const dockerCalls = [];
const dockerApi = (req, res) => {
  dockerCalls.push(`${req.method} ${req.url}`);
  if (req.url === '/containers/abc/json') return res.end(JSON.stringify({ Id: 'abc', Name: '/web', Created: '2026-01-01T00:00:00Z', State: { Running: true, Status: 'running' }, HostConfig: { RestartPolicy: { Name: 'no' } },
    Config: { Image: 'nginx', Hostname: 'web', Labels: {}, Env: ['DB_PASSWORD=hunter2', 'PATH=/usr/bin'] }, NetworkSettings: { Ports: {}, Networks: {} }, Mounts: [] }));
  if (req.url === '/containers/abc/stop?t=10') { res.writeHead(204); return res.end(); }
  if (req.url === '/containers/abc/restart?t=10') { res.writeHead(403); return res.end('<html><body><h1>403 Forbidden</h1></body></html>'); } // what a socket proxy answers
  res.writeHead(404); res.end('{"message":"no such container"}');
};
const dockSock = path.join(tmp, 'docker.sock'), fakeSock = http.createServer(dockerApi).listen(dockSock), fakeTcp = http.createServer(dockerApi).listen(0, '127.0.0.1');
const PW = 'correct horse battery';
// this server: everything on (admin), but Docker view-only and no two-factor codes; the servers further down check the defaults
// bash, whatever your own shell is: zsh would greet the empty home folder with its first-start questions
Object.assign(process.env, { HOME: tmp, SHELL: '/bin/bash', DESKROOM_MODE: 'admin', DESKROOM_DOCKER: 'read', DESKROOM_2FA: 'off', DESKROOM_DRIVES: `C:System:${root},D:Data:${data}`, DESKROOM_DESKTOP: '/D/Desktop', DESKROOM_PASSWORD: PW, DOCKER_SOCK: dockSock });
const activity = [], log = console.log; console.log = (...a) => activity.push(a.join(' ')); // the server's activity lines, checked below
const server = require('./server');

// more servers with other settings, as separate processes; requests can come from other loopback addresses (127.0.0.x)
const kids = [];
function start(env) {
  return new Promise((ok, no) => {
    const p = spawn(process.execPath, [path.join(__dirname, 'server.js')], { env: { PATH: process.env.PATH, PORT: '0', DESKROOM_PASSWORD: PW, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    kids.push(p);
    let out = '';
    const seen = d => { out += d; const m = /Deskroom on http:\/\/\S+:(\d+)/.exec(out); if (m && !p.port) { p.port = +m[1]; ok(p); } };
    p.stdout.on('data', seen); p.stderr.on('data', seen);
    p.on('exit', () => no(new Error('server stopped: ' + out)));
    setTimeout(() => no(new Error('server did not start: ' + out)), 8000);
  });
}
const req = (port, p, { method = 'GET', headers = {}, body, from = '127.0.0.1', cookie } = {}) => new Promise((ok, no) => {
  const r = http.request({ host: '127.0.0.1', port, path: p, method, localAddress: from, headers: { 'x-deskroom': '1', ...(cookie && { cookie }), ...headers } }, res => {
    let b = ''; res.on('data', d => (b += d)); res.on('end', () => ok({ status: res.statusCode, body: b, cookie: res.headers['set-cookie']?.[0]?.split(';')[0], device: res.headers['set-cookie']?.[1]?.split(';')[0] }));
  });
  r.on('error', no); r.end(body);
});
const login = (port, password, code, from) => req(port, '/api/login', { method: 'POST', body: JSON.stringify({ password, code }), from });
const wsOpen = (port, ticket, cookie) => new Promise(ok => { const ws = new WebSocket(`ws://127.0.0.1:${port}/api/term?ticket=${ticket}`, cookie ? { headers: { cookie } } : undefined); ws.onopen = () => ok(ws); ws.onerror = () => ok(null); });

server.listen(0, '127.0.0.1', async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  // signing in: a page, not the browser's password prompt
  assert.equal((await fetch(base + '/api/sys', { headers: { 'x-deskroom': '1' } })).status, 401, 'not signed in → 401');
  const toLogin = await fetch(base + '/', { redirect: 'manual' });
  assert.equal(toLogin.status, 302); assert.equal(toLogin.headers.get('location'), '/login.html', 'the desktop sends you to the sign-in page');
  assert.equal((await fetch(base + '/js/core.js', { redirect: 'manual' })).status, 302, 'its code too');
  assert.equal((await fetch(base + '/login.html')).status, 200, 'the sign-in page is open to all');
  assert.equal((await fetch(base + '/api/login', { method: 'POST', body: JSON.stringify({ password: PW }) })).status, 403, 'sign-in needs the X-Deskroom header');
  assert.equal((await login(server.address().port, 'not the password')).status, 401, 'wrong password');
  const signin = await fetch(base + '/api/login', { method: 'POST', headers: { 'x-deskroom': '1' }, body: JSON.stringify({ password: PW }) });
  assert.equal(signin.status, 200);
  const [sessionCookie, deviceCookie] = signin.headers.getSetCookie();
  assert.match(sessionCookie, /^dr_session=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000$/, 'session cookie: HttpOnly, SameSite, no Secure on plain http');
  assert.match(deviceCookie, /^dr_device=[\w-]{43}; Path=\/api\/login; HttpOnly; SameSite=Strict; Max-Age=31536000$/, 'and a device cookie, sent only to the sign-in');
  const cookie = sessionCookie.split(';')[0], device = deviceCookie.split(';')[0];
  const call = (p, method = 'GET', body, extra = {}) => fetch(base + p, { method, body, headers: { cookie, 'x-deskroom': '1', ...extra } });
  try {
    assert.deepEqual(await (await call('/api/auth')).json(), { twoFactor: false, signedIn: true });
    assert.equal((await call('/')).status, 200, 'serves the desktop page');
    assert.equal(fs.statSync(path.join(tmp, '.config/deskroom/sessions.json')).mode & 0o777, 0o600, 'the sessions file is private');
    assert.ok(!fs.readFileSync(path.join(tmp, '.config/deskroom/sessions.json'), 'utf8').includes(cookie.split('=')[1]), 'and holds no usable token');
    assert.equal((await call('/api/fs/mkdir?path=/C/a', 'POST', undefined, { 'x-deskroom': '' })).status, 403, 'CSRF header required');

    assert.equal((await call('/api/fs/mkdir?path=/C/docs', 'POST')).status, 200);
    assert.equal((await call('/api/fs/write?path=/C/docs/hi.txt', 'PUT', 'hello')).status, 200);
    assert.equal((await call('/api/fs/write?path=/C/docs/hi.txt', 'PUT', 'clobber')).status, 409, 'no silent overwrite');
    assert.equal((await call('/api/fs/write?path=/C/docs/hi.txt&overwrite=1', 'PUT', 'hello world')).status, 200);
    assert.equal(await (await call('/api/fs/read?path=/C/docs/hi.txt')).text(), 'hello world');
    const ranged = await call('/api/fs/read?path=/C/docs/hi.txt', 'GET', undefined, { range: 'bytes=6-' });
    assert.equal(ranged.status, 206); assert.equal(await ranged.text(), 'world');

    const list = await (await call('/api/fs/readdir?path=/C/docs')).json();
    assert.deepEqual(list.map(i => [i.name, i.dir, i.size]), [['hi.txt', false, 11]]);

    assert.equal((await call('/api/fs/rename?from=/C/docs/hi.txt&to=/C/docs/bye.txt', 'POST')).status, 200);
    assert.ok(fs.existsSync(path.join(root, 'docs/bye.txt')));

    // path traversal and symlink escapes stay inside the root
    assert.equal((await call('/api/fs/read?path=/C/../../outside/secret')).status, 404, '.. is clamped (lands on drive "outside")');
    assert.equal((await call('/api/fs/read?path=/C/../D/../../outside/secret')).status, 404);
    assert.equal((await call('/api/fs/read?path=/C/escape/secret')).status, 403, 'symlink out of root refused');
    assert.equal((await call('/api/fs/write?path=/C/escape/x&overwrite=1', 'PUT', 'x')).status, 403);
    assert.ok(!fs.existsSync(path.join(outside, 'x')));

    // a line break is allowed in a Linux file name; an error about such a name is still logged on one line
    const twoLines = encodeURIComponent('/C/two\nlines.txt');
    assert.equal((await call(`/api/fs/write?path=${twoLines}`, 'PUT', 'x')).status, 200, 'a name with a line break can be made');
    assert.equal(await (await call(`/api/fs/read?path=${twoLines}`)).text(), 'x', 'and read');
    assert.equal((await call(`/api/fs/delete?path=${twoLines}`, 'POST')).status, 200, 'and deleted');
    const logged = [], logError = console.error; console.error = (...a) => logged.push(a.join(' '));
    try { await call(`/api/fs/write?path=${encodeURIComponent('/C/x\nFAKE LOG LINE\n' + 'y'.repeat(300))}`, 'PUT', 'x'); } finally { console.error = logError; }
    assert.ok(logged.length === 1 && !logged[0].includes('\n') && logged[0].includes('ENAMETOOLONG'), 'errors are logged on one line: ' + logged);

    // delete moves to trash; deleting a symlink removes the link, not its target
    assert.equal((await call('/api/fs/delete?path=/C/escape', 'POST')).status, 200);
    assert.ok(fs.existsSync(path.join(outside, 'secret')), 'link target untouched');
    assert.equal((await call('/api/fs/delete?path=/C/docs', 'POST')).status, 200);
    assert.ok(!fs.existsSync(path.join(root, 'docs')));
    const trashed = fs.readdirSync(path.join(root, '.deskroom-trash')).find(n => n.endsWith('-docs'));
    assert.ok(fs.existsSync(path.join(root, '.deskroom-trash', trashed, 'bye.txt')), 'recoverable from trash');
    assert.equal((await call(`/api/fs/delete?path=/C/.deskroom-trash/${trashed}`, 'POST')).status, 200);
    assert.ok(!fs.existsSync(path.join(root, '.deskroom-trash', trashed)), 'delete inside trash is permanent');
    assert.equal((await call('/api/fs/delete?path=/C', 'POST')).status, 400, 'a drive cannot be deleted');
    assert.equal((await call('/api/fs/delete?path=/', 'POST')).status, 400, 'This PC cannot be deleted');

    // two drives: This PC lists them; each drive deletes into its own trash (no copying between disks)
    const pc = await (await call('/api/fs/readdir?path=/')).json();
    assert.deepEqual(pc.map(d => [d.name, d.drive.label]), [['C', 'System'], ['D', 'Data']]);
    assert.ok(pc[1].drive.total > 0 && pc[1].drive.free > 0);
    assert.equal((await call('/api/fs/mkdir?path=/D/Desktop', 'POST')).status, 200);
    assert.equal((await call('/api/fs/write?path=/D/Desktop/note.txt', 'PUT', 'on D')).status, 200);
    assert.equal(fs.readFileSync(path.join(data, 'Desktop/note.txt'), 'utf8'), 'on D');
    assert.equal((await call('/api/fs/delete?path=/D/Desktop/note.txt', 'POST')).status, 200);
    assert.ok(fs.readdirSync(path.join(data, '.deskroom-trash')).some(n => n.endsWith('-note.txt')), 'D: item went to D: trash');
    assert.equal((await call('/api/fs/read?path=/E/x')).status, 404, 'unknown drive');
    assert.equal((await call('/api/fs/write?path=/x.txt', 'PUT', 'x')).status, 404, 'files only live on drives');
    fs.mkdirSync(path.join(data, 'sealed'), { mode: 0o000 });
    assert.equal((await (await call('/api/fs/readdir?path=/D')).json()).find(i => i.name === 'sealed').locked, true, 'unopenable folders are flagged');
    fs.chmodSync(path.join(data, 'sealed'), 0o700);
    // (system-owned items refusing rename/delete needs a root-owned file, so that guard is checked live, not here)

    // copy and move, including across drives; never overwrites, never into itself
    fs.mkdirSync(path.join(root, 'proj/sub'), { recursive: true }); fs.writeFileSync(path.join(root, 'proj/sub/a.txt'), 'A');
    assert.equal((await call('/api/fs/copy?from=/C/proj&to=/C/proj (copy)', 'POST')).status, 200);
    assert.equal(fs.readFileSync(path.join(root, 'proj (copy)/sub/a.txt'), 'utf8'), 'A', 'folders copy recursively');
    assert.equal((await call('/api/fs/copy?from=/C/proj&to=/C/proj (copy)', 'POST')).status, 409, 'copy never overwrites');
    assert.equal((await call('/api/fs/copy?from=/C/proj&to=/C/proj/sub/inner', 'POST')).status, 400, 'not into itself');
    assert.equal((await call('/api/fs/rename?from=/C/proj&to=/C/proj/sub/inner', 'POST')).status, 400, 'no move into itself');
    assert.equal((await call('/api/fs/rename?from=/C/proj (copy)&to=/D/moved', 'POST')).status, 200, 'move across drives');
    assert.ok(fs.existsSync(path.join(data, 'moved/sub/a.txt')) && !fs.existsSync(path.join(root, 'proj (copy)')), 'copied then removed');
    assert.equal((await call('/api/fs/copy?from=/C/proj&to=/D/moved', 'POST')).status, 409);

    // static files revalidate; nothing outside public/ is served
    const page = await call('/'); assert.equal(page.headers.get('cache-control'), 'no-cache');
    assert.match(page.headers.get('content-security-policy'), /script-src 'self';.*object-src 'none'.*frame-ancestors 'self'/, 'pages run only Deskroom’s own scripts');
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff'); assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
    assert.equal((await call('/', 'GET', undefined, { 'if-modified-since': page.headers.get('last-modified') })).status, 304);
    assert.equal((await call('/../server.js')).status, 404, 'cannot escape public/');
    // big JSON replies are gzipped
    for (let i = 0; i < 400; i++) fs.writeFileSync(path.join(data, `bulk-file-${i}.txt`), '');
    const big = await call('/api/fs/readdir?path=/D', 'GET', undefined, { 'accept-encoding': 'gzip' });
    assert.equal(big.headers.get('content-encoding'), 'gzip'); assert.ok((await big.json()).length >= 400);
    for (let i = 0; i < 400; i++) fs.rmSync(path.join(data, `bulk-file-${i}.txt`));

    // Trash: one merged list with original names; Put Back returns things; Empty Trash clears every drive
    fs.writeFileSync(path.join(data, 'keep.txt'), 'K');
    assert.equal((await call('/api/fs/delete?path=/D/keep.txt', 'POST')).status, 200);
    const tr = await (await call('/api/fs/readdir?path=/Trash')).json();
    const kept = tr.find(i => i.name === 'keep.txt');
    assert.ok(kept && kept.from === '/D/keep.txt' && kept.path.startsWith('/D/.deskroom-trash/'), JSON.stringify(tr));
    assert.equal((await call(`/api/fs/putback?path=${encodeURIComponent(kept.path)}`, 'POST')).status, 200);
    assert.equal(fs.readFileSync(path.join(data, 'keep.txt'), 'utf8'), 'K', 'put back where it was');
    assert.equal((await call('/api/fs/putback?path=/D/keep.txt', 'POST')).status, 400, 'only trash items');
    assert.equal((await call('/api/fs/delete?path=/D/keep.txt', 'POST')).status, 200);
    assert.equal((await call('/api/fs/empty-trash', 'POST')).status, 200);
    assert.deepEqual(await (await call('/api/fs/readdir?path=/Trash')).json(), [], 'trash empty on every drive');

    // search finds by name across drives
    fs.writeFileSync(path.join(data, 'Desktop', 'Quarterly Report.txt'), 'x');
    assert.ok((await (await call('/api/fs/search?q=quarterly')).json()).some(r => r.path === '/D/Desktop/Quarterly Report.txt'));

    // Terminal: a real shell over a WebSocket, opened with a one-time ticket
    const { ticket } = await (await call('/api/term/ticket?cols=100&rows=30&cwd=/D/Desktop')).json();
    const out = await new Promise((ok, no) => {
      const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/api/term?ticket=${ticket}`, { headers: { cookie } });
      let text = '';
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => ws.send(new TextEncoder().encode('echo "sum=$((40+2)) cols=$(tput cols) dir=$(basename "$PWD") pw=${DESKROOM_PASSWORD:-none} oom=$(cat /proc/self/oom_score_adj 2>/dev/null)"; exit\r'));
      ws.onmessage = e => (text += new TextDecoder().decode(e.data));
      ws.onclose = () => ok(text);
      ws.onerror = no;
      setTimeout(() => no(new Error('terminal timeout: ' + text)), 10000);
    });
    assert.match(out, /sum=42 cols=100 dir=Desktop pw=none/, 'shell runs, sized, in the folder, without Deskroom secrets');
    if (process.platform === 'linux') assert.match(out, /oom=1000/, 'when memory runs out, what runs in the terminal is stopped first');
    assert.equal(await wsOpen(server.address().port, ticket, cookie), null, 'tickets work once');
    const { ticket: t2 } = await (await call('/api/term/ticket')).json();
    assert.equal(await wsOpen(server.address().port, t2), null, 'a ticket alone opens nothing: the WebSocket needs the sign-in cookie too');

    // audit fixes
    fs.writeFileSync(path.join(data, 'locked.png'), 'x'.repeat(10)); fs.chmodSync(path.join(data, 'locked.png'), 0);
    if (process.getuid() !== 0) {
      assert.equal((await call('/api/fs/read?path=/D/locked.png')).status, 403, 'an unreadable file is a 403…');
      assert.equal((await call('/api/sys')).status, 200, '…and the server is still up');
    }
    fs.chmodSync(path.join(data, 'locked.png'), 0o644);
    fs.writeFileSync(path.join(data, 'precious.txt'), 'keep me');
    await new Promise(done => { // an overwrite that breaks off half-way leaves the original whole and no leftovers
      const r = http.request(base + '/api/fs/write?path=/D/precious.txt&overwrite=1', { method: 'PUT', headers: { cookie, 'x-deskroom': '1', 'content-length': 1000000 } });
      r.on('error', () => {}); r.write('X'.repeat(50000)); setTimeout(() => { r.destroy(); setTimeout(done, 300); }, 200);
    });
    assert.equal(fs.readFileSync(path.join(data, 'precious.txt'), 'utf8'), 'keep me', 'interrupted save keeps the file');
    assert.ok(!fs.readdirSync(data).some(n => n.includes('deskroom-part')), 'no partial file left behind');
    assert.equal((await call('/api/fs/write?path=/D/precious.txt&overwrite=1', 'PUT', 'new text')).status, 200);
    assert.equal(fs.readFileSync(path.join(data, 'precious.txt'), 'utf8'), 'new text');
    const huge = await new Promise(done => { // a 1 PB upload: refused before a byte is written
      const r = http.request(base + '/api/fs/write?path=/D/huge.bin', { method: 'PUT', headers: { cookie, 'x-deskroom': '1', 'content-length': 1e15 } }, res => { done(res.statusCode); r.destroy(); });
      r.on('error', () => {}); r.flushHeaders();
    });
    assert.equal(huge, 507, 'an upload that would fill the drive is refused');
    assert.ok(!fs.readdirSync(data).some(n => n.includes('huge.bin')), 'and leaves nothing behind');
    assert.equal((await call('/%E0%A4%A')).status, 400, 'bad escapes are a 400');
    assert.equal((await call('/api/fs/mkdir?path=/D/Desktop&exist_ok=1', 'POST')).status, 200);
    assert.equal((await call('/api/fs/mkdir?path=/D/Desktop&exist_ok=1', 'POST')).status, 200, 'mkdir exist_ok is idempotent');
    assert.equal((await call('/api/sys', 'GET', undefined, { 'x-deskroom': '' })).status, 403, 'GETs need the header too');
    assert.equal((await call('/api/fs/read?path=/D/precious.txt', 'GET', undefined, { 'x-deskroom': '' })).status, 200, 'except file reads (img/video sources)');
    fs.mkdirSync(path.join(data, 'pb/inner'), { recursive: true }); fs.writeFileSync(path.join(data, 'pb/inner/f.txt'), 'f');
    assert.equal((await call('/api/fs/delete?path=/D/pb/inner/f.txt', 'POST')).status, 200);
    assert.equal((await call('/api/fs/delete?path=/D/pb', 'POST')).status, 200);
    const tf = (await (await call('/api/fs/readdir?path=/Trash')).json()).find(i => i.name === 'f.txt');
    assert.equal((await call('/api/fs/putback?path=' + encodeURIComponent(tf.path), 'POST')).status, 200, 'Put Back recreates the missing folder');
    assert.ok(fs.existsSync(path.join(data, 'pb/inner/f.txt')));
    assert.ok(!(await (await call('/api/fs/readdir?path=/D')).json()).some(i => i.name === '.deskroom-trash'), 'the trash folder is never listed');
    assert.equal((await call('/api/fs/rename?from=/D/precious.txt&to=' + encodeURIComponent(tf.path.replace(/[^/]+$/, 'x.txt')), 'POST')).status, 400, 'nothing moves into the trash folder directly');

    const nl = await (await call('/api/notes/list')).json();
    assert.equal(nl.folder, '/D/Notes'); assert.ok(fs.existsSync(path.join(data, 'Notes/Archive')), 'Notes folders are created');
    fs.writeFileSync(path.join(data, 'Notes/a.md'), '# Hi\n- [ ] x #t'); fs.writeFileSync(path.join(data, 'Notes/Archive/b.md'), 'old');
    const nl2 = (await (await call('/api/notes/list')).json()).notes;
    assert.deepEqual(nl2.filter(n => /^[ab]\.md$/.test(n.name)).map(n => [n.path, n.archived]).sort(), [['/D/Notes/Archive/b.md', true], ['/D/Notes/a.md', false]]);
    // the activity log: one JSON line per sign-in, change and terminal, saying what, where and from which address
    const act = activity.map(l => JSON.parse(l));
    assert.ok(act.some(a => a.what === 'sign-in' && a.ok === false && a.ip === '127.0.0.1'), 'wrong passwords are logged');
    assert.ok(act.some(a => a.what === 'sign-in' && a.ok === true), 'and sign-ins');
    assert.ok(act.some(a => a.what === 'fs/write' && a.query.path === '/C/docs/hi.txt' && a.query.overwrite === '1' && a.status === 200), 'and changes');
    assert.ok(act.some(a => a.what === 'fs/delete' && a.query.path === '/C/two\nlines.txt') && activity.every(l => !l.includes('\n')), 'a line break in a name stays inside its line');
    assert.ok(act.some(a => a.what === 'terminal'), 'and terminals');
    assert.ok(!act.some(a => a.what === 'fs/readdir'), 'reading is not logged');
    const sys = await (await call('/api/sys')).json();
    assert.deepEqual(sys.drives.map(d => [d.id, d.trash]), [['C', '/C/.deskroom-trash'], ['D', '/D/.deskroom-trash']]);
    assert.equal(sys.desktop, '/D/Desktop'); assert.ok(sys.hostname && sys.totalmem > 0);
    assert.deepEqual(sys.features, { mode: 'admin', terminal: true, docker: 'read', twoFactor: false, allow: 'private' }, 'each switch can change one part of a mode');

    // Docker, view-only (the default): no changes, no shells, no secrets
    assert.deepEqual((await (await call('/api/docker/inspect?id=abc')).json()).env, ['DB_PASSWORD=•••', 'PATH=•••'], 'container settings are hidden (they often hold passwords)');
    assert.equal((await call('/api/docker/action?id=abc&op=stop', 'POST')).status, 403, 'no stopping containers');
    assert.equal((await call('/api/term/ticket?container=abc')).status, 403, 'no shells inside containers');
    assert.ok(!dockerCalls.some(c => c.startsWith('POST')), 'nothing that changes anything reached Docker');

    // wrong guesses: 5 lock the address out for 15 minutes, right password or not, also when sent all at once; devices already signed in keep working
    // 8 at once, sent the way an attacker would: all the requests first, their guesses 0.3 s later
    const port = server.address().port, guess = JSON.stringify({ password: 'wrong guess no. x' });
    const burst = (await Promise.all([...Array(8)].map(() => new Promise((ok, no) => {
      const r = http.request({ host: '127.0.0.1', port, path: '/api/login', method: 'POST', headers: { 'x-deskroom': '1', 'content-length': Buffer.byteLength(guess) } }, res => { res.resume(); ok(res.statusCode); });
      r.on('error', no); r.flushHeaders(); setTimeout(() => r.end(guess), 300);
    })))).sort();
    assert.deepEqual(burst, [401, 401, 401, 401, 401, 429, 429, 429], 'guesses sent all at once don’t slip past the lock');
    const locked = await login(port, PW);
    assert.equal(locked.status, 429, 'locked out'); assert.match(locked.body, /Try again in 15 minutes/);
    assert.equal((await call('/api/sys')).status, 200, 'an existing session is not locked out');
    assert.equal((await req(port, '/api/login', { method: 'POST', body: JSON.stringify({ password: PW }), cookie: device })).status, 200, 'a browser that signed in before gets past the lock');

    // Sign Out ends one session; Sign Out Everywhere ends all of them and closes their terminals
    const { ticket: t3 } = await (await call('/api/term/ticket')).json();
    const ws = await wsOpen(port, t3, cookie);
    assert.ok(ws, 'terminal open');
    const wsClosed = new Promise(ok => (ws.onclose = ok));
    assert.equal((await call('/api/logout?all=1', 'POST')).status, 200);
    await Promise.race([wsClosed, new Promise((_, no) => setTimeout(() => no(new Error('a terminal stayed open after Sign Out Everywhere')), 5000))]);
    assert.equal((await call('/api/sys')).status, 401, 'signed out everywhere');
    assert.equal((await req(port, '/api/login', { method: 'POST', body: JSON.stringify({ password: PW }), cookie: device })).status, 429, 'and no browser counts as known any more');

    // a second server, in admin mode: two-factor codes (on unless turned off), a read-only drive, full Docker control over TCP, one terminal at most
    const homeB = path.join(tmp, 'homeB'), photos = path.join(tmp, 'photos'); fs.mkdirSync(homeB); fs.mkdirSync(photos); fs.writeFileSync(path.join(photos, 'cat.jpg'), 'meow');
    let b = await start({ HOME: homeB, DESKROOM_MODE: 'admin', DESKROOM_ALLOW: 'any', DOCKER_HOST: `tcp://127.0.0.1:${fakeTcp.address().port}`, DESKROOM_MAX_TERMINALS: '1', DESKROOM_DRIVES: `C:Home:${homeB},E:Photos:${photos}:ro` });
    assert.equal(server.totp(Buffer.from('12345678901234567890'), 1), '287082', 'TOTP matches the RFC 6238 test vector');
    const keyFile = path.join(homeB, '.config/deskroom/2fa');
    assert.equal(fs.statSync(keyFile).mode & 0o777, 0o600, 'the 2FA key file is private');
    const [key32, uri] = fs.readFileSync(keyFile, 'utf8').split('\n');
    assert.match(uri, /^otpauth:\/\/totp\/Deskroom:.+\?secret=[A-Z2-7]{32}&issuer=Deskroom$/, 'an authenticator app can read the key');
    const code = server.totp(server.fromB32(key32), Math.floor(Date.now() / 30000));
    assert.equal((await login(b.port, PW)).status, 401, 'the password alone is not enough');
    assert.equal((await login(b.port, PW, code === '000000' ? '111111' : '000000')).status, 401, 'nor a wrong code');
    const sb = await login(b.port, PW, code);
    assert.equal(sb.status, 200, 'password + code signs in');
    assert.equal((await login(b.port, PW, code)).status, 401, 'a code works once');
    const B = (p, o = {}) => req(b.port, p, { cookie: sb.cookie, ...o });
    for (const [p, method] of [['/api/fs/write?path=/E/new.txt', 'PUT'], ['/api/fs/mkdir?path=/E/dir', 'POST'], ['/api/fs/delete?path=/E/cat.jpg', 'POST'], ['/api/fs/rename?from=/E/cat.jpg&to=/C/cat.jpg', 'POST'], ['/api/fs/copy?from=/C&to=/E/c', 'POST']]) {
      const r = await B(p, { method, body: 'x' });
      assert.equal(r.status, 403, `read-only: ${p}`); assert.equal(r.body, 'Photos (E:) is read-only.');
    }
    assert.equal((await B('/api/fs/read?path=/E/cat.jpg')).body, 'meow', 'a read-only drive still opens');
    assert.deepEqual(fs.readdirSync(photos), ['cat.jpg'], 'nothing was written there, not even a trash folder');
    assert.equal(JSON.parse((await B('/api/sys')).body).drives.find(d => d.id === 'E').ro, true);
    assert.deepEqual(JSON.parse((await B('/api/sys')).body).features, { mode: 'admin', terminal: true, docker: 'full', twoFactor: true, allow: 'any' });
    assert.deepEqual(JSON.parse((await B('/api/docker/inspect?id=abc')).body).env, ['DB_PASSWORD=hunter2', 'PATH=/usr/bin'], 'full Docker control shows settings');
    assert.equal((await B('/api/docker/action?id=abc&op=stop', { method: 'POST' })).status, 200, 'and stops containers');
    assert.ok(dockerCalls.includes('POST /containers/abc/stop?t=10'), 'over TCP (a socket proxy works)');
    const refused = await B('/api/docker/action?id=abc&op=restart', { method: 'POST' });
    assert.equal(refused.status, 403); assert.match(refused.body, /socket proxy/, 'a proxy’s refusal is explained, not dumped as HTML');
    assert.equal((await B('/api/term/ticket?container=abc')).status, 200, 'shells inside containers are allowed with full control');
    const tb = JSON.parse((await B('/api/term/ticket')).body).ticket, wb = await wsOpen(b.port, tb, sb.cookie);
    assert.ok(wb, 'one terminal opens');
    assert.equal((await B('/api/term/ticket')).status, 429, 'DESKROOM_MAX_TERMINALS caps open terminals');
    wb.close();
    b.kill(); await new Promise(ok => b.on('exit', ok)); kids.length = 0;
    b = await start({ HOME: homeB, DESKROOM_MODE: 'standard', DESKROOM_DRIVES: `C:Home:${homeB}` });
    assert.equal((await req(b.port, '/api/sys', { cookie: sb.cookie })).status, 200, 'a restart keeps you signed in');
    // here Deskroom's settings lie inside drive C:, as with the service file: a stolen session must not reach the 2FA key or plant a sign-in
    for (const [p, method] of [['/api/fs/read?path=/C/.config/deskroom/2fa'], ['/api/fs/readdir?path=/C/.config/deskroom'], ['/api/fs/write?path=/C/.config/deskroom/sessions.json&overwrite=1', 'PUT'],
      ['/api/fs/copy?from=/C/.config&to=/C/cfg', 'POST'], ['/api/fs/rename?from=/C/.config&to=/C/cfg', 'POST'], ['/api/fs/delete?path=/C/.config', 'POST']]) {
      const r = await req(b.port, p, { cookie: sb.cookie, method, body: method === 'PUT' ? 'x' : undefined });
      assert.equal(r.status, 403, `settings out of reach: ${p}`); assert.match(r.body, /leaves it alone/);
    }
    assert.equal((await req(b.port, '/api/fs/readdir?path=/C/.config', { cookie: sb.cookie })).status, 200, 'the folder around them still opens');
    assert.equal(fs.readFileSync(keyFile, 'utf8').split('\n')[0], key32, 'the key is untouched'); assert.ok(!fs.existsSync(path.join(homeB, 'cfg')), 'and nothing was copied or moved');

    // a third server, in safe mode (no terminal, no Docker) but with changes allowed, no two-factor codes, and only 127.0.0.8–15 may connect
    // its drives sit inside each other: C: (read-only) holds D:, and D: holds E: (read-only)
    const homeC = path.join(tmp, 'homeC'), pics = path.join(homeC, 'desk/pics'); fs.mkdirSync(pics, { recursive: true }); fs.writeFileSync(path.join(pics, 'p.jpg'), 'p');
    const c = await start({ HOME: homeC, DESKROOM_READONLY: '0', DESKROOM_2FA: '0', DESKROOM_ALLOW: '127.0.0.8/29', DESKROOM_DRIVES: `C:Home:${homeC}:ro,D:Desk:${homeC}/desk,E:Pics:${pics}:ro` });
    assert.equal((await req(c.port, '/login.html')).status, 403, 'an address not on DESKROOM_ALLOW gets nothing');
    assert.equal((await req(c.port, '/login.html', { from: '127.0.0.8' })).status, 200, 'an allowed one gets the sign-in page');
    const sc = await login(c.port, PW, undefined, '127.0.0.8');
    assert.equal(sc.status, 200);
    const C = (p, o = {}) => req(c.port, p, { cookie: sc.cookie, from: '127.0.0.8', ...o });
    assert.deepEqual(JSON.parse((await C('/api/sys')).body).features, { mode: 'safe', terminal: false, docker: 'off', twoFactor: false, allow: 'list' });
    assert.equal((await C('/api/term/ticket')).status, 403, 'terminal off');
    assert.equal((await C('/api/docker/containers')).status, 403, 'Docker off');
    assert.equal((await C('/api/sys', { from: '127.0.0.1' })).status, 403, 'a session cookie from elsewhere doesn’t get past the allow-list');
    // drives inside each other: the drive nearest to the file decides
    assert.equal((await C('/api/fs/write?path=/D/a.txt', { method: 'PUT', body: 'a' })).status, 200, 'a writable drive inside a read-only one stays writable');
    assert.equal((await C('/api/fs/write?path=/C/c.txt', { method: 'PUT', body: 'c' })).status, 403);
    const via = await C('/api/fs/write?path=/D/pics/b.txt', { method: 'PUT', body: 'b' });
    assert.equal(via.status, 403); assert.equal(via.body, 'Pics (E:) is read-only.', 'a read-only drive can’t be changed through another drive');
    assert.equal((await C('/api/fs/rename?from=/D/pics/p.jpg&to=/D/p.jpg', { method: 'POST' })).status, 403, 'nor emptied through it');
    assert.deepEqual(fs.readdirSync(pics), ['p.jpg'], 'nothing changed there');
    // 30 wrong guesses from anywhere in 15 minutes lock every sign-in; sessions keep working
    await Promise.all([9, 10, 11, 12, 13, 14].flatMap(n => [1, 2, 3, 4, 5].map(() => login(c.port, 'wrong guess no. y', undefined, `127.0.0.${n}`))));
    assert.equal((await login(c.port, PW, undefined, '127.0.0.15')).status, 429, 'a fresh address is locked out too');
    assert.equal((await C('/api/sys')).status, 200, 'signed-in devices keep working');
    assert.equal(fs.statSync(path.join(homeC, '.config/deskroom/lockout.json')).mode & 0o777, 0o600, 'the lockout is kept in a private file');
    c.kill(); await new Promise(ok => c.on('exit', ok));
    // started again in plain safe mode: every drive read-only (a ":ro" drive too, which used to stop the start), two-factor codes on
    const c2 = await start({ HOME: homeC, DESKROOM_ALLOW: '127.0.0.8/29', DESKROOM_DRIVES: `C:Home:${homeC}:ro` });
    assert.equal((await req(c2.port, '/api/sys', { cookie: sc.cookie, from: '127.0.0.8' })).status, 401, 'turning two-factor codes on ends the sessions made without one');
    assert.equal((await login(c2.port, PW, undefined, '127.0.0.15')).status, 429, 'a restart doesn’t lift the lock');
    const keyC = fs.readFileSync(path.join(homeC, '.config/deskroom/2fa'), 'utf8').split('\n')[0];
    const knownC = await req(c2.port, '/api/login', { method: 'POST', from: '127.0.0.15', cookie: sc.device, body: JSON.stringify({ password: PW, code: server.totp(server.fromB32(keyC), Math.floor(Date.now() / 30000)) }) });
    assert.equal(knownC.status, 200, 'a browser that signed in before gets past a lock strangers set off, also after a restart');
    const wrongC = () => req(c2.port, '/api/login', { method: 'POST', from: '127.0.0.15', cookie: sc.device, body: JSON.stringify({ password: 'wrong guess no. z' }) });
    assert.deepEqual(await Promise.all([1, 2, 3, 4, 5].map(wrongC)).then(r => r.map(x => x.status)), [401, 401, 401, 401, 401]);
    assert.equal((await wrongC()).status, 429, 'after 5 wrong tries of its own, it is a stranger again');
    const roC = await req(c2.port, '/api/fs/write?path=/C/x.txt', { method: 'PUT', body: 'x', cookie: knownC.cookie, from: '127.0.0.15' });
    assert.equal(roC.body, 'Home (C:) is read-only.', 'a drive marked :ro says so, without blaming safe mode');

    // a server started with nothing set: safe mode, two-factor codes, private networks only, and a folder of its own instead of the whole home
    const homeE = path.join(tmp, 'homeE'); fs.mkdirSync(homeE);
    const e = await start({ HOME: homeE });
    assert.equal((await login(e.port, PW)).status, 401, 'two-factor sign-in is on');
    const keyE = fs.readFileSync(path.join(homeE, '.config/deskroom/2fa'), 'utf8').split('\n')[0];
    const se = await login(e.port, PW, server.totp(server.fromB32(keyE), Math.floor(Date.now() / 30000)));
    assert.equal(se.status, 200);
    const E = (p, o = {}) => req(e.port, p, { cookie: se.cookie, ...o }), sysE = JSON.parse((await E('/api/sys')).body);
    assert.deepEqual(sysE.features, { mode: 'safe', terminal: false, docker: 'off', twoFactor: true, allow: 'private' }, 'safe mode: no terminal, no Docker app');
    assert.deepEqual(sysE.drives.map(d => [d.id, d.label, d.path, d.ro]), [['C', 'Files', path.join(fs.realpathSync(homeE), 'Deskroom'), true]], 'one read-only drive: ~/Deskroom');
    assert.deepEqual(JSON.parse((await E('/api/fs/readdir?path=/C')).body).map(i => i.name), ['Desktop'], 'with a desktop folder to show');
    const roE = await E('/api/fs/write?path=/C/Desktop/x.txt', { method: 'PUT', body: 'x' });
    assert.equal(roE.status, 403); assert.match(roE.body, /safe mode: start it with DESKROOM_MODE=standard/, 'the refusal says how to change files');
    assert.equal((await E('/api/term/ticket')).status, 403); assert.equal((await E('/api/docker/containers')).status, 403);

    // settings that would be unsafe refuse to start
    const short = spawnSync(process.execPath, ['server.js'], { cwd: __dirname, env: { PATH: process.env.PATH, HOME: homeC, DESKROOM_PASSWORD: 'short', PORT: '0' }, encoding: 'utf8', timeout: 10000 });
    assert.notEqual(short.status, 0); assert.match(short.stderr, /at least 12 characters/);
    const badMode = spawnSync(process.execPath, ['server.js'], { cwd: __dirname, env: { PATH: process.env.PATH, HOME: homeC, DESKROOM_PASSWORD: PW, DESKROOM_MODE: 'constructor', PORT: '0' }, encoding: 'utf8', timeout: 10000 });
    assert.notEqual(badMode.status, 0); assert.match(badMode.stderr, /DESKROOM_MODE must be safe, standard or admin/, 'an unknown mode stops the start');
    const homeD = path.join(tmp, 'homeD'); fs.mkdirSync(path.join(homeD, '.config/deskroom'), { recursive: true }); fs.writeFileSync(path.join(homeD, '.config/deskroom/2fa'), '\n');
    const damaged = spawnSync(process.execPath, ['server.js'], { cwd: __dirname, env: { PATH: process.env.PATH, HOME: homeD, DESKROOM_PASSWORD: PW, DESKROOM_2FA: '1', PORT: '0' }, encoding: 'utf8', timeout: 10000 });
    assert.notEqual(damaged.status, 0); assert.match(damaged.stderr, /two-factor key .* is damaged/, 'a damaged 2FA key stops the start: its codes would be anyone’s');
    // wm.js builds these class names from parts ('l-' + …, 'rz-' + …), so nothing names them in full and their styles are easy to lose
    const css = fs.readFileSync(path.join(__dirname, 'public/style.css'), 'utf8');
    for (const c of ['l-close', 'l-min', 'l-zoom', 'rz-n', 'rz-s', 'rz-e', 'rz-w', 'rz-ne', 'rz-nw', 'rz-se', 'rz-sw']) assert.match(css, new RegExp(`\\.${c}[ ,][^{]*\\{`), `style.css has a rule for .${c}`);
    log('all deskroom checks passed');
  } finally {
    for (const k of kids) k.kill();
    server.close(); server.closeAllConnections(); fakeSock.close(); fakeTcp.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
