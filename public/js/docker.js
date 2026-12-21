/* ---------- Docker: containers, images, volumes and networks on this server (like Docker Desktop) ---------- */
let dockerWin = null;
const STATE_COLOR = { running: '#30d158', exited: '#8e8e93', created: '#8e8e93', paused: '#ffd60a', restarting: '#ff9f0a', removing: '#ff9f0a', dead: '#ff453a' };
const pct = n => `${n.toFixed(n < 10 ? 2 : 1)}%`;
const ago = ms => { const s = (Date.now() - ms) / 1000; return s < 3600 ? `${Math.round(s / 60)} minutes ago` : s < 86400 ? `${Math.round(s / 3600)} hours ago` : `${Math.round(s / 86400)} days ago`; };
const canControl = () => SYS.features?.docker !== 'read', canShell = () => canControl() && !!SYSAPPS.terminal; // DESKROOM_DOCKER=read: look, don't touch
const hostFor = ip => (!ip || ip === '0.0.0.0' || ip === '::' ? location.hostname : ip);

function dockerApp(section = 'containers') {
  if (dockerWin) { dockerWin.show(section); return focusWin(dockerWin); }
  const w = (dockerWin = openWindow('Docker', '🐳', { width: 1100, height: 680, app: 'docker', toolbar: true, minW: 640 }));
  w.body.classList.add('dockerapp');
  const side = w.body.appendChild(mk('nav', 'sidebar')), main = w.body.appendChild(mk('div', 'main')), pane = main.appendChild(mk('div', 'dk-pane')), foot = main.appendChild(mk('div', 'statusbar dk-foot'));
  const engine = mk('span', 'dk-engine', 'Engine…'), search = Object.assign(mk('input', 'tb-search'), { type: 'search', placeholder: 'Search', ariaLabel: 'Search' });
  w.toolsRight.append(engine, search);
  let cur = section, detail = null, timer = null, open = {}; // open: which Compose groups are collapsed
  const SECTIONS = { containers: ['Containers', '📦'], images: ['Images', '💿'], volumes: ['Volumes', '🗄️'], networks: ['Networks', '🌐'] };
  for (const [k, [l, ic]] of Object.entries(SECTIONS)) { const b = side.appendChild(btn('', () => w.show(k))); b.dataset.s = k; b.append(mk('span', 'side-ico', ic), l); }
  const seen = () => !w.minimized && !document.hidden && w.el.getClientRects().length > 0;
  const tick = fn => { clearTimeout(timer); timer = setTimeout(() => dockerWin === w && (seen() ? fn() : tick(fn)), 3000); };
  w.onclose = () => { clearTimeout(timer); dockerWin = null; };
  search.oninput = () => (cur === 'containers' && !detail && data.list ? renderContainers() : w.show(cur, true));
  w.show = (sec, keep) => {
    if (!keep && sec !== cur) search.value = ''; // each section starts unfiltered
    cur = sec;
    if (!keep) { detail = null; if (sec !== 'containers' || !data.list) pane.replaceChildren(mk('div', 'msg', 'Loading…')); }
    side.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.s === sec));
    w.setTitle(detail ? detail.name : SECTIONS[sec][0]);
    ({ containers: detail ? showDetail : showContainers, images: showImages, volumes: showVolumes, networks: showNetworks })[sec]();
  };
  const RISKY = { stop: 'Stop', restart: 'Restart', pause: 'Pause' };
  const action = async (id, op, name, many) => {
    if (RISKY[op] && name !== false && !(await dlg.confirm(`${RISKY[op]} ${many ? `all ${many} containers of “${name}”` : `“${name}”`}?`, op === 'restart' ? 'It will be unavailable for a moment.' : 'Anything that uses it will stop working until you start it again.', { ok: RISKY[op], danger: op !== 'restart' }))) return;
    try { await api('docker/action', { id, op }, 'POST'); } catch (e) { await err(e); }
    w.show(cur, true);
  };
  const table = (cols, rows, cls = '') => { const t = mk('div', 'dk-table ' + cls); t.style.setProperty('--cols', cols); t.append(...rows); return t; };
  const headRow = labels => { const r = mk('div', 'dk-row dk-head'); r.append(...labels.map(l => mk('span', '', l))); return r; };
  const q = () => search.value.trim().toLowerCase();

  let ovAt = 0;
  async function overview(force) {
    if (!force && Date.now() - ovAt < 30000) return;
    ovAt = Date.now();
    try {
      const o = await api('docker/overview');
      engine.textContent = `● Engine running · ${o.version}${canControl() ? '' : ' · view only'}`;
      engine.className = 'dk-engine ok';
      foot.textContent = `${o.running} running · ${o.stopped} stopped · ${o.cpus} CPUs · ${fmtSize(o.mem)} RAM · Disk: images ${fmtSize(o.disk.images)}, volumes ${fmtSize(o.disk.volumes)}, containers ${fmtSize(o.disk.containers)}`;
    } catch (e) { engine.textContent = '● ' + e.message; engine.className = 'dk-engine bad'; }
  }
  // the list draws straight away from what we know; live CPU/memory (about 2 s to measure) fill in after
  let data = { list: null, stats: {} }, loading = false;
  async function showContainers() {
    overview();
    if (data.list) renderContainers();
    if (loading) return;
    loading = true;
    try {
      data.list = await api('docker/containers');
      if (cur === 'containers' && !detail) renderContainers();
      data.stats = await api('docker/stats').catch(() => data.stats);
      if (cur === 'containers' && !detail) renderContainers();
    } catch (e) { if (!data.list) pane.replaceChildren(mk('div', 'msg', e.message)); }
    finally { loading = false; }
    tick(() => !detail && cur === 'containers' && showContainers());
  }
  function renderContainers() {
    const { list, stats } = data, needle = q(), shown = list.filter(c => !needle || `${c.name} ${c.image} ${c.project || ''}`.toLowerCase().includes(needle));
    const groups = {};
    for (const c of shown) (groups[c.project || ''] ||= []).push(c);
    const rows = [headRow(['', 'Name', 'Image', 'Ports', 'CPU', 'Memory', 'Status', ''])];
    for (const [proj, cs] of Object.entries(groups).sort(([a], [b]) => (a ? 0 : 1) - (b ? 0 : 1) || a.localeCompare(b))) {
      cs.sort((a, b) => a.name.localeCompare(b.name));
      if (proj) {
        const up = cs.filter(c => c.state === 'running').length, g = mk('div', 'dk-row dk-group');
        const cpu = cs.reduce((t, c) => t + (stats[c.id]?.cpu || 0), 0), mem = cs.reduce((t, c) => t + (stats[c.id]?.mem || 0), 0);
        g.append(mk('span', 'dk-caret', open[proj] === false ? '▸' : '▾'), mk('b', '', proj), mk('span', 'dk-dim', 'Compose project'), mk('span', 'dk-dim', `${up}/${cs.length} running`), mk('span', '', pct(cpu)), mk('span', '', fmtSize(mem)), mk('span'), mk('span', 'dk-acts'));
        if (canControl()) g.lastChild.append(btn(up ? '■' : '▶', async e => { e.stopPropagation(); if (up && !(await dlg.confirm(`Stop all ${cs.length} containers of “${proj}”?`, 'Anything that uses them will stop working until you start them again.', { ok: 'Stop All', danger: true }))) return; cs.forEach(c => action(c.id, up ? 'stop' : 'start', false)); }, 'dk-act', up ? 'Stop all' : 'Start all'));
        g.onclick = () => { open[proj] = open[proj] === false; renderContainers(); };
        rows.push(g);
        if (open[proj] === false) continue;
      }
      for (const c of cs) rows.push(containerRow(c, stats[c.id], !!proj));
    }
    const scroll = pane.scrollTop;
    pane.replaceChildren(table('28px minmax(160px,1.4fr) minmax(140px,1.3fr) minmax(110px,1fr) 70px 90px minmax(120px,1fr) 104px', rows, 'dk-containers'));
    if (!shown.length) pane.append(mk('div', 'msg', 'No containers match.'));
    pane.scrollTop = scroll;
  }
  function portChips(ports) {
    const box = mk('span', 'dk-ports'), seen = new Set();
    for (const p of ports || []) {
      if (!p.PublicPort || seen.has(p.PublicPort)) continue;
      seen.add(p.PublicPort);
      const local = p.IP === '127.0.0.1' || p.IP === '::1';
      const chip = box.appendChild(mk(local ? 'span' : 'a', 'dk-port' + (local ? ' local' : ''), `${p.PublicPort}:${p.PrivatePort}`));
      if (local) chip.title = 'Only reachable on the server itself';
      else { chip.href = `http://${hostFor(p.IP)}:${p.PublicPort}/`; chip.target = '_blank'; chip.rel = 'noopener'; chip.onclick = e => e.stopPropagation(); }
    }
    return box;
  }
  function containerRow(c, s, inGroup) {
    const r = mk('div', 'dk-row dk-c' + (inGroup ? ' in-group' : ''));
    const dot = mk('span', 'dk-dot');
    dot.style.setProperty('--c', /unhealthy/.test(c.status) ? '#ff453a' : STATE_COLOR[c.state] || '#8e8e93');
    dot.title = c.state;
    const name = mk('span', 'dk-name');
    name.append(mk('b', '', c.service || c.name), mk('small', '', c.id.slice(0, 12)));
    const acts = mk('span', 'dk-acts'), running = c.state === 'running';
    if (canControl()) acts.append(
      btn(running ? '■' : '▶', e => { e.stopPropagation(); action(c.id, running ? 'stop' : 'start', c.name); }, 'dk-act', running ? 'Stop' : 'Start'),
      btn('↻', e => { e.stopPropagation(); action(c.id, 'restart', c.name); }, 'dk-act', 'Restart'));
    acts.append(
      btn('⋯', e => { e.stopPropagation(); showMenu(containerMenu(c), e); }, 'dk-act', 'More'),
    );
    r.append(dot, name, mk('span', 'dk-dim dk-ell', c.image), portChips(c.ports), mk('span', '', s ? pct(s.cpu) : '—'), mk('span', '', s ? fmtSize(s.mem) : '—'), mk('span', 'dk-dim dk-ell', c.status), acts);
    r.title = c.name;
    r.onclick = () => { detail = { id: c.id, name: c.name, tab: 'logs' }; w.show('containers', true); };
    r.oncontextmenu = e => { e.preventDefault(); showMenu(containerMenu(c), e); };
    return r;
  }
  const containerMenu = c => [
    { label: 'View Details', action: () => { detail = { id: c.id, name: c.name, tab: 'inspect' }; w.show('containers', true); } },
    { label: 'View Logs', action: () => { detail = { id: c.id, name: c.name, tab: 'logs' }; w.show('containers', true); } },
    canShell() && { label: 'Open in Terminal', disabled: c.state !== 'running', action: () => terminalApp(null, c.id, c.name) }, '-',
    canControl() && (c.state === 'running' ? { label: 'Stop', action: () => action(c.id, 'stop', c.name) } : { label: 'Start', action: () => action(c.id, 'start', c.name) }),
    canControl() && { label: 'Restart', action: () => action(c.id, 'restart', c.name) },
    canControl() && (c.state === 'paused' ? { label: 'Resume', action: () => action(c.id, 'unpause', c.name) } : { label: 'Pause', disabled: c.state !== 'running', action: () => action(c.id, 'pause', c.name) }),
  ];

  async function showDetail() {
    const d = detail;
    const head = mk('div', 'dk-detail-head'), tabs = mk('div', 'segmented'), body = mk('div', 'dk-detail');
    head.append(btn('‹ Containers', () => w.show('containers'), 'link'), mk('h2', '', d.name));
    for (const [k, l] of [['logs', 'Logs'], ['inspect', 'Inspect'], ['stats', 'Stats'], ...(canShell() ? [['term', 'Terminal']] : [])]) { const b = tabs.appendChild(btn(l, () => { d.tab = k; w.show('containers', true); })); b.classList.toggle('on', d.tab === k); }
    head.append(tabs);
    pane.replaceChildren(head, body);
    let info;
    try { info = await api('docker/inspect', { id: d.id }); } catch (e) { body.append(mk('div', 'msg', e.message)); return; }
    if (detail !== d) return;
    const running = info.state.Running;
    head.append(mk('span', 'dk-dim', `${info.image} · ${info.state.Status}${info.state.Health ? ` (${info.state.Health.Status})` : ''}`));
    const acts = head.appendChild(mk('span', 'dk-acts'));
    if (canControl()) acts.append(btn(running ? 'Stop' : 'Start', () => action(d.id, running ? 'stop' : 'start', d.name), 'get'), btn('Restart', () => action(d.id, 'restart', d.name), 'get'));
    if (d.tab === 'logs') {
      const pre = body.appendChild(mk('pre', 'dk-logs', 'Loading…')), follow = Object.assign(mk('input', 'switch'), { type: 'checkbox', checked: d.follow !== false }), bar = mk('div', 'dk-logbar'), lab = mk('label');
      lab.append(follow, ' Follow');
      bar.append(lab, btn('Copy', () => navigator.clipboard?.writeText(pre.textContent), 'link'));
      body.prepend(bar);
      follow.onchange = () => (d.follow = follow.checked);
      const load = async () => {
        if (detail !== d || d.tab !== 'logs') return;
        const text = await api('docker/logs', { id: d.id, tail: 1000 }).catch(e => e.message);
        const atEnd = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 20;
        pre.textContent = text.replace(/\x1b\[[0-9;]*m/g, '') || '(no output)';
        if (follow.checked && (atEnd || pre.dataset.first !== '0')) pre.scrollTop = pre.scrollHeight;
        pre.dataset.first = '0';
        if (follow.checked) tick(load);
      };
      load();
    } else if (d.tab === 'inspect') {
      const sec = (title, rows) => { const g = body.appendChild(mk('div', 'set-group')); g.append(mk('div', 'dk-sec', title)); for (const [k, v] of rows) { const r = g.appendChild(mk('div', 'set-row')); r.append(mk('span', 'dk-dim', k), typeof v === 'string' ? mk('span', 'dk-val', v) : v); } if (!rows.length) g.append(mk('div', 'set-row dk-dim', 'None')); };
      sec('Container', [['ID', info.id.slice(0, 12)], ['Image', info.image], ['Created', fmtDate(Date.parse(info.created))], ['Started', info.state.StartedAt ? fmtDate(Date.parse(info.state.StartedAt)) : '—'], ['Restart policy', info.restart], ['Command', info.cmd || '—'], ['Hostname', info.hostname]]);
      sec('Ports', Object.entries(info.ports).map(([k, v]) => [k, v ? v.map(b => `${b.HostIp || '0.0.0.0'}:${b.HostPort}`).join(', ') : 'not published']));
      sec('Mounts', info.mounts.map(m => [m.target, `${m.type}: ${m.source}${m.rw ? '' : ' (read-only)'}`]));
      sec('Networks', info.networks.map(n => [n.name, n.ip || '—']));
      const reveal = btn('Show values', () => { shown = !shown; reveal.textContent = shown ? 'Hide values' : 'Show values'; envBox.querySelectorAll('.dk-val').forEach(v => (v.textContent = shown ? v.dataset.v : '••••••')); }, 'link');
      let shown = false;
      const envBox = body.appendChild(mk('div', 'set-group'));
      envBox.append(Object.assign(mk('div', 'dk-sec', 'Environment '), {}), );
      envBox.firstChild.append(canControl() ? reveal : mk('span', 'dk-dim', '(values hidden in view-only mode)'));
      for (const e of info.env) { const i = e.indexOf('='), r = envBox.appendChild(mk('div', 'set-row')), v = mk('span', 'dk-val', '••••••'); v.dataset.v = e.slice(i + 1); r.append(mk('span', 'dk-dim', e.slice(0, i)), v); } // values can be passwords: hidden until asked
    } else if (d.tab === 'stats') {
      const box = body.appendChild(mk('div', 'dk-stats'));
      const load = async () => {
        if (detail !== d || d.tab !== 'stats') return;
        const s = (await api('docker/stats').catch(() => ({})))[d.id];
        const card = (t, big, extra) => { const c = mk('div', 'dk-card'); c.append(mk('div', 'w-title', t), mk('div', 'w-big', big)); if (extra) c.append(extra); return c; };
        box.replaceChildren(...(s ? [card('CPU', pct(s.cpu)), card('Memory', fmtSize(s.mem), meterRow(`of ${fmtSize(s.memLimit)}`, s.mem, s.memLimit || 1)), card('Network I/O', `↓ ${fmtSize(s.rx)}`, mk('div', 'dk-dim', `↑ ${fmtSize(s.tx)}`)), card('Disk I/O', `R ${fmtSize(s.read)}`, mk('div', 'dk-dim', `W ${fmtSize(s.write)}`)), card('Processes', String(s.pids))] : [mk('div', 'msg', running ? 'Collecting…' : 'Not running.')]));
        if (running) tick(load);
      };
      load();
    } else {
      body.append(mk('p', 'dk-dim', running ? `Opens a shell inside ${d.name} (bash if it has one, otherwise sh).` : 'Start the container to open a shell in it.'));
      body.append(btn('Open in Terminal', () => terminalApp(null, d.id, d.name), 'get'));
    }
  }
  async function showImages() {
    overview();
    const list = await api('docker/images').catch(e => (pane.replaceChildren(mk('div', 'msg', e.message)), null));
    if (!list || cur !== 'images') return;
    const needle = q(), rows = [headRow(['Repository : Tag', 'ID', 'Created', 'Size', 'In use by'])];
    for (const i of list.filter(i => !needle || i.tags.join(' ').toLowerCase().includes(needle)).sort((a, b) => b.size - a.size)) {
      const r = mk('div', 'dk-row');
      r.append(mk('span', 'dk-ell', i.tags[0] || '<none>'), mk('span', 'dk-dim', i.id.replace('sha256:', '').slice(0, 12)), mk('span', 'dk-dim', ago(i.created)), mk('span', '', fmtSize(i.size)), mk('span', i.used.length ? 'dk-ell' : 'dk-dim', i.used.join(', ') || 'Unused'));
      rows.push(r);
    }
    pane.replaceChildren(table('minmax(220px,2fr) 120px 130px 90px minmax(140px,1.5fr)', rows));
  }
  async function showVolumes() {
    overview();
    const list = await api('docker/volumes').catch(e => (pane.replaceChildren(mk('div', 'msg', e.message)), null));
    if (!list || cur !== 'volumes') return;
    const needle = q(), rows = [headRow(['Name', 'Project', 'Driver', 'Size', 'In use'])];
    for (const v of list.filter(v => !needle || v.name.toLowerCase().includes(needle)).sort((a, b) => b.size - a.size)) {
      const r = mk('div', 'dk-row');
      r.append(mk('span', 'dk-ell', v.name), mk('span', 'dk-dim', v.project || '—'), mk('span', 'dk-dim', v.driver), mk('span', '', v.size >= 0 ? fmtSize(v.size) : '—'), mk('span', v.refs ? '' : 'dk-dim', v.refs ? `${v.refs} container${v.refs > 1 ? 's' : ''}` : 'Unused'));
      r.title = v.mountpoint;
      rows.push(r);
    }
    pane.replaceChildren(table('minmax(220px,2fr) 140px 90px 90px 120px', rows));
  }
  async function showNetworks() {
    overview();
    const list = await api('docker/networks').catch(e => (pane.replaceChildren(mk('div', 'msg', e.message)), null));
    if (!list || cur !== 'networks') return;
    const needle = q(), rows = [headRow(['Name', 'Project', 'Driver', 'Scope', 'Subnet'])];
    for (const n of list.filter(n => !needle || n.name.toLowerCase().includes(needle))) {
      const r = mk('div', 'dk-row');
      r.append(mk('span', 'dk-ell', n.name + (n.internal ? ' (internal)' : '')), mk('span', 'dk-dim', n.project || '—'), mk('span', 'dk-dim', n.driver), mk('span', 'dk-dim', n.scope), mk('span', 'dk-dim', n.subnet || '—'));
      rows.push(r);
    }
    pane.replaceChildren(table('minmax(200px,2fr) 140px 90px 80px minmax(140px,1fr)', rows));
  }
  w.show(section);
}
APP_MENUS.docker = () => [
  ['File', [{ label: 'Close Window', shortcut: '⌘W', disabled: !front, action: () => front?.tryClose() }]],
  ['View', [['containers', 'Containers'], ['images', 'Images'], ['volumes', 'Volumes'], ['networks', 'Networks']].map(([k, l], i) => ({ label: l, shortcut: `⌘${i + 1}`, action: () => dockerApp(k) }))],
  ['Window', windowMenu('docker')], ['Help', helpMenu()],
];
