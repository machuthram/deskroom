// Self-check: node test.js  (runs the API against a throwaway root, never your real files)
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deskroom-'));
const root = path.join(tmp, 'root'), data = path.join(tmp, 'data'), outside = path.join(tmp, 'outside');
fs.mkdirSync(root); fs.mkdirSync(data); fs.mkdirSync(outside);
fs.writeFileSync(path.join(outside, 'secret'), 'nope');
fs.symlinkSync(outside, path.join(root, 'escape'));
Object.assign(process.env, { DESKROOM_DRIVES: `C:System:${root},D:Data:${data}`, DESKROOM_DESKTOP: '/D/Desktop', DESKROOM_PASSWORD: 'pw' });
const server = require('./server');

server.listen(0, '127.0.0.1', async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  const auth = 'Basic ' + Buffer.from('me:pw').toString('base64');
  const call = (p, method = 'GET', body, extra = {}) => fetch(base + p, { method, body, headers: { authorization: auth, 'x-deskroom': '1', ...extra } });
  try {
    assert.equal((await fetch(base + '/api/sys')).status, 401, 'no password → 401');
    assert.equal((await fetch(base + '/', { headers: { authorization: 'Basic ' + Buffer.from('me:bad').toString('base64') } })).status, 401);
    assert.equal((await call('/')).status, 200, 'serves the desktop page');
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
    assert.equal((await call('/', 'GET', undefined, { 'if-modified-since': page.headers.get('last-modified') })).status, 304);
    assert.equal((await call('/../server.js')).status, 404, 'cannot escape public/');
    // big JSON replies are gzipped
    for (let i = 0; i < 400; i++) fs.writeFileSync(path.join(data, `bulk-file-${i}.txt`), '');
    const big = await fetch(base + '/api/fs/readdir?path=/D', { headers: { authorization: auth, 'x-deskroom': '1', 'accept-encoding': 'gzip' } });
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
      const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/api/term?ticket=${ticket}`);
      let text = '';
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => ws.send(new TextEncoder().encode('echo "sum=$((40+2)) cols=$(tput cols) dir=$(basename "$PWD") pw=${DESKROOM_PASSWORD:-none}"; exit\r'));
      ws.onmessage = e => (text += new TextDecoder().decode(e.data));
      ws.onclose = () => ok(text);
      ws.onerror = no;
      setTimeout(() => no(new Error('terminal timeout: ' + text)), 10000);
    });
    assert.match(out, /sum=42 cols=100 dir=Desktop pw=none/, 'shell runs, sized, in the folder, without Deskroom secrets');
    const reuse = await new Promise(ok => { const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/api/term?ticket=${ticket}`); ws.onerror = () => ok('rejected'); ws.onopen = () => ok('opened'); });
    assert.equal(reuse, 'rejected', 'tickets work once');

    // audit fixes
    fs.writeFileSync(path.join(data, 'locked.png'), 'x'.repeat(10)); fs.chmodSync(path.join(data, 'locked.png'), 0);
    if (process.getuid() !== 0) {
      assert.equal((await call('/api/fs/read?path=/D/locked.png')).status, 403, 'an unreadable file is a 403…');
      assert.equal((await call('/api/sys')).status, 200, '…and the server is still up');
    }
    fs.chmodSync(path.join(data, 'locked.png'), 0o644);
    fs.writeFileSync(path.join(data, 'precious.txt'), 'keep me');
    await new Promise(done => { // an overwrite that breaks off half-way leaves the original whole and no leftovers
      const r = require('http').request(base + '/api/fs/write?path=/D/precious.txt&overwrite=1', { method: 'PUT', headers: { authorization: auth, 'x-deskroom': '1', 'content-length': 1000000 } });
      r.on('error', () => {}); r.write('X'.repeat(50000)); setTimeout(() => { r.destroy(); setTimeout(done, 300); }, 200);
    });
    assert.equal(fs.readFileSync(path.join(data, 'precious.txt'), 'utf8'), 'keep me', 'interrupted save keeps the file');
    assert.ok(!fs.readdirSync(data).some(n => n.includes('deskroom-part')), 'no partial file left behind');
    assert.equal((await call('/api/fs/write?path=/D/precious.txt&overwrite=1', 'PUT', 'new text')).status, 200);
    assert.equal(fs.readFileSync(path.join(data, 'precious.txt'), 'utf8'), 'new text');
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
    const sys = await (await call('/api/sys')).json();
    assert.deepEqual(sys.drives.map(d => [d.id, d.trash]), [['C', '/C/.deskroom-trash'], ['D', '/D/.deskroom-trash']]);
    assert.equal(sys.desktop, '/D/Desktop'); assert.ok(sys.hostname && sys.totalmem > 0);
    console.log('all deskroom checks passed');
  } finally {
    server.close(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});
