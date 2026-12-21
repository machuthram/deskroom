// Deskroom: a macOS-style desktop in the browser, over this server's drives.
// Files load in order: core (helpers, prefs, dialogs) → wm (windows, Dock, menu bar, Spaces) → finder → apps → boot.
const $ = s => document.querySelector(s);
const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
let SYS = {};
let DESKTOP = '/C/Desktop'; // the folder the desktop shows; the server's choice (SYS.desktop) replaces it at boot

async function api(op, params = {}, method = 'GET', body) {
  const r = await fetch(`/api/${op}?${new URLSearchParams(params)}`, { method, body, headers: { 'X-Deskroom': '1' } });
  if (r.status === 401 && op !== 'logout') signedOut(); // signed out on another device, or unused for a week
  if (!r.ok) throw Object.assign(new Error((await r.text()) || r.statusText), { status: r.status });
  return (r.headers.get('content-type') || '').includes('json') ? r.json() : r.text();
}
const fileUrl = (p, dl) => `/api/fs/read?${new URLSearchParams(dl ? { path: p, dl: 1 } : { path: p })}`;
const join = (d, n) => (d === '/' ? '' : d) + '/' + n;
const parent = p => p.replace(/\/[^/]+$/, '') || '/';
// paths are /<drive letter>/…; "/" is the computer, "/Trash" every drive's trash
const driveLabel = id => { const d = SYS.drives?.find(x => x.id === id); return d ? `${d.label} (${id}:)` : `${id}:`; };
const base = p => (p === '/' ? SYS.hostname || 'Computer' : p === '/Trash' ? 'Trash' : /^\/[A-Z]$/.test(p) ? driveLabel(p[1]) : p.split('/').pop());
const inTrash = p => (SYS.drives || []).some(d => d.trash && p.startsWith(d.trash + '/'));
const ext = n => ((/\.([^./]+)$/.exec(n) || [])[1] || '').toLowerCase();
const KIND = {};
for (const [k, list] of Object.entries({ image: 'png jpg jpeg gif webp avif svg bmp ico', video: 'mp4 m4v webm ogv mov', audio: 'mp3 wav ogg opus flac m4a aac', pdf: 'pdf', link: 'url', text: 'txt md json js ts css html xml yml yaml toml ini sh py csv log conf env' }))
  list.split(' ').forEach(e => (KIND[e] = k));
const ICON = { dir: '📁', image: '🖼️', video: '🎬', audio: '🎵', pdf: '📕', file: '📄', text: '📝', link: '🌐' };
const kind = it => (it.dir ? 'dir' : KIND[ext(it.name)] || 'file');
const KIND_NAME = { dir: 'Folder', image: 'Image', video: 'Movie', audio: 'Audio', pdf: 'PDF document', text: 'Plain Text', link: 'Web shortcut', file: 'Document' };
const fmtSize = n => (n < 1000 ? n + ' bytes' : n < 1e6 ? (n / 1e3).toFixed(0) + ' KB' : n < 1e9 ? (n / 1e6).toFixed(1) + ' MB' : (n / 1e9).toFixed(1) + ' GB'); // decimal units, as macOS shows them
const TIME_F = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' }), DATE_F = new Intl.DateTimeFormat([], { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }); // made once: a 3,000-item list formats 3,000 dates
const fmtDate = ms => { const d = new Date(ms); return d.toDateString() === new Date().toDateString() ? `Today at ${TIME_F.format(d)}` : DATE_F.format(d); };
let lastPointer = 'mouse';
addEventListener('pointerdown', e => (lastPointer = e.pointerType), true);
const tapped = () => lastPointer === 'touch'; // touch: one tap opens, long-press is the menu
const isPhone = () => PREFS.layout === 'mac' ? false : PREFS.layout === 'ios' ? true // chosen in Settings → Appearance
  : matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600; // automatic: the device, not the window — a touch screen with a phone-sized short side; computers and tablets get the desktop
const isIOS = () => document.body.classList.contains('ios'); // phones get the iPhone-style shell, computers the Mac one
const typing = e => e.target.closest?.('input, textarea, [contenteditable], .xterm');
// an app icon: an image path, or an emoji on a coloured rounded tile
function appIconEl(icon, tile) {
  if (icon instanceof Element) return icon.cloneNode(true);
  if (typeof icon === 'string' && icon.includes('/')) return Object.assign(mk('img', 'aicon'), { src: icon, alt: '', draggable: false });
  const t = mk('span', 'aicon tile ' + (tile || ''), icon);
  return t;
}

/* ---------- preferences (kept per browser) ---------- */
const PREFS = Object.assign({ appearance: 'auto', layout: 'auto', dockSize: 50, magnify: true, magnifySize: 84, autohide: false, wallpaper: 'dusk', dblclick: 'zoom', dock: null }, (() => { try { return JSON.parse(localStorage.getItem('deskroom.prefs')) || {}; } catch { return {}; } })());
function savePrefs() { try { localStorage.setItem('deskroom.prefs', JSON.stringify(PREFS)); } catch {} applyPrefs(); }
const darkMQ = matchMedia('(prefers-color-scheme: dark)');
function applyPrefs() {
  const dark = PREFS.appearance === 'dark' || (PREFS.appearance === 'auto' && darkMQ.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.dataset.wallpaper = PREFS.wallpaper;
  document.documentElement.style.setProperty('--dock-size', (isPhone() ? 44 : PREFS.dockSize) + 'px');
  document.body?.classList.toggle('dock-autohide', !!PREFS.autohide);
  document.body?.classList.toggle('ios', isPhone());
}
darkMQ.addEventListener('change', applyPrefs);

/* ---------- macOS-style alerts: promises instead of the browser's own dialogs ---------- */
function sheet({ title, message, input, buttons, icon = '⚠️' }) {
  return new Promise(resolve => {
    const back = $('#dialogs').appendChild(mk('div', 'alert-back')), box = back.appendChild(mk('div', 'alert'));
    box.setAttribute('role', 'alertdialog');
    box.append(mk('div', 'alert-icon', icon), mk('div', 'alert-title', title));
    if (message) box.append(mk('div', 'alert-msg', message));
    let field;
    if (input != null) { field = box.appendChild(Object.assign(mk('input', 'alert-input'), { value: input })); }
    const row = box.appendChild(mk('div', 'alert-buttons'));
    const done = v => { back.remove(); removeEventListener('keydown', keys, true); resolve(v); };
    const bs = buttons.map(([label, value, cls]) => { const b = row.appendChild(mk('button', cls || '', label)); b.onclick = () => done(value === 'input' ? field.value : value); return b; });
    const keys = e => {
      if (e.key === 'Escape') { e.stopPropagation(); done(null); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); bs.find(b => b.classList.contains('default'))?.click(); }
    };
    addEventListener('keydown', keys, true);
    if (field) { field.focus(); const dot = field.value.lastIndexOf('.'); field.setSelectionRange(0, dot > 0 ? dot : field.value.length); }
    else bs.find(b => b.classList.contains('default'))?.focus();
  });
}
const dlg = {
  alert: (title, message) => sheet({ title, message, buttons: [['OK', true, 'default']] }),
  confirm: (title, message, { ok = 'OK', danger } = {}) => sheet({ title, message, buttons: [['Cancel', false], [ok, true, danger ? 'default danger' : 'default']] }),
  prompt: (title, value = '', ok = 'OK') => sheet({ title, input: value, icon: '✏️', buttons: [['Cancel', null], [ok, 'input', 'default']] }),
};
const err = e => dlg.alert(e.status === 409 ? 'That name is already taken.' : 'Something went wrong.', e.message);
function checkName(name) { // returns an error message, or ''
  if (!name) return 'Please enter a name.';
  if (name.includes('/') || name === '.' || name === '..') return 'The name can’t contain “/”.';
  return '';
}
function btn(label, fn, cls = '', title) {
  const b = mk('button', cls, label);
  if (title) b.title = b.ariaLabel = title;
  b.type = 'button';
  if (fn) b.onclick = fn;
  return b;
}

/* ---------- notifications: a banner top-right, kept in Notifications ---------- */
const NOTES = [];
function notify(title, body = '', icon = '🔔', action) {
  NOTES.unshift({ title, body, icon, at: Date.now() });
  const n = $('#banners').appendChild(mk('div', 'banner'));
  n.append(appIconEl(icon), Object.assign(mk('div', 'banner-text'), { innerHTML: '' }));
  n.lastChild.append(mk('b', '', title), mk('span', '', body));
  n.onclick = () => { n.remove(); action?.(); };
  if (!action) setTimeout(() => { n.classList.add('out'); setTimeout(() => n.remove(), 400); }, 5000); // a banner with an action waits for you
}
