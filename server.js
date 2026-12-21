// Deskroom: a web desktop whose desktop and file explorer are this server's real filesystem.
// No dependencies. Run: DESKROOM_PASSWORD=secret node server.js
const http = require('http'), fs = require('fs'), fsp = fs.promises, path = require('path'), os = require('os'), crypto = require('crypto');
const { pipeline } = require('stream/promises');
const { execFile, spawn } = require('child_process');

// Drives, shown as "This PC": DESKROOM_DRIVES="C:Home:/home/me,D:Data:/srv/data" (letter:label:path).
// Client paths look like /D/Documents/x.txt; "/" is This PC, which lists the drives.
const DRIVES = (process.env.DESKROOM_DRIVES || `C:System:${process.env.DESKROOM_ROOT || os.homedir()}`).split(',').map(spec => {
  const [id, label, ...rest] = spec.trim().split(':');
  if (!/^[A-Z]$/.test(id) || !rest.length) throw new Error(`bad DESKROOM_DRIVES entry: ${spec}`);
  const root = fs.realpathSync(rest.join(':'));
  let trash = path.join(root, '.deskroom-trash'); // one per drive, so deleting never copies data onto another disk
  try { fs.mkdirSync(trash, { recursive: true }); trash = fs.realpathSync(trash); } catch { trash = null; } // not writable: no deleting there
  return { id, label, root, trash };
});
const DESKTOP = process.env.DESKROOM_DESKTOP || `/${DRIVES[0].id}/Desktop`;
const driveFor = p => DRIVES.find(d => d.id === /^\/([^/]*)/.exec(path.posix.normalize('/' + (p || '')))[1]);
const usage = root => fsp.statfs(root).then(s => ({ total: s.blocks * s.bsize, free: s.bavail * s.bsize }), () => ({ total: 0, free: 0 }));
const HOST = process.env.HOST || '127.0.0.1', PORT = +(process.env.PORT || 8080);
// no DESKROOM_PASSWORD: the first start makes one and keeps it (readable only by you), so it survives restarts
const PASS_FILE = path.join(os.homedir(), '.config', 'deskroom', 'password');
const PASS = process.env.DESKROOM_PASSWORD || (() => {
  try { return fs.readFileSync(PASS_FILE, 'utf8').trim(); } catch {}
  const p = crypto.randomBytes(12).toString('base64url');
  fs.mkdirSync(path.dirname(PASS_FILE), { recursive: true, mode: 0o700 }); fs.writeFileSync(PASS_FILE, p + '\n', { mode: 0o600, flag: 'wx' });
  return p;
})();
const PUB = path.join(__dirname, 'public');

const MIME = { apk: 'application/vnd.android.package-archive', html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', ico: 'image/x-icon', bmp: 'image/bmp', wasm: 'application/wasm', webmanifest: 'application/manifest+json', mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac', pdf: 'application/pdf', otf: 'font/otf', ttf: 'font/ttf', woff: 'font/woff', woff2: 'font/woff2', json: 'application/json', mjs: 'text/javascript', txt: 'text/plain; charset=utf-8' };

const fail = (status, msg) => Object.assign(new Error(msg), { status });
const inside = (p, dir) => p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);

// Client paths are /<drive letter>/…; realpath stops symlinks escaping the drive.
// mode: 'follow' (read through links), 'create' (new or overwritten path), 'link' (rename/delete the entry itself).
async function resolve(p, mode = 'follow') {
  const [, id, rest] = /^\/([^/]*)(.*)$/.exec(path.posix.normalize('/' + (p || '')));
  const d = driveFor(p);
  if (!d) throw fail(id ? 404 : 400, id ? `there is no drive ${id}:` : 'open a drive first');
  const abs = path.join(d.root, rest);
  let real;
  if (mode === 'follow') real = await fsp.realpath(abs);
  else {
    real = path.join(await fsp.realpath(path.dirname(abs)), path.basename(abs));
    const st = await fsp.lstat(real).catch(() => null);
    if (mode === 'link' && !st) throw fail(404, 'not found');
    if (mode === 'create' && st?.isSymbolicLink()) real = await fsp.realpath(real); // dangling link throws ENOENT
  }
  if (!inside(real, d.root)) throw fail(403, 'outside the drive');
  return real;
}

function authed(req) {
  const [type, b64] = (req.headers.authorization || '').split(' ');
  if (type !== 'Basic' || !b64) return false;
  const a = Buffer.from(Buffer.from(b64, 'base64').toString().split(':').slice(1).join(':')), b = Buffer.from(PASS);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const json = (res, data) => { // big replies (a 10,000-file folder is ~700 KB) go gzipped: ~10× less to send to a phone
  const body = JSON.stringify(data), gz = body.length > 16384 && /\bgzip\b/.test(res.req?.headers['accept-encoding'] || '');
  res.writeHead(200, { 'Content-Type': 'application/json', ...(gz && { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' }) });
  res.end(gz ? require('zlib').gzipSync(body, { level: 4 }) : body);
};

async function sendFile(req, res, f, size, extra = {}) {
  const e = path.extname(f).slice(1).toLowerCase();
  const h = { 'Content-Type': MIME[e] || 'text/plain; charset=utf-8', 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff', ...extra };
  let start = 0, end = size - 1, code = 200;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && size) { // range requests let the video player seek
    start = m[1] ? +m[1] : Math.max(0, size - +m[2]);
    if (m[1] && m[2]) end = Math.min(+m[2], end);
    if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
    code = 206; h['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  h['Content-Length'] = size ? end - start + 1 : 0;
  if (!size || req.method === 'HEAD') { res.writeHead(code, h); return res.end(); }
  const fh = await fsp.open(f, 'r'); // EACCES / ENOENT surface here, before any header is sent
  res.writeHead(code, h);
  fh.createReadStream({ start, end }).on('error', () => res.destroy()).pipe(res);
}

// accident guard: system-owned things (docker, tailscale…) are never moved or deleted from here
async function mustOwn(f) {
  if ((await fsp.lstat(f)).uid !== process.getuid()) throw fail(403, `"${path.basename(f)}" belongs to the system, so Deskroom won't move or delete it`);
}

const CP = { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true }; // never overwrites
const THUMBS = path.join(os.homedir(), '.cache', 'deskroom-thumbs'); // shortcut: never pruned; a few KB per picture
let thumbsBusy = 0; const thumbQueue = [];
async function thumbSlot(fn) { // at most 3 ffmpeg at once, however many pictures a folder holds
  while (thumbsBusy >= 3) await new Promise(r => thumbQueue.push(r));
  thumbsBusy++;
  try { return await fn(); } finally { thumbsBusy--; thumbQueue.shift()?.(); }
}

// each trash keeps .index.json: entry name → the client path it came from, for Put Back
const trashIndex = (trash, change) => {
  const file = path.join(trash, '.index.json');
  let idx = {};
  try { idx = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  if (change) { change(idx); fs.writeFileSync(file, JSON.stringify(idx)); }
  return idx;
};
const trashTaken = new Set(); // names being moved right now, so two at once never share one
async function moveToTrash(f, trash, from) {
  let t = Date.now(), name;
  while (trashTaken.has((name = `${t}-${path.basename(f)}`)) || fs.existsSync(path.join(trash, name))) t++;
  trashTaken.add(name);
  const dest = path.join(trash, name);
  try {
    try { await fsp.rename(f, dest); } catch (e) {
      if (e.code !== 'EXDEV') throw e;
      await fsp.cp(f, dest, CP); // different disk: copy first, delete only after the copy succeeded
      await fsp.rm(f, { recursive: true });
    }
    trashIndex(trash, idx => (idx[name] = from));
  } finally { trashTaken.delete(name); }
}
const trashName = n => n.replace(/^\d{13}-/, ''); // "1700000000000-report.pdf" → "report.pdf"

// Search: breadth-first name search over the drives, shallow matches first, time-boxed.
// Reads 32 folders at once (like fd): a whole 115,000-item drive takes ~1 s instead of ~5 s one folder at a time.
const SKIP = new Set(['node_modules', '__pycache__', 'site-packages', 'venv', 'dist', 'build', 'target', 'vendor']);
function search(q, limit = 40, budgetMs = 900) {
  const needle = q.toLowerCase(), out = [], queue = DRIVES.map(d => ({ real: d.root, client: '/' + d.id, depth: 0 })), t0 = Date.now();
  let seen = 0, busy = 0;
  return new Promise(done => {
    const finish = () => done(out.sort((a, b) => a.depth - b.depth).slice(0, limit).map(({ depth, ...r }) => r));
    const pump = () => {
      const stop = out.length >= limit || Date.now() - t0 >= budgetMs || seen >= 300000;
      while (!stop && busy < 32 && queue.length) {
        const { real, client, depth } = queue[0];
        if (depth > 0 && out.length >= 12 && out.every(r => r.depth < depth)) { queue.length = 0; break; } // enough shallow hits: deeper ones rarely matter
        queue.shift(); busy++;
        fsp.readdir(real, { withFileTypes: true }).then(ents => {
          for (const e of ents) {
            seen++;
            if (e.name.startsWith('.') || SKIP.has(e.name) || e.name.endsWith('.pyc')) continue;
            const c = `${client}/${e.name}`;
            if (e.name.toLowerCase().includes(needle)) out.push({ name: e.name, path: c, dir: e.isDirectory(), depth });
            if (e.isDirectory()) queue.push({ real: path.join(real, e.name), client: c, depth: depth + 1 }); // symlinks aren't followed
          }
        }, () => {}).finally(() => { busy--; pump(); });
      }
      if (!busy) finish();
    };
    pump();
  });
}

/* ---------- Docker: the engine's own API on its Unix socket (the service runs in the docker group) ---------- */
const DOCKER_SOCK = process.env.DOCKER_SOCK || '/var/run/docker.sock';
function docker(method, p, raw, timeout = 20000, body) {
  return new Promise((ok, no) => {
    const r = http.request({ socketPath: DOCKER_SOCK, path: p, method, headers: { Host: 'docker', ...(body && { 'Content-Type': 'application/json' }) } }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        if (res.statusCode >= 400) { let m = buf.toString(); try { m = JSON.parse(m).message; } catch {} return no(fail(res.statusCode === 404 ? 404 : 502, m)); }
        ok(raw ? buf : buf.length ? JSON.parse(buf) : null);
      });
    });
    r.on('error', e => no(fail(503, e.code === 'EACCES' ? 'Deskroom isn’t allowed to talk to Docker' : e.code === 'ENOENT' ? 'Docker isn’t running' : e.message)));
    r.setTimeout(timeout, () => r.destroy(new Error('Docker didn’t answer')));
    r.end(body ? JSON.stringify(body) : undefined);
  });
}
// logs arrive multiplexed (8-byte header: stream, 0, 0, 0, length) unless the container has a TTY
function demux(buf) {
  if (buf.length < 8 || buf[0] > 2 || buf[1] || buf[2] || buf[3]) return buf.toString();
  let out = '', i = 0;
  while (i + 8 <= buf.length) { const n = buf.readUInt32BE(i + 4); out += buf.subarray(i + 8, i + 8 + n).toString(); i += 8 + n; }
  return out;
}
const CID = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/; // container ids and names; anything else never reaches the socket
const cid = q => { const id = q('id') || ''; if (!CID.test(id)) throw fail(400, 'bad container id'); return id; };
const sum = (list, f) => (list || []).reduce((t, x) => t + (f(x) > 0 ? f(x) : 0), 0);
let statsCache = { at: 0, data: null }, dfCache = { at: 0, df: null };
async function dockerStats() { // CPU% needs two samples, so each container answers in about a second; cached briefly
  if (Date.now() - statsCache.at < 2500 && statsCache.data) return statsCache.data;
  const running = (await docker('GET', '/containers/json')).map(c => c.Id);
  const out = {};
  await Promise.all(running.map(async id => {
    const s = await docker('GET', `/containers/${id}/stats?stream=false`).catch(() => null);
    if (!s?.cpu_stats) return;
    const c = s.cpu_stats, pc = s.precpu_stats || {}, d = c.cpu_usage.total_usage - (pc.cpu_usage?.total_usage || 0), sd = c.system_cpu_usage - (pc.system_cpu_usage || 0);
    const m = s.memory_stats || {}, cache = m.stats?.inactive_file ?? m.stats?.cache ?? 0, nets = Object.values(s.networks || {}), blk = s.blkio_stats?.io_service_bytes_recursive || [];
    out[id] = {
      cpu: sd > 0 && d > 0 ? (d / sd) * (c.online_cpus || 1) * 100 : 0, mem: Math.max(0, (m.usage || 0) - cache), memLimit: m.limit || 0,
      rx: sum(nets, n => n.rx_bytes), tx: sum(nets, n => n.tx_bytes), read: sum(blk.filter(b => /read/i.test(b.op)), b => b.value), write: sum(blk.filter(b => /write/i.test(b.op)), b => b.value), pids: s.pids_stats?.current || 0,
    };
  }));
  statsCache = { at: Date.now(), data: out };
  return out;
}

/* ---------- small helpers ---------- */
const run = (cmd, args, timeout = 30000) => new Promise((ok, no) => execFile(cmd, args, { timeout, maxBuffer: 16 << 20 }, (e, out, err) => (e ? no(Object.assign(new Error((err || e.message).trim().split('\n').slice(-3).join(' ')), { stderr: err })) : ok(out))));
const SERVER_APPS = path.join(__dirname, 'server-apps.json'); // your own services, as links: [{ id, name, icon, url }]

/* ---------- Terminal: pty.py behind a WebSocket ---------- */
// A WebSocket can't carry the page's Basic auth, so the page first fetches a one-time ticket (same-origin only).
const tickets = new Map();
function wsFrame(data, op = 2) {
  const n = data.length;
  const head = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x80 | op, 127]), (b => (b.writeBigUInt64BE(BigInt(n)), b))(Buffer.alloc(8))]);
  return Buffer.concat([head, data]);
}
function wsRead(socket, onMessage, onClose) { // client frames are masked; ping → pong; close → onClose
  let buf = Buffer.alloc(0);
  socket.on('data', d => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 2) {
      const op = buf[0] & 15, masked = buf[1] & 128;
      if (!masked || (buf[0] & 0x70) || !(buf[0] & 0x80) || op === 0 || (op > 2 && op < 8) || op > 10) return socket.destroy();
      let len = buf[1] & 127, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (len > 1 << 20) return socket.destroy(); // nothing legitimate is that big
      if (buf.length < off + (masked ? 4 : 0) + len) return;
      const mask = masked && buf.subarray(off, off + 4), data = Buffer.from(buf.subarray(off + (masked ? 4 : 0), off + (masked ? 4 : 0) + len));
      if (mask) for (let i = 0; i < len; i++) data[i] ^= mask[i & 3];
      buf = buf.subarray(off + (masked ? 4 : 0) + len);
      if (op === 8) return onClose();
      if (op === 9) socket.write(wsFrame(data, 10));
      else if (op <= 2) onMessage(data, op);
    }
  });
}
function terminal(socket, { cwd, cols, rows, container }) {
  // the shell must not inherit Deskroom's own settings (its password among them)
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(HOME|USER|LOGNAME|SHELL|PATH|LANG|LANGUAGE|TZ|LC_\w+|XDG_RUNTIME_DIR)$/.test(k)));
  if (cwd) env.DESKROOM_TERM_CWD = cwd;
  if (container) env.DESKROOM_TERM_CMD = `exec docker exec -it ${container} sh -c 'command -v bash >/dev/null && exec bash || exec sh'`; // full hex id, checked
  const p = spawn('python3', ['-I', path.join(__dirname, 'pty.py'), String(cols), String(rows)], { env, stdio: ['pipe', 'pipe', 'inherit', 'pipe'] });
  const send = b => !socket.destroyed && socket.write(b);
  p.stdout.on('data', d => { if (!send(wsFrame(d)) && !socket.destroyed) p.stdout.pause(); });
  socket.on('drain', () => p.stdout.resume());
  p.on('exit', () => { send(wsFrame(Buffer.alloc(0), 8)); socket.end(); });
  let stopped = false;
  const stop = () => { // EOF makes pty.py hang up the shell and its jobs; force it if that stalls
    if (stopped) return;
    stopped = true;
    p.stdin.end();
    setTimeout(() => p.exitCode === null && p.kill('SIGKILL'), 3000).unref();
  };
  socket.on('close', stop); socket.on('error', stop);
  p.stdin.on('error', () => {}); p.stdio[3].on('error', () => {});
  wsRead(socket, (data, op) => {
    if (op !== 1) return p.stdin.write(data); // keystrokes
    try { const m = JSON.parse(data); if (Array.isArray(m.resize)) p.stdio[3].write(`${m.resize[0] | 0} ${m.resize[1] | 0}\n`); } catch {}
  }, () => { socket.end(wsFrame(Buffer.alloc(0), 8)); stop(); });
}

async function api(req, res, u) {
  const q = k => u.searchParams.get(k);
  const want = m => { if (req.method !== m) throw fail(405, `use ${m}`); };
  switch (u.pathname) {
    case '/api/fs/readdir': {
      if (q('path') === '/Trash') // every drive's trash in one list, under the names things had before
        return json(res, (await Promise.all(DRIVES.filter(d => d.trash).map(async d => {
          const idx = trashIndex(d.trash), ents = await fsp.readdir(d.trash, { withFileTypes: true }).catch(() => []);
          return Promise.all(ents.filter(e => e.name !== '.index.json').map(async e => {
            const st = await fsp.lstat(path.join(d.trash, e.name)).catch(() => null);
            return { name: trashName(e.name), path: `/${d.id}/.deskroom-trash/${e.name}`, dir: !!st?.isDirectory(), size: st?.size ?? 0, mtime: st?.mtimeMs ?? 0, from: idx[e.name] || null };
          }));
        }))).flat());
      if (path.posix.normalize('/' + (q('path') || '')) === '/') // This PC
        return json(res, await Promise.all(DRIVES.map(async d => ({ name: d.id, dir: true, size: 0, mtime: 0, drive: { label: d.label, ...(await usage(d.root)) } }))));
      const dir = await resolve(q('path')), dd = driveFor(q('path'));
      if (dd.trash && dir === dd.trash) throw fail(400, 'open the Trash from the Dock or the sidebar');
      const ents = (await fsp.readdir(dir, { withFileTypes: true })).filter(e => !(dd.trash && path.join(dir, e.name) === dd.trash) && !e.name.includes('.deskroom-part-'));
      return json(res, await Promise.all(ents.map(async e => {
        const full = path.join(dir, e.name), st = await fsp.stat(full).catch(() => null); // broken symlinks still list
        const isDir = st ? st.isDirectory() : e.isDirectory();
        // folders we can't open (docker, lost+found…) are treated like hidden files
        const locked = (isDir && (await fsp.access(full, fs.constants.R_OK | fs.constants.X_OK).then(() => false, () => true)))
          || (e.isSymbolicLink() && st && !inside(await fsp.realpath(full).catch(() => ''), dd.root)); // a link out of the drive can't be opened: hidden like locked folders
        return { name: e.name, dir: isDir, size: st?.size ?? 0, mtime: st?.mtimeMs ?? 0, ...(locked && { locked }) };
      })));
    }
    case '/api/fs/stat': {
      const st = await fsp.stat(await resolve(q('path')));
      return json(res, { dir: st.isDirectory(), size: st.size, mtime: st.mtimeMs });
    }
    case '/api/fs/read': {
      const f = await resolve(q('path')), st = await fsp.stat(f);
      if (st.isDirectory()) throw fail(400, 'is a directory');
      const extra = { 'Content-Security-Policy': 'sandbox' }; // a served .html/.svg can't script this origin
      if (f.endsWith('.pdf')) delete extra['Content-Security-Policy']; // Chrome's PDF viewer refuses sandboxed docs
      if (q('dl')) extra['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(f))}`;
      return await sendFile(req, res, f, st.size, extra);
    }
    case '/api/fs/thumb': { // icon-view previews: a small cached JPEG (ffmpeg), or the original when it's already small
      const f = await resolve(q('path')), st = await fsp.stat(f);
      const original = () => sendFile(req, res, f, st.size, { 'Content-Security-Policy': 'sandbox', 'Cache-Control': 'private, max-age=300' });
      if (st.isDirectory()) throw fail(400, 'is a directory');
      if (st.size < 150e3 || /\.(svg|gif|ico)$/i.test(f)) return await original();
      const out = path.join(THUMBS, crypto.createHash('sha1').update(`${f}:${st.mtimeMs}:${st.size}`).digest('hex') + '.jpg');
      if (!fs.existsSync(out)) await thumbSlot(async () => {
        fs.mkdirSync(THUMBS, { recursive: true });
        await run('ffmpeg', ['-v', 'error', '-i', f, '-vf', "scale='min(320,iw)':-2", '-frames:v', '1', '-q:v', '5', '-y', out + '.part.jpg'], 30000);
        await fsp.rename(out + '.part.jpg', out);
      }).catch(() => fsp.rm(out + '.part.jpg', { force: true }));
      if (!fs.existsSync(out)) return await original();
      return await sendFile(req, res, out, (await fsp.stat(out)).size, { 'Cache-Control': 'private, max-age=86400' });
    }
    case '/api/fs/write': { // body = file bytes; refuses to clobber unless overwrite=1
      want('PUT');
      const f = await resolve(q('path'), 'create'), over = q('overwrite') === '1', d = driveFor(q('path'));
      if (d.trash && inside(f, d.trash)) throw fail(400, 'use Move to Trash for the Trash');
      const old = await fsp.stat(f).catch(() => null);
      if (old && !over) throw fail(409, 'already exists');
      const tmp = path.join(path.dirname(f), `.${path.basename(f)}.deskroom-part-${crypto.randomBytes(4).toString('hex')}`);
      try {
        await pipeline(req, fs.createWriteStream(tmp, { flags: 'wx', mode: old ? old.mode & 0o777 : 0o666 }));
        if (over) await fsp.rename(tmp, f); // the original stays whole until the new bytes have all arrived
        else await fsp.link(tmp, f).finally(() => fsp.rm(tmp, { force: true })); // EEXIST if someone got there first
      } catch (e) { await fsp.rm(tmp, { force: true }); throw e; }
      return json(res, { ok: true });
    }
    case '/api/fs/mkdir': {
      want('POST');
      const f = await resolve(q('path'), 'create'), d = driveFor(q('path'));
      if (d.trash && inside(f, d.trash)) throw fail(400, 'not inside the Trash');
      await fsp.mkdir(f).catch(async e => { if (!(e.code === 'EEXIST' && q('exist_ok') && (await fsp.stat(f)).isDirectory())) throw e; });
      return json(res, { ok: true });
    }
    case '/api/fs/rename': {
      want('POST');
      const from = await resolve(q('from'), 'link'), to = await resolve(q('to'), 'create'), df = driveFor(q('from')), dt = driveFor(q('to'));
      if (from === df.root) throw fail(400, 'cannot rename a drive');
      if (dt.trash && inside(to, dt.trash)) throw fail(400, 'Use Move to Trash, or Put Back, for the Trash');
      await mustOwn(from);
      if (inside(to, from)) throw fail(400, "can't move a folder into itself");
      if (await fsp.lstat(to).then(() => true, () => false)) throw fail(409, 'destination exists');
      try { await fsp.rename(from, to); } catch (e) { // also a move: across drives that means copy, then delete
        if (e.code !== 'EXDEV') throw e;
        await fsp.cp(from, to, CP);
        await fsp.rm(from, { recursive: true });
      }
      if (df.trash && path.dirname(from) === df.trash) trashIndex(df.trash, idx => delete idx[path.basename(from)]); // dragged out of the Trash
      return json(res, { ok: true });
    }
    case '/api/fs/copy': {
      want('POST');
      const from = await resolve(q('from')), to = await resolve(q('to'), 'create'), dt = driveFor(q('to'));
      if (dt.trash && inside(to, dt.trash)) throw fail(400, 'not inside the Trash');
      if (inside(to, from)) throw fail(400, "can't copy a folder into itself");
      if (await fsp.lstat(to).then(() => true, () => false)) throw fail(409, 'destination exists');
      await fsp.cp(from, to, CP);
      return json(res, { ok: true });
    }
    case '/api/fs/delete': { // moves to trash; only items already in the trash are deleted for good
      want('POST');
      const f = await resolve(q('path'), 'link'), d = driveFor(q('path'));
      if (f === d.root || f === d.trash) throw fail(400, 'cannot delete this folder');
      if (!d.trash) throw fail(400, `drive ${d.id}: has no trash, so Deskroom won't delete there`);
      await mustOwn(f);
      if (inside(f, d.trash)) { await fsp.rm(f, { recursive: true }); trashIndex(d.trash, idx => delete idx[path.basename(f)]); return json(res, { deleted: true }); }
      await moveToTrash(f, d.trash, path.posix.normalize('/' + q('path')));
      return json(res, { trashed: true });
    }
    case '/api/fs/putback': { // Trash → where it was deleted from
      want('POST');
      const f = await resolve(q('path'), 'link'), d = driveFor(q('path'));
      if (!d.trash || path.dirname(f) !== d.trash) throw fail(400, 'not in the trash');
      const from = trashIndex(d.trash)[path.basename(f)];
      if (!from) throw fail(404, "Deskroom doesn't know where this came from");
      let anc = path.posix.dirname(from), real; const missing = [];
      while (!(real = await resolve(anc).catch(e => { if (e.status === 403) throw e; return null; }))) { missing.unshift(path.posix.basename(anc)); anc = path.posix.dirname(anc); }
      for (const m of missing) { real = path.join(real, m); await fsp.mkdir(real).catch(e => { if (e.code !== 'EEXIST') throw e; }); } // the folder it came from is gone: make it again, like macOS
      const to = await resolve(from, 'create');
      if (await fsp.lstat(to).then(() => true, () => false)) throw fail(409, `something called "${path.basename(to)}" is already there`);
      try { await fsp.rename(f, to); } catch (e) { if (e.code !== 'EXDEV') throw e; await fsp.cp(f, to, CP); await fsp.rm(f, { recursive: true }); }
      trashIndex(d.trash, idx => delete idx[path.basename(f)]);
      return json(res, { ok: true, path: from });
    }
    case '/api/fs/empty-trash': {
      want('POST');
      let n = 0;
      for (const d of DRIVES.filter(x => x.trash)) {
        for (const e of await fsp.readdir(d.trash)) { await fsp.rm(path.join(d.trash, e), { recursive: true, force: true }); n++; }
      }
      return json(res, { deleted: n });
    }
    case '/api/fs/search':
      return json(res, (q('q') || '').trim().length < 2 ? [] : await search(q('q').trim()));
    case '/api/term/ticket': {
      const t = crypto.randomBytes(18).toString('base64url');
      let container = null; // a shell inside a running container: only its full id (from Docker itself) reaches the command
      if (q('container')) { const c = await docker('GET', `/containers/${cid(n => q('container'))}/json`); if (!c.State?.Running) throw fail(409, 'that container isn’t running'); container = c.Id; }
      tickets.set(t, { cwd: q('cwd') ? await resolve(q('cwd')).catch(() => null) : null, cols: Math.max(2, Math.min(500, Math.floor(+q('cols')) || 80)), rows: Math.max(2, Math.min(300, Math.floor(+q('rows')) || 24)), container });
      setTimeout(() => tickets.delete(t), 30000).unref();
      return json(res, { ticket: t });
    }
    case '/api/docker/overview': {
      if (Date.now() - dfCache.at > 30000 || q('fresh')) dfCache = { at: Date.now(), df: await docker('GET', '/system/df', false, 60000) };
      const [info, df] = [await docker('GET', '/info'), dfCache.df];
      return json(res, { name: info.Name, version: info.ServerVersion, os: info.OperatingSystem, arch: info.Architecture, cpus: info.NCPU, mem: info.MemTotal, root: info.DockerRootDir,
        running: info.ContainersRunning, paused: info.ContainersPaused, stopped: info.ContainersStopped, images: info.Images,
        disk: { images: df.LayersSize || sum(df.Images, i => i.Size), containers: sum(df.Containers, c => c.SizeRw), volumes: sum(df.Volumes, v => v.UsageData?.Size), cache: sum(df.BuildCache, b => b.Size) } });
    }
    case '/api/docker/containers':
      return json(res, (await docker('GET', '/containers/json?all=1')).map(c => ({ id: c.Id, name: (c.Names[0] || '').replace(/^\//, ''), image: c.Image, imageId: c.ImageID, state: c.State, status: c.Status, created: c.Created * 1000, ports: c.Ports, project: c.Labels?.['com.docker.compose.project'] || null, service: c.Labels?.['com.docker.compose.service'] || null })));
    case '/api/docker/stats':
      return json(res, await dockerStats());
    case '/api/docker/inspect': {
      const c = await docker('GET', `/containers/${cid(q)}/json`);
      return json(res, { id: c.Id, name: c.Name.replace(/^\//, ''), image: c.Config.Image, created: c.Created, state: c.State, restart: c.HostConfig.RestartPolicy?.Name || 'no', hostname: c.Config.Hostname,
        cmd: [...(c.Config.Entrypoint || []), ...(c.Config.Cmd || [])].join(' '), env: c.Config.Env || [], ports: c.NetworkSettings.Ports || {},
        mounts: (c.Mounts || []).map(m => ({ type: m.Type, source: m.Source || m.Name, target: m.Destination, rw: m.RW })),
        networks: Object.entries(c.NetworkSettings.Networks || {}).map(([n, v]) => ({ name: n, ip: v.IPAddress })), labels: c.Config.Labels || {} });
    }
    case '/api/docker/logs': {
      const raw = await docker('GET', `/containers/${cid(q)}/logs?stdout=1&stderr=1&tail=${Math.min(5000, +q('tail') || 500)}`, true);
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(demux(raw));
    }
    case '/api/docker/action': { // start, stop, restart, pause, unpause — nothing that deletes
      want('POST');
      const op = q('op');
      if (!['start', 'stop', 'restart', 'pause', 'unpause'].includes(op)) throw fail(400, 'unknown action');
      await docker('POST', `/containers/${cid(q)}/${op}${op === 'stop' || op === 'restart' ? '?t=10' : ''}`);
      statsCache.at = 0;
      return json(res, { ok: true });
    }
    case '/api/docker/images': {
      const [imgs, cs] = await Promise.all([docker('GET', '/images/json'), docker('GET', '/containers/json?all=1')]);
      return json(res, imgs.map(i => ({ id: i.Id, tags: (i.RepoTags || []).filter(t => t !== '<none>:<none>'), size: i.Size, created: i.Created * 1000, used: cs.filter(c => c.ImageID === i.Id).map(c => (c.Names[0] || '').replace(/^\//, '')) })));
    }
    case '/api/docker/volumes': {
      const df = await docker('GET', '/system/df');
      return json(res, (df.Volumes || []).map(v => ({ name: v.Name, driver: v.Driver, mountpoint: v.Mountpoint, size: v.UsageData?.Size ?? -1, refs: v.UsageData?.RefCount ?? 0, created: v.CreatedAt, project: v.Labels?.['com.docker.compose.project'] || null })));
    }
    case '/api/docker/networks':
      return json(res, (await docker('GET', '/networks')).map(n => ({ id: n.Id, name: n.Name, driver: n.Driver, scope: n.Scope, subnet: (n.IPAM?.Config || []).map(c => c.Subnet).filter(Boolean).join(', '), internal: n.Internal, project: n.Labels?.['com.docker.compose.project'] || null })));
    case '/api/version': { // open pages compare this to notice an update
      const fl = ['index.html', 'style.css', ...(await fsp.readdir(path.join(PUB, 'js'))).map(f => 'js/' + f)];
      return json(res, { v: Math.max(...(await Promise.all(fl.map(f => fsp.stat(path.join(PUB, f)).then(x => x.mtimeMs, () => 0))))) });
    }
    case '/api/server-apps': // your other web apps, from server-apps.json
      return json(res, JSON.parse(await fsp.readFile(SERVER_APPS, 'utf8').catch(() => '[]')));
    // Notes: plain Markdown files in a Notes folder on drive D: (or the first drive), with Archive/ inside it, so Files, the text editor and backups see them too.
    // The app reads and writes them through /api/fs/*; this route only adds a bulk read.
    case '/api/notes/list': {
      const d = DRIVES.find(x => x.id === 'D') || DRIVES[0], dir = path.join(d.root, 'Notes'), out = [];
      await fsp.mkdir(path.join(dir, 'Archive'), { recursive: true });
      for (const [sub, archived] of [['', false], ['Archive', true]]) {
        for (const e of await fsp.readdir(path.join(dir, sub), { withFileTypes: true })) {
          if (!e.isFile() || !/\.(md|txt)$/i.test(e.name) || e.name.startsWith('.')) continue;
          const f = path.join(dir, sub, e.name), st = await fsp.stat(f);
          out.push({ path: `/${d.id}/Notes/${sub ? sub + '/' : ''}${e.name}`, name: e.name, archived, mtime: st.mtimeMs, size: st.size,
            text: st.size > 200000 ? '' : await fsp.readFile(f, 'utf8'), big: st.size > 200000 });
        }
      }
      let pinned = []; try { pinned = JSON.parse(await fsp.readFile(path.join(dir, '.pinned.json'), 'utf8')); } catch {}
      return json(res, { folder: `/${d.id}/Notes`, notes: out, pinned: Array.isArray(pinned) ? pinned : [] });
    }
    case '/api/sys': {
      const cpus = os.cpus();
      const drives = await Promise.all(DRIVES.map(async d => ({ id: d.id, label: d.label, path: d.root, ...(await usage(d.root)),
        trash: d.trash && `/${d.id}/${path.relative(d.root, d.trash).split(path.sep).join('/')}` })));
      return json(res, {
        hostname: os.hostname(), platform: os.platform(), release: os.release(), arch: os.arch(), user: (() => { try { return os.userInfo().username; } catch { return process.env.USER || String(process.getuid()); } })(), // a --user id with no account in a container has no name
        uptime: os.uptime(), loadavg: os.loadavg(), totalmem: os.totalmem(), freemem: os.freemem(),
        cpu: { count: cpus.length, model: cpus[0]?.model || '' },
        drives, desktop: DESKTOP,
      });
    }
  }
  throw fail(404, 'no such endpoint');
}

const server = http.createServer(async (req, res) => {
  try {
    if (!authed(req)) { res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="deskroom"' }); return res.end('login required'); }
    const u = new URL(req.url, 'http://x');
    if (u.pathname.startsWith('/api/')) {
      // a custom header can't be sent cross-site without a CORS preflight we never answer, so this blocks CSRF
      if (req.headers['x-deskroom'] !== '1' && !(u.pathname === '/api/fs/read' && req.method === 'GET') && !(u.pathname === '/api/fs/thumb' && req.method === 'GET')) throw fail(403, 'missing X-Deskroom header');
      return await api(req, res, u);
    }
    let rel;
    try { rel = path.posix.normalize('/' + decodeURIComponent(u.pathname)).replace(/\/$/, '/index.html'); } catch { throw fail(400, 'bad address'); }
    const f = path.join(PUB, rel);
    const st = await fsp.stat(f);
    if (!st.isFile()) throw fail(404, 'not found');
    const extra = { 'Cache-Control': 'no-cache', 'Last-Modified': st.mtime.toUTCString(), 'X-Frame-Options': 'SAMEORIGIN' };
    const ims = Date.parse(req.headers['if-modified-since'] || '');
    if (ims >= Math.floor(st.mtimeMs / 1000) * 1000) { res.writeHead(304, extra); return res.end(); }
    await sendFile(req, res, f, st.size, extra);
  } catch (e) { sendError(res, e); }
});
function sendError(res, e) {
  {
    const status = e.status || { ENOENT: 404, ENOTDIR: 404, EEXIST: 409, ENOTEMPTY: 409, EACCES: 403, EPERM: 403, EISDIR: 400 }[e.code] || 500;
    if (res.headersSent) return res.destroy();
    const FRIENDLY = { ENOENT: 'It isn’t there any more.', EACCES: 'Deskroom isn’t allowed to open that.', EPERM: 'Deskroom isn’t allowed to change that.', EEXIST: 'Something with that name is already there.', ENOTEMPTY: 'That folder isn’t empty.', ENOSPC: 'The drive is full.', EISDIR: 'That’s a folder.', ENOTDIR: 'That isn’t a folder.', ELOOP: 'That link points to itself.', EXDEV: 'That can’t move between these drives.' };
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(e.status ? e.message : FRIENDLY[e.code] || 'Something went wrong on the server.');
    if (!e.status && !FRIENDLY[e.code] && !['ECONNRESET', 'ERR_STREAM_PREMATURE_CLOSE'].includes(e.code)) console.error(e); // a dropped upload is normal
  }
}

server.on('upgrade', (req, socket) => {
  const u = new URL(req.url, 'http://x'), id = u.searchParams.get('ticket') || '', t = tickets.get(id);
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '').replace(/:\d+$/, ''), origin = (() => { try { return new URL(req.headers.origin).hostname; } catch { return ''; } })();
  if (req.headers.origin && origin !== host) return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); // browsers always send Origin: only Deskroom's own pages
  if (u.pathname !== '/api/term' || !t || !req.headers['sec-websocket-key']) return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
  tickets.delete(id); // one use
  const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  terminal(socket, t);
});

server.requestTimeout = 0; // big uploads over a slow link can take hours; headers still have to arrive within a minute
server.headersTimeout = 60000;
module.exports = server;
if (require.main === module) {
  server.on('error', e => {
    if (e.code !== 'EADDRINUSE') throw e;
    console.error(`Port ${PORT} is already in use (another Deskroom?). Stop it, or pick another: PORT=8092 node server.js`);
    process.exit(1);
  });
  process.on('SIGTERM', () => { server.close(); process.exit(0); });
  server.listen(PORT, HOST, () => {
    console.log(`Deskroom on http://${HOST}:${PORT}  (drives: ${DRIVES.map(d => `${d.id}: ${d.root}`).join(', ')})`);
    if (!process.env.DESKROOM_PASSWORD) console.log(`Sign in with any user name and the password in ${PASS_FILE}`);
  });
}
