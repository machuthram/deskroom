const launched = w => $(`#dock .dock-item[data-key="${CSS.escape(w.app)}"]`)?.classList.remove('bounce');

/* ---------- web apps: your server's apps (server-apps.json) and .url shortcut files ---------- */
const isWebUrl = u => { try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; } };
// a shortcut's URL, or null; only http(s): a javascript: URL in an iframe would run as this page
const readLink = p => api('fs/read', { path: p }).then(t => {
  const m = /^URL=(.+)$/im.exec(t);
  return m && isWebUrl(m[1].trim()) ? { url: new URL(m[1].trim()).href, tab: /^DeskroomOpenIn=tab\s*$/im.test(t) } : null;
}).catch(() => null);
function siteIcon(box, url) { // the site's own favicon; keeps the emoji if it has none
  const img = Object.assign(mk('img', 'aicon'), { alt: '', draggable: false });
  img.onload = () => box.replaceChildren(img);
  img.src = new URL('/favicon.ico', url).href;
}
function webApp(url, name, tab, key) {
  // sites that refuse to be framed open in a browser tab; so do http sites, which an https page can't show (mixed content)
  if (tab || (location.protocol === 'https:' && url.startsWith('http:'))) return void window.open(url, '_blank', 'noopener');
  const w = openWindow(name, '🌐', { width: 1180, height: 760, app: key || 'web:' + url, toolbar: true });
  w.body.classList.add('web-host');
  const frame = mk('iframe');
  w.toolsLeft.append(btn('↻', () => (frame.src = url), 'tb', 'Reload'));
  w.toolsRight.append(mk('span', 'web-addr', new URL(url).host), btn('↗', () => window.open(url, '_blank', 'noopener'), 'tb', 'Open in a browser tab'));
  frame.title = name;
  frame.sandbox = 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals'; // no top navigation
  frame.allow = 'clipboard-read; clipboard-write; fullscreen; autoplay; camera; microphone';
  frame.src = url;
  frame.onload = () => launched(w);
  w.body.append(frame);
}
// not "open": a top-level function of that name would replace window.open
async function openItem(p, it) {
  if (it.size == null && !it.dir) { // from Search: size unknown, so check before opening anything big
    try { it = { ...it, ...(await api('fs/stat', { path: p })) }; } catch (e) { return dlg.alert(`“${base(p)}” can’t be opened.`, e.message); }
  }
  const k = kind(it);
  if (k === 'dir') return finder(p);
  if (k === 'link') { // popup blockers only allow a new tab straight from the click, so use the URL read when the icon was drawn
    const go = l => (l ? webApp(l.url, it.name.replace(/\.url$/i, ''), l.tab) : dlg.alert('This isn’t a valid web shortcut.'));
    return it.link !== undefined ? go(it.link) : readLink(p).then(go);
  }
  if (['image', 'video', 'audio', 'pdf'].includes(k)) return viewer(p, k);
  editor(p);
}
const downloadInstead = (p, why) => dlg.confirm(why, 'Download it to this device instead?', { ok: 'Download' }).then(ok => ok && (location.href = fileUrl(p, 1)));

/* ---------- Terminal: your login shell on the server (xterm.js, loaded on first use) ---------- */
let xtermLoad;
const loadScript = src => new Promise((ok, no) => document.head.append(Object.assign(mk('script'), { src, onload: ok, onerror: no })));
const loadXterm = () => (xtermLoad ||= (document.head.append(Object.assign(mk('link'), { rel: 'stylesheet', href: 'vendor/xterm.css' })), loadScript('vendor/xterm.js').then(() => loadScript('vendor/addon-fit.js'))));
const TERM_THEME = dark => (dark ? { background: '#1e1e1e', foreground: '#e6e6e6', cursor: '#e6e6e6', selectionBackground: '#3f638b' } : { background: '#ffffff', foreground: '#1d1d1f', cursor: '#1d1d1f', selectionBackground: '#b3d7ff' });
async function terminalApp(cwd, container, containerName) { // container: a shell inside that Docker container
  const w = openWindow('Terminal', '>_', { width: 760, height: 470, app: 'terminal', minW: 360 });
  w.body.classList.add('term');
  const strip = w.body.appendChild(mk('div', 'term-tabs')), sessions = [];
  strip.hidden = true;
  try { await loadXterm(); } catch { w.body.append(mk('div', 'term-host', 'The terminal failed to load.')); return; }
  const isDark = () => document.documentElement.dataset.theme === 'dark';
  const themeWatch = new MutationObserver(() => sessions.forEach(x => (x.term.options.theme = TERM_THEME(isDark())))); // follows Light / Dark
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const select = x => {
    sessions.forEach(y => { y.host.hidden = y !== x; y.tab.classList.toggle('on', y === x); });
    strip.hidden = sessions.length < 2;
    w.term = x.term; w.setTitle(x.title);
    requestAnimationFrame(() => { try { x.fit.fit(); } catch {} x.term.focus(); });
  };
  const end = x => { x.ro.disconnect(); x.ws?.close(); x.term.dispose(); x.host.remove(); x.tab.remove(); sessions.splice(sessions.indexOf(x), 1); };
  w.closeTab = (x = sessions.find(y => !y.host.hidden)) => { if (!x) return; const i = sessions.indexOf(x); end(x); sessions.length ? select(sessions[Math.min(i, sessions.length - 1)]) : w.close(); };
  w.live = () => sessions.some(x => x.ws?.readyState === 1); // for the leave-page guard
  w.newTab = async (cwd, container, containerName) => {
    const host = w.body.appendChild(mk('div', 'term-host')), tab = strip.appendChild(mk('div', 'term-tab'));
    const label = tab.appendChild(mk('span', '', 'Terminal')), x_ = tab.appendChild(btn('×', null, 'term-tab-x', 'Close Tab'));
    const term = new Terminal({ fontFamily: '"SF Mono", Menlo, Monaco, ui-monospace, Consolas, "DejaVu Sans Mono", monospace', fontSize: 13, cursorBlink: true, scrollback: 10000, macOptionIsMeta: true, theme: TERM_THEME(isDark()) });
    const fit = new FitAddon.FitAddon();
    term.loadAddon(fit);
    term.open(host);
    try { fit.fit(); } catch {}
    const x = { host, tab, term, fit, ws: null, title: container ? `${containerName} — docker exec` : `${SYS.user || 'user'} — bash — ${term.cols}×${term.rows}` };
    x.ro = new ResizeObserver(() => { if (!host.hidden) try { fit.fit(); } catch {} });
    x.ro.observe(host);
    sessions.push(x);
    label.textContent = x.title;
    tab.onclick = () => select(x);
    x_.onclick = e => { e.stopPropagation(); w.closeTab(x); };
    select(x);
    try {
      const { ticket } = await api('term/ticket', { cols: term.cols, rows: term.rows, ...(cwd && cwd.length > 2 && cwd !== '/Trash' && { cwd }), ...(container && { container }) });
      x.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/term?ticket=${ticket}`);
    } catch (e) { term.write('Could not start a shell: ' + e.message); return; }
    const ws = x.ws, enc = new TextEncoder();
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => launched(w);
    ws.onmessage = e => term.write(new Uint8Array(e.data));
    ws.onclose = () => term.write('\r\n\x1b[2m[Process completed]\x1b[0m\r\n');
    x.send = d => ws.readyState === 1 && ws.send(enc.encode(d));
    term.onData(d => x.send(keys ? keys.typed(d) : d));
    term.onResize(({ cols, rows }) => { if (ws.readyState === 1) ws.send(JSON.stringify({ resize: [cols, rows] })); });
    term.onTitleChange(t => { if (!t) return; x.title = label.textContent = t; if (!host.hidden) w.setTitle(t); });
  };
  w.onclose = () => { themeWatch.disconnect(); sessions.slice().forEach(end); };
  w.el.addEventListener('pointerdown', () => setTimeout(() => w.term?.focus()));
  const keys = matchMedia('(any-pointer: coarse)').matches ? termKeys(w.body, () => sessions.find(y => !y.host.hidden)) : null; // touch screens: no Esc, Ctrl or arrows on the on-screen keyboard
  await w.newTab(cwd, container, containerName);
}
// Termux-style extra keys under the terminal. Ctrl, Alt and Shift stay on for the next key, also one typed on the phone's keyboard.
function termKeys(parent, active) {
  const mods = { ctrl: false, alt: false, shift: false }, modBtns = {};
  const csi = (code, final, n = 1 + mods.shift + 2 * mods.alt + 4 * mods.ctrl) => n > 1 ? `\x1b[${code || 1};${n}${final}` : `\x1b[${code}${final}`;
  const arrow = f => { const s = active(); return mods.shift || mods.alt || mods.ctrl ? csi(1, f) : s?.term.modes.applicationCursorKeysMode ? '\x1bO' + f : '\x1b[' + f; };
  const KEYS = { ESC: () => '\x1b', TAB: () => (mods.shift ? '\x1b[Z' : '\t'), '/': () => '/', '-': () => '-', '|': () => '|',
    HOME: () => csi('', 'H'), END: () => csi('', 'F'), PGUP: () => csi(5, '~'), PGDN: () => csi(6, '~'),
    '↑': () => arrow('A'), '↓': () => arrow('B'), '→': () => arrow('C'), '←': () => arrow('D') };
  const clear = () => { for (const k in mods) { mods[k] = false; modBtns[k].classList.remove('on'); } };
  const typed = d => { // the next key after Ctrl / Alt / Shift
    if (!(mods.ctrl || mods.alt || mods.shift) || d.length !== 1) return d;
    let c = mods.shift ? d.toUpperCase() : d;
    if (mods.ctrl && /[@-_a-z ?]/i.test(c)) c = c === '?' ? '\x7f' : c === ' ' ? '\0' : String.fromCharCode(c.toUpperCase().charCodeAt(0) & 31);
    if (mods.alt) c = '\x1b' + c;
    clear(); return c;
  };
  const bar = parent.appendChild(mk('div', 'term-keys'));
  bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Extra keys');
  for (const row of [['ESC', '/', '-', '|', 'HOME', '↑', 'END', 'PGUP'], ['TAB', 'CTRL', 'ALT', 'SHIFT', '←', '↓', '→', 'PGDN']]) {
    const r = bar.appendChild(mk('div', 'term-keys-row'));
    for (const k of row) {
      const b = r.appendChild(mk('button', 'term-key', k)), mod = k.toLowerCase();
      b.type = 'button'; b.tabIndex = -1;
      if (mod in mods) { modBtns[mod] = b; b.setAttribute('aria-pressed', 'false'); }
      let rep;
      const stop = () => { clearTimeout(rep); clearInterval(rep); };
      b.addEventListener('pointerdown', e => {
        e.preventDefault(); // keeps the terminal focused, so the phone keyboard stays open
        if (mod in mods) { mods[mod] = !mods[mod]; b.classList.toggle('on', mods[mod]); b.setAttribute('aria-pressed', mods[mod]); return; }
        const send = () => active()?.send?.(KEYS[k]());
        send();
        if ('↑↓←→'.includes(k)) rep = setTimeout(() => (rep = setInterval(send, 60)), 400); // hold an arrow to repeat it
        else clear();
      });
      for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => { if (rep) { stop(); rep = null; if ('↑↓←→'.includes(k)) clear(); } });
    }
  }
  return { typed };
}
APP_MENUS.terminal = () => [
  ['Shell', [{ label: 'New Window', shortcut: '⌘N', action: () => terminalApp() }, { label: 'New Tab', disabled: !front?.newTab, action: () => front.newTab() }, '-',
    { label: 'Close Tab', disabled: !front?.closeTab, action: () => front.closeTab() }, { label: 'Close Window', shortcut: '⌘W', disabled: !front, action: () => front?.tryClose() }]],
  ['Edit', [
    { label: 'Copy', shortcut: '⌘C', disabled: !front?.term?.hasSelection(), action: () => navigator.clipboard?.writeText(front.term.getSelection()) },
    { label: 'Paste', shortcut: '⌘V', disabled: !front?.term, action: async () => front.term.paste(await navigator.clipboard.readText()) },
    { label: 'Select All', shortcut: '⌘A', disabled: !front?.term, action: () => front.term.selectAll() },
    '-', { label: 'Clear Scrollback', shortcut: '⌘K', disabled: !front?.term, action: () => front.term.clear() },
  ]],
  ['View', [{ label: 'Bigger', shortcut: '⌘+', disabled: !front?.term, action: () => (front.term.options.fontSize += 1) }, { label: 'Smaller', shortcut: '⌘-', disabled: !front?.term, action: () => (front.term.options.fontSize = Math.max(8, front.term.options.fontSize - 1)) }, '-', { label: front?.full ? 'Exit Full Screen' : 'Enter Full Screen', disabled: !front, action: () => toggleFullScreen(front) }]],
  ['Window', windowMenu('terminal')], ['Help', helpMenu()],
];

/* ---------- Text Editor and Viewer ---------- */
async function editor(p) {
  let st, text;
  try { st = await api('fs/stat', { path: p }); } catch (e) { return dlg.alert(`“${base(p)}” can’t be opened.`, e.message); }
  if (st.dir) return finder(p);
  if (st.size > 5e6) return downloadInstead(p, `“${base(p)}” is ${fmtSize(st.size)}, too big to open here.`);
  try {
    const r = await fetch(fileUrl(p));
    if (!r.ok) throw new Error(await r.text());
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (bytes.includes(0)) throw Object.assign(new Error(), { binary: true });
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); // not UTF-8 → throws, so a save can never mangle it
  } catch (e) {
    return e.message && !e.binary && !(e instanceof TypeError) ? dlg.alert(`“${base(p)}” can’t be opened.`, e.message)
      : downloadInstead(p, `“${base(p)}” isn’t plain UTF-8 text, so Text Editor could damage it.`);
  }
  const w = openWindow(base(p), '📝', { width: 720, height: 540, app: 'editor' });
  w.body.classList.add('editor');
  const ta = w.body.appendChild(mk('textarea'));
  ta.spellcheck = false; ta.ariaLabel = 'File contents';
  let dirty = false;
  ta.value = text;
  w.dirty = () => dirty;
  const title = () => w.setTitle(`${base(p)}${dirty ? ' — Edited' : ''}`);
  ta.oninput = () => { if (!dirty) { dirty = true; title(); } };
  const save = async () => {
    try { await api('fs/write', { path: p, overwrite: 1 }, 'PUT', ta.value); dirty = false; title(); refreshAll(); return true; } catch (e) { err(e); return false; }
  };
  w.save = save;
  ta.onkeydown = e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
    if (e.key === 'Tab') { e.preventDefault(); ta.setRangeText('\t', ta.selectionStart, ta.selectionEnd, 'end'); ta.oninput(); }
  };
  w.canClose = async () => {
    if (!dirty) return true;
    const choice = await sheet({ title: `Do you want to save the changes made to the document “${base(p)}”?`, message: 'Your changes will be lost if you don’t save them.', icon: '📝', buttons: [['Don’t Save', 'discard'], ['Cancel', null], ['Save', 'save', 'default']] });
    return choice === 'discard' || (choice === 'save' && (await save()));
  };
  ta.focus();
}
APP_MENUS.editor = () => [
  ['File', [{ label: 'Save', shortcut: '⌘S', disabled: !front?.save, action: () => front.save() }, '-', { label: 'Close', shortcut: '⌘W', disabled: !front, action: () => front?.tryClose() }]],
  ['Edit', [{ label: 'Undo', shortcut: '⌘Z', action: () => document.execCommand('undo') }, { label: 'Redo', shortcut: '⇧⌘Z', action: () => document.execCommand('redo') }, '-', { label: 'Cut', shortcut: '⌘X', action: () => document.execCommand('cut') }, { label: 'Copy', shortcut: '⌘C', action: () => document.execCommand('copy') }, { label: 'Select All', shortcut: '⌘A', action: () => front?.body.querySelector('textarea')?.select() }]],
  ['Format', [{ label: 'Font', disabled: true }]], ['View', [{ label: front?.full ? 'Exit Full Screen' : 'Enter Full Screen', disabled: !front, action: () => toggleFullScreen(front) }]],
  ['Window', windowMenu('editor')], ['Help', helpMenu()],
];
function viewer(p, k) {
  const w = openWindow(base(p), ICON[k], { width: 820, height: 580, app: 'viewer' });
  w.body.classList.add('viewer');
  const el = mk({ image: 'img', video: 'video', audio: 'audio' }[k] || 'iframe');
  if (k === 'video' || k === 'audio') el.controls = el.autoplay = true;
  if (k === 'image') el.alt = base(p);
  el.src = fileUrl(p);
  w.body.append(el);
}

/* ---------- About This Server, Settings, Force Quit, help ---------- */
const dur = s => `${Math.floor(s / 86400)} days, ${Math.floor((s % 86400) / 3600)} hours`;
function meter(used, total) {
  const box = mk('div', 'meter-box');
  box.append(mk('span', '', `${fmtSize(total - used)} available of ${fmtSize(total)}`));
  box.appendChild(mk('div', 'meter')).appendChild(mk('div')).style.width = (used / total) * 100 + '%';
  return box;
}
let aboutWin = null;
async function aboutServer() {
  if (aboutWin) return focusWin(aboutWin);
  try { SYS = await api('sys'); } catch {}
  const w = (aboutWin = openWindow('', '🖥️', { width: 340, height: 470, app: 'about', minW: 300 }));
  w.onclose = () => (aboutWin = null);
  w.body.classList.add('about');
  const s = SYS;
  w.body.append(mk('div', 'about-art'), mk('h1', '', s.hostname || 'Server'), mk('div', 'about-sub', `Deskroom · ${s.platform} ${s.arch}`));
  const t = w.body.appendChild(mk('div', 'about-rows'));
  for (const [k, val] of [['Chip', `${s.cpu?.count}-core ${s.cpu?.model}`], ['Memory', fmtSize(s.totalmem)], ...(s.drives || []).map(d => [`${d.label} (${d.id}:)`, `${fmtSize(d.free)} available`]), ['Kernel', s.release], ['Uptime', dur(s.uptime)]])
    t.append(mk('div', 'ak', k), mk('div', 'av', val));
  w.body.append(btn('More Info…', () => settingsApp('about'), 'get'));
}
function aboutApp(key) {
  if (key === 'finder') return aboutServer();
  const info = appInfo(key), s = key.startsWith('srv:') && SRV.find(x => 'srv:' + x.id === key);
  sheet({ title: info?.name || 'App', message: s ? s.url : 'Part of Deskroom', icon: '', buttons: [['OK', true, 'default']] });
  const ic = $('#dialogs .alert:last-child .alert-icon');
  if (ic && info) ic.replaceChildren(appIconEl(info.icon, info.tile));
}
let settingsWin = null;
const WALLPAPERS = { dusk: 'Dusk', bay: 'Bay', meadow: 'Meadow', ember: 'Ember', graphite: 'Graphite' };
function settingsApp(section = 'appearance') {
  if (settingsWin) { settingsWin.show(section); return focusWin(settingsWin); }
  const w = (settingsWin = openWindow(isIOS() ? 'Settings' : 'Settings', '⚙️', { width: 760, height: 520, app: 'settings', minW: 560 }));
  w.onclose = () => (settingsWin = null);
  w.body.classList.add('settings');
  const side = w.body.appendChild(mk('nav', 'sidebar')), pane = w.body.appendChild(mk('div', 'pane'));
  const SECTIONS = { appearance: ['Appearance', '🌓'], dock: ['Desktop & Dock', '🧭'], wallpaper: ['Wallpaper', '🏞️'], security: ['Sign-in & Security', '🔐'], about: ['About', 'ℹ️'] };
  const row = (label, control, hint) => { const r = mk('div', 'set-row'); r.append(mk('span', '', label), control); if (hint) r.title = hint; return r; };
  const toggle = (val, fn) => { const t = Object.assign(mk('input', 'switch'), { type: 'checkbox', checked: val }); t.onchange = () => fn(t.checked); return t; };
  const select = (opts, val, fn) => { const s = mk('select'); for (const [v, l] of opts) s.append(Object.assign(mk('option', '', l), { value: v, selected: v === val })); s.onchange = () => fn(s.value); return s; };
  const slider = (min, max, val, fn) => { const r = Object.assign(mk('input'), { type: 'range', min, max, value: val }); r.oninput = () => fn(+r.value); return r; };
  const set = (k, v) => { PREFS[k] = v; savePrefs(); renderDock(); };
  w.show = sec => {
    side.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.s === sec));
    pane.replaceChildren(mk('h2', '', SECTIONS[sec][0]));
    const group = pane.appendChild(mk('div', 'set-group'));
    if (sec === 'appearance') {
      const pick = mk('div', 'appearance-pick');
      for (const [v, l] of [['light', 'Light'], ['dark', 'Dark'], ['auto', 'Auto']]) { const b = pick.appendChild(btn('', () => { set('appearance', v); w.show(sec); }, 'ap-opt' + (PREFS.appearance === v ? ' on' : ''))); b.append(mk('span', 'ap-swatch ' + v), mk('span', '', l)); }
      group.append(row('Appearance', pick),
        row('Layout', select([['auto', 'Automatic'], ['mac', 'Desktop'], ['ios', 'Phone']], PREFS.layout, v => { set('layout', v); dispatchEvent(new Event('resize')); }),
          'Automatic: the phone layout on phones, the desktop on computers and tablets. Saved for this device only.'));
    } else if (sec === 'dock') {
      group.append(row('Size', slider(36, 72, PREFS.dockSize, v => set('dockSize', v))), row('Magnification', toggle(PREFS.magnify, v => set('magnify', v))), row('Magnified size', slider(56, 128, PREFS.magnifySize, v => set('magnifySize', v))),
        row('Automatically hide and show the Dock', toggle(PREFS.autohide, v => set('autohide', v))), row('Double-click a window’s title bar to', select([['zoom', 'Zoom'], ['minimize', 'Minimize']], PREFS.dblclick, v => set('dblclick', v))),
        row('Minimize windows using', select([['scale', 'Scale Effect']], 'scale', () => {}), 'The Genie effect needs real window warping, which a web page can’t do'));
      const g2 = pane.appendChild(mk('div', 'set-group'));
      g2.append(row('Overview', mk('span', 'hint', 'F3 or Ctrl-↑')), row('Application windows', mk('span', 'hint', 'Ctrl-↓')), row('Switch Spaces', mk('span', 'hint', 'Ctrl-← / Ctrl-→, or swipe on the desktop')), row('Apps', mk('span', 'hint', 'F4')), row('Search', mk('span', 'hint', 'Ctrl-Space')), row('App switcher', mk('span', 'hint', 'Option-Tab (⌘-Tab is kept by your computer)')));
    } else if (sec === 'wallpaper') {
      const grid = group.appendChild(mk('div', 'wp-grid'));
      for (const [v, l] of Object.entries(WALLPAPERS)) { const b = grid.appendChild(btn('', () => { set('wallpaper', v); w.show(sec); }, 'wp' + (PREFS.wallpaper === v ? ' on' : ''))); b.append(mk('span', 'wp-swatch'), mk('span', '', l)); b.firstChild.dataset.wallpaper = v; }
    } else if (sec === 'security') { // set on the server (see the README); shown here so you can check them
      const f = SYS.features || {}, ro = (SYS.drives || []).filter(d => d.ro);
      group.append(row('Mode', mk('span', 'hint', { safe: 'Safe: look only', standard: 'Standard', admin: 'Admin' }[f.mode] || '—'), 'DESKROOM_MODE: safe, standard or admin'),
        row('Two-factor sign-in', mk('span', 'hint', f.twoFactor ? 'On' : 'Off'), f.twoFactor ? 'DESKROOM_2FA=0 turns it off' : 'DESKROOM_2FA=1 turns it on'),
        row('Who can connect', mk('span', 'hint', { private: 'Private networks', list: 'Your list', any: 'Anyone' }[f.allow] || '—'), 'DESKROOM_ALLOW: addresses, or any'),
        row('Terminal', mk('span', 'hint', f.terminal === false ? 'Off' : 'On'), 'DESKROOM_TERMINAL: on or off'),
        row('Docker', mk('span', 'hint', { off: 'Off', read: 'View only', full: 'Full control' }[f.docker] || 'Full control'), 'DESKROOM_DOCKER: off, read or full'),
        row('Read-only drives', mk('span', 'hint', ro.map(d => `${d.label} (${d.id}:)`).join(', ') || 'None'), 'Add :ro to a drive in DESKROOM_DRIVES'));
      pane.append(mk('p', 'hint', 'These are set where Deskroom runs. DESKROOM_MODE sets them all at once; DESKROOM_2FA, DESKROOM_ALLOW, DESKROOM_TERMINAL, DESKROOM_DOCKER and DESKROOM_DRIVES change one each.'));
      pane.appendChild(mk('div', 'set-group')).append(row('This browser', btn('Sign Out', () => signOut(), 'get')),
        row('Every browser, and every open terminal', btn('Sign Out Everywhere', () => signOut(true), 'get danger')));
    } else {
      const s = SYS;
      for (const [k, val] of [['Name', s.hostname], ['Chip', `${s.cpu?.count}-core ${s.cpu?.model}`], ['Memory', fmtSize(s.totalmem)], ['System', `${s.platform} ${s.release} (${s.arch})`], ['User', s.user], ['Uptime', dur(s.uptime)]]) group.append(row(k, mk('span', 'hint', val)));
      const g2 = pane.appendChild(mk('div', 'set-group'));
      for (const d of s.drives || []) g2.append(row(`${d.label} (${d.id}:) — ${d.path}`, meter(d.total - d.free, d.total)));
    }
  };
  for (const [k, [l, ic]] of Object.entries(SECTIONS)) { const b = side.appendChild(btn('', () => w.show(k))); b.dataset.s = k; b.append(mk('span', 'side-ico', ic), l); }
  w.show(section);
}
function forceQuit() {
  const w = openWindow('Force Quit Applications', '⚠️', { width: 380, height: 360, app: 'about', minW: 320 });
  w.body.classList.add('forcequit');
  w.body.append(mk('p', '', 'If an app doesn’t respond for a while, select its name and click Force Quit.'));
  const list = w.body.appendChild(mk('div', 'fq-list'));
  let pick = null;
  const render = () => list.replaceChildren(...[...running].filter(k => k !== 'finder' && appInfo(k)).map(k => { const r = mk('div', 'fq-row' + (k === pick ? ' on' : '')); r.append(appIconEl(appInfo(k).icon, appInfo(k).tile), mk('span', '', appInfo(k).name)); r.onclick = () => { pick = k; render(); }; return r; }));
  render();
  w.body.append(btn('Force Quit', () => { if (pick) { quitApp(pick, true); pick = null; render(); } }, 'get'));
}
function shortcutsHelp() {
  const w = openWindow('Keyboard Shortcuts', '⌨️', { width: 480, height: 560, app: 'about' });
  w.body.classList.add('shortcuts');
  const rows = [['Search', 'Ctrl-Space'], ['Overview', 'F3 · Ctrl-↑'], ['App windows', 'Ctrl-↓'], ['Apps', 'F4'], ['Switch Spaces', 'Ctrl-← / Ctrl-→'], ['Switch apps', '⌥-Tab'], ['Windows of the app', '⌥-`'], ['Minimize', '⌘M / Ctrl-M'], ['Hide app', '⌘H / Ctrl-H'], ['Quit app', 'Ctrl-Q'], ['Full screen', 'Ctrl-⌘-F / Ctrl-⇧-F'], ['Settings', '⌘, / Ctrl-,'], ['—', ''], ['Files: rename', 'Return'], ['Open', '⌘O · ⌘↓ · double-click'], ['Enclosing folder', '⌘↑'], ['Back / Forward', '⌘[ / ⌘]'], ['Move to Trash', '⌘⌫ · Delete'], ['Peek', 'Space'], ['Get Info', '⌘I'], ['Duplicate', '⌘D'], ['Copy / Cut / Paste', '⌘C / ⌘X / ⌘V'], ['Icons / List', '⌘1 / ⌘2'], ['Copy while dragging', '⌥ (Option)']];
  const t = w.body.appendChild(mk('div', 'info-rows'));
  for (const [k, v] of rows) t.append(mk('div', 'info-k', k), mk('div', 'info-v', v));
  w.body.append(mk('p', 'hint', 'On Windows and Linux keyboards, Ctrl works wherever ⌘ is shown. A web page never receives ⌘-Tab, ⌘-Space, ⌘-W or ⌘-Q: your computer keeps those.'));
}

/* ---------- Apps ---------- */
const launchpadApps = () => [...['finder', 'notes', 'terminal', 'docker', 'settings'].map(appInfo), ...SRV.map(s => appInfo('srv:' + s.id))].filter(Boolean);
function toggleLaunchpad() {
  const lp = $('#launchpad');
  if (!lp.hidden) return closeOverlays();
  closeOverlays(); closeMenus(); if (mc) exitMC();
  const search = Object.assign(mk('input', 'lp-search'), { type: 'search', placeholder: 'Search', ariaLabel: 'Search apps' });
  const strip = mk('div', 'lp-strip'), dots = mk('div', 'lp-dots');
  lp.replaceChildren(search, strip, dots);
  let page = 0, pages = 1;
  const render = () => {
    const q = search.value.trim().toLowerCase(), list = launchpadApps().filter(a => !q || a.name.toLowerCase().includes(q));
    const cols = Math.max(3, Math.min(7, Math.floor((innerWidth - 80) / 130))), rows = Math.max(3, Math.min(5, Math.floor((innerHeight - 210) / 130))), per = cols * rows;
    pages = Math.max(1, Math.ceil(list.length / per)); page = Math.min(page, pages - 1);
    strip.replaceChildren(...Array.from({ length: pages }, (_, i) => {
      const pg = mk('div', 'lp-page');
      pg.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
      pg.append(...list.slice(i * per, (i + 1) * per).map(a => { const b = btn('', () => { closeOverlays(); launchApp(a.key); }, 'lp-app'); b.append(appIconEl(a.icon, a.tile), mk('span', '', a.name)); return b; }));
      return pg;
    }));
    dots.replaceChildren(...(pages > 1 ? Array.from({ length: pages }, (_, i) => btn('', () => go(i), 'lp-dot' + (i === page ? ' on' : ''), `Page ${i + 1}`)) : []));
    strip.style.transform = `translateX(${-page * 100}%)`;
  };
  const go = i => { page = Math.max(0, Math.min(pages - 1, i)); render(); };
  search.oninput = () => { page = 0; render(); };
  search.onkeydown = e => { if (e.key === 'Enter') strip.querySelector('.lp-app')?.click(); if (e.key === 'ArrowRight' && !search.value) go(page + 1); if (e.key === 'ArrowLeft' && !search.value) go(page - 1); };
  let acc = 0;
  lp.onwheel = e => { acc += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY; if (Math.abs(acc) > 80) { go(page + Math.sign(acc)); acc = 0; } };
  lp.onclick = e => { if (e.target === lp || e.target.classList.contains('lp-page') || e.target === strip) closeOverlays(); };
  lp.hidden = false;
  lp.classList.remove('closing');
  render();
  if (!tapped()) search.focus();
}

/* ---------- Search ---------- */
function toggleSpotlight() {
  const sp = $('#spotlight');
  if (!sp.hidden) return closeOverlays();
  closeOverlays(); closeMenus();
  const bar = mk('div', 'sp-bar'), input = Object.assign(mk('input', 'sp-input'), { type: 'text', placeholder: 'Search', ariaLabel: 'Search', spellcheck: false }), results = mk('div', 'sp-results');
  bar.append(mk('span', 'sp-glass', '⌕'), input);
  sp.replaceChildren(bar, results);
  sp.hidden = false;
  let items = [], sel = 0, seq = 0, files = [];
  const draw = () => {
    results.hidden = !items.length;
    let last = null;
    results.replaceChildren(...items.flatMap((it, i) => {
      const out = [];
      if (it.group !== last) { out.push(mk('div', 'sp-group', it.group)); last = it.group; }
      const r = mk('div', 'sp-row' + (i === sel ? ' on' : ''));
      r.append(appIconEl(it.icon, it.tile), mk('span', 'sp-title', it.title), mk('span', 'sp-sub', it.sub || ''));
      r.onclick = () => { closeOverlays(); it.open(); };
      r.onpointerenter = () => { sel = i; [...results.querySelectorAll('.sp-row')].forEach((x, j) => x.classList.toggle('on', j === i)); };
      out.push(r);
      return out;
    }));
  };
  const compute = () => {
    const q = input.value.trim().toLowerCase();
    if (!q) { items = []; return draw(); }
    const apps = launchpadApps().filter(a => a.name.toLowerCase().includes(q)).sort((a, b) => a.name.toLowerCase().indexOf(q) - b.name.toLowerCase().indexOf(q)).slice(0, 6)
      .map(a => ({ group: 'Applications', icon: a.icon, tile: a.tile, title: a.name, open: () => launchApp(a.key) }));
    const fl = files.map(f => ({ group: f.dir ? 'Folders' : 'Documents', icon: f.dir ? '📁' : ICON[kind(f)] || '📄', title: f.name, sub: winPath(parent(f.path)), open: () => (f.dir ? finder(f.path) : openItem(f.path, f)), reveal: () => finder(parent(f.path)) }));
    items = [...apps, ...fl.filter(f => f.group === 'Folders'), ...fl.filter(f => f.group === 'Documents')];
    if (items.length) items = [{ ...items[0], group: 'Top Hit' }, ...items.slice(1)];
    sel = 0; draw();
  };
  let t;
  input.oninput = () => {
    files = files.filter(f => f.name.toLowerCase().includes(input.value.trim().toLowerCase()));
    compute(); clearTimeout(t);
    const q = input.value.trim(), mine = ++seq;
    if (q.length >= 2) t = setTimeout(async () => { const r = await api('fs/search', { q }).catch(() => []); if (mine === seq) { files = r; compute(); } }, 180);
  };
  input.onkeydown = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(1, items.length); draw(); }
    if (e.key === 'Enter' && items[sel]) { e.preventDefault(); const it = items[sel]; closeOverlays(); (e.metaKey || e.ctrlKey) && it.reveal ? it.reveal() : it.open(); } // ⌘↩ shows it in Files
  };
  input.focus();
}
function closeOverlays() {
  const lp = $('#launchpad');
  if (!lp.hidden && !lp.classList.contains('closing')) { lp.classList.add('closing'); setTimeout(() => { lp.hidden = true; lp.classList.remove('closing'); }, 180); }
  $('#spotlight').hidden = true;
  const ql = $('#ql');
  if (!ql.hidden) { ql.hidden = true; ql.replaceChildren(); qlFor?.container.focus(); }
}

/* ---------- Notifications (click the clock) and Quick Settings ---------- */
async function toggleNC(today) {
  const nc = $('#nc');
  $('#cc').hidden = true;
  if (!nc.hidden) return void (nc.hidden = true);
  nc.classList.toggle('ios-today', !!today);
  if (isIOS()) $('#banners').replaceChildren(); // pulling the panel down takes the banners into it, as on iOS
  if (isIOS() && !today) return iosNotifications(nc); // iPhone: the Lock Screen look; the widgets live in Today View
  try { SYS = await api('sys'); } catch {}
  const d = new Date(), first = new Date(d.getFullYear(), d.getMonth(), 1), days = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const cal = mk('div', 'widget cal');
  cal.append(mk('div', 'w-title', d.toLocaleString([], { month: 'long', year: 'numeric' })));
  const grid = cal.appendChild(mk('div', 'cal-grid'));
  for (const wd of ['S', 'M', 'T', 'W', 'T', 'F', 'S']) grid.append(mk('span', 'cal-wd', wd));
  for (let i = 0; i < first.getDay(); i++) grid.append(mk('span'));
  for (let i = 1; i <= days; i++) grid.append(mk('span', i === d.getDate() ? 'today' : '', i));
  const srv = mk('div', 'widget');
  srv.append(mk('div', 'w-title', SYS.hostname || 'Server'), mk('div', 'w-big', `Load ${SYS.loadavg?.[0]?.toFixed(2) ?? '–'}`), meterRow('Memory', SYS.totalmem - SYS.freemem, SYS.totalmem), ...(SYS.drives || []).map(x => meterRow(`${x.label} (${x.id}:)`, x.total - x.free, x.total)));
  const notes = mk('div', 'widget notes');
  notes.append(mk('div', 'w-title', 'Notifications'), ...(NOTES.length ? NOTES.slice(0, 8).map(n => { const r = mk('div', 'note'); r.append(appIconEl(n.icon), mk('b', '', n.title), mk('span', '', n.body)); return r; }) : [mk('div', 'hint', 'No notifications')]));
  nc.replaceChildren(cal, srv, ...(isIOS() ? [] : [notes])); // iPhone: notifications have their own panel
  nc.hidden = false;
}
// iPhone Quick Settings: modules on a 4-column grid, like iOS (only real controls: nothing pretends to switch Wi-Fi)
async function iosControlCenter(cc) {
  const go = fn => () => { cc.hidden = true; fn(); };
  const round = (glyph, label, fn, on, cls = '') => { const b = btn('', fn, 'ioscc-btn' + (on ? ' on' : '') + (cls ? ' ' + cls : ''), label); b.setAttribute('aria-label', label); b.append(mk('span', '', glyph)); return b; };
  const dark = document.documentElement.dataset.theme === 'dark';
  const conn = mk('div', 'ioscc-mod ioscc-2x2');
  conn.append(...[
    round(dark ? '🌙' : '☀️', dark ? 'Dark Mode: on' : 'Dark Mode: off', () => { PREFS.appearance = dark ? 'light' : 'dark'; savePrefs(); cc.hidden = true; toggleCC(); }, dark),
    round('⌕', 'Search', go(() => toggleSpotlight())),
    round('📁', 'Files', go(() => iosOpen('finder'))),
    SYSAPPS.terminal && round('>_', 'Terminal', go(() => iosOpen('terminal')), false, 'mono')].filter(Boolean));
  const srv = btn('', go(() => aboutServer()), 'ioscc-mod ioscc-2x2 ioscc-server', 'About This Server');
  srv.append(mk('span', 'ioscc-sub', 'Server'), mk('b', 'ioscc-big', '…'), mk('span', 'ioscc-sub', ''));
  const row = [round('🗒️', 'Notes', go(() => iosOpen('notes'))), SYSAPPS.docker && round('🐳', 'Docker', go(() => iosOpen('docker'))), round('⚙️', 'Settings', go(() => iosOpen('settings'))), round('🗂️', 'Recent Apps', go(() => appSwitcher()))].filter(Boolean);
  cc.replaceChildren(conn, srv, ...row.map(b => { b.classList.add('ioscc-1x1'); return b; }));
  cc.hidden = false;
  try {
    SYS = await api('sys');
    srv.children[0].textContent = SYS.hostname || 'Server';
    srv.children[1].textContent = `Load ${SYS.loadavg?.[0]?.toFixed(2) ?? '–'}`;
    srv.children[2].textContent = `Memory ${Math.round(((SYS.totalmem - SYS.freemem) / SYS.totalmem) * 100)}%`;
  } catch { srv.children[1].textContent = 'Offline'; }
}
// iPhone Notifications: date and big clock, then the notifications as stacked cards
function iosNotifications(nc) {
  const d = new Date(), head = mk('div', 'ios-lock');
  head.append(mk('div', 'ios-lock-date', d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })), mk('div', 'ios-lock-time', d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, '')));
  const list = mk('div', 'ios-notes');
  if (NOTES.length) list.append(mk('div', 'ios-notes-h', 'Notifications'));
  for (const n of NOTES.slice(0, 20)) {
    const r = list.appendChild(mk('div', 'ios-note')), t = mk('div', 'ios-note-text');
    t.append(mk('b', '', n.title), mk('span', 'ios-note-when', fmtAgo(n.at)), mk('span', 'ios-note-body', n.body));
    r.append(appIconEl(n.icon), t);
  }
  list.append(mk('div', 'ios-notes-end', NOTES.length ? 'No Older Notifications' : 'No Notifications'));
  nc.replaceChildren(head, list);
  nc.hidden = false;
}
const fmtAgo = t => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'now' : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : new Date(t).toLocaleDateString(); };
const meterRow = (label, used, total) => { const r = mk('div', 'w-meter'); r.append(mk('span', '', `${label} · ${Math.round((used / total) * 100)}%`)); r.appendChild(mk('div', 'meter')).appendChild(mk('div')).style.width = (used / total) * 100 + '%'; return r; };
function toggleCC() {
  const cc = $('#cc');
  $('#nc').hidden = true;
  if (!cc.hidden) return void (cc.hidden = true);
  if (isIOS()) return iosControlCenter(cc);
  const tileT = (icon, label, on, fn) => { const b = btn('', fn, 'cc-tile' + (on ? ' on' : '')); b.append(mk('span', 'cc-ico', icon), mk('span', '', label)); return b; };
  const dark = document.documentElement.dataset.theme === 'dark';
  const re = () => { cc.hidden = true; toggleCC(); };
  const size = Object.assign(mk('input'), { type: 'range', min: 36, max: 72, value: PREFS.dockSize, ariaLabel: 'Dock size' });
  size.oninput = () => { PREFS.dockSize = +size.value; savePrefs(); renderDock(); };
  const sizeBox = mk('div', 'cc-slider');
  sizeBox.append(mk('span', '', 'Dock'), size);
  const mac = !isIOS(); // the Dock, magnification and Overview exist only in the Mac layout
  cc.replaceChildren(
    tileT(dark ? '🌙' : '☀️', dark ? 'Dark Mode' : 'Light Mode', dark, () => { PREFS.appearance = dark ? 'light' : 'dark'; savePrefs(); re(); }),
    ...(mac ? [tileT('🔍', 'Magnification', PREFS.magnify, () => { PREFS.magnify = !PREFS.magnify; savePrefs(); re(); }),
      tileT('🫥', 'Hide Dock', PREFS.autohide, () => { PREFS.autohide = !PREFS.autohide; savePrefs(); renderDock(); re(); }),
      tileT('🧩', 'Overview', false, () => { cc.hidden = true; missionControl(); }), sizeBox] : []),
    tileT('⚙️', isIOS() ? 'Settings' : 'Settings…', false, () => { cc.hidden = true; settingsApp(); }),
  );
  cc.hidden = false;
}
