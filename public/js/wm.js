/* ---------- apps: what runs, what's in the Dock, what the menu bar shows ---------- */
// App keys: 'finder', 'terminal', 'settings', 'editor' (Text Editor), 'viewer' (Viewer), 'info', 'about',
// 'srv:<id>' (your server's web apps), 'web:<url>' (desktop .url shortcuts).
let SRV = []; // your server's apps (server-apps.json)
const SYSAPPS = {
  finder: ['Files', '🗂️', 'finder', () => finder()],
  launchpad: ['Apps', '', 'launchpad', () => toggleLaunchpad()],
  terminal: ['Terminal', '>_', 'terminal', () => terminalApp()],
  docker: ['Docker', '🐳', 'docker', () => dockerApp()],
  notes: ['Notes', '🗒️', 'notes', () => notesApp()],
  settings: ['Settings', '⚙️', 'settings', () => settingsApp()],
  editor: ['Text Editor', '📝', 'textedit', null],
  viewer: ['Viewer', '🖼️', 'preview', null],
  info: ['Get Info', 'ℹ️', 'settings', null],
  about: ['About This Server', '🖥️', 'settings', null],
};
function appInfo(key) {
  if (!key) return null;
  const s = SYSAPPS[key];
  if (s) return { key, name: (isIOS() && IOS_NAMES[key]) || s[0], icon: s[1], tile: s[2], launch: s[3] };
  if (key.startsWith('srv:')) { const a = SRV.find(x => x.id === key.slice(4)); return a && { key, name: a.name, icon: a.icon || '🌐', tile: 'web', launch: () => webApp(a.url, a.name, a.tab, key) }; }
  const w = wins.find(x => x.app === key); // web shortcuts are described by their window
  return w && { key, name: w.title, icon: '🌐', tile: 'web', launch: key.startsWith('web:') ? () => webApp(key.slice(4), w.title) : null };
}
const DOCK_DEFAULT = ['finder', 'launchpad', 'terminal', 'notes', 'docker', 'settings'];
const pinnable = k => !!SYSAPPS[k]?.[3] || /^srv:/.test(k); // only things the Dock can launch again
const dockPinned = () => ['finder', ...(PREFS.dock || DOCK_DEFAULT).filter(k => k !== 'finder' && pinnable(k))];
const running = new Set(['finder']); // apps stay running after their last window closes, as on a Mac
let appOrder = ['finder']; // most recently used first (the app switcher's order)
let activeApp = 'finder';

/* ---------- windows ---------- */
const wins = [];
let zTop = 10, nWin = 0, front = null;
const MB = () => $('#menubar').offsetHeight; // its layout height: true even while it's slid away in full screen
function area() { // where windows live: under the menu bar, above the Dock
  if (isIOS()) return { left: 0, top: 0, width: innerWidth, height: innerHeight }; // iPhone apps fill the screen (padding keeps the status bar clear)
  if (curSpace().full) return { left: 0, top: 0, width: innerWidth, height: innerHeight };
  const dockH = PREFS.autohide && !isPhone() ? 6 : $('#dock').offsetHeight + 8;
  return { left: 0, top: MB(), width: innerWidth, height: innerHeight - MB() - dockH };
}
// clicks inside an app's iframe never reach this page, so bring its window forward when focus moves into it
addEventListener('blur', () => setTimeout(() => {
  const w = document.activeElement?.tagName === 'IFRAME' && document.activeElement.closest('.window')?._win;
  if (w && w !== front) focusWin(w);
  closeMenus();
}));

function openWindow(title, icon, { width = 780, height = 500, app, toolbar = false, minW = 320, minH = 200 } = {}) {
  const el = mk('div', 'window'), bar = mk('div', 'titlebar' + (toolbar ? ' tall' : '')), lights = mk('div', 'lights');
  const toolsLeft = mk('div', 'wtools left'), t = mk('div', 'wtitle'), toolsRight = mk('div', 'wtools right'), body = mk('div', 'window-body');
  const [bClose, bMin, bZoom] = [['close', 'Close'], ['min', 'Minimize'], ['zoom', 'Zoom (⌥-click: Full Screen)']].map(([k, l]) => { const b = lights.appendChild(mk('button', 'light l-' + k)); b.title = b.ariaLabel = l; b.type = 'button'; return b; });
  bar.append(lights, toolsLeft, t, toolsRight);
  el.append(bar, body, ...['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map(d => { const h = mk('div', 'rz rz-' + d); h.dataset.d = d; return h; }));
  const sp = curSpace();
  sp.el.append(el);
  const a = area(), w0 = Math.min(width, a.width - 20), h0 = Math.min(height, a.height - 20), off = (nWin++ % 8) * 26;
  Object.assign(el.style, { width: w0 + 'px', height: h0 + 'px', left: Math.max(0, Math.min((a.width - w0) / 2 - 60 + off, a.width - w0)) + 'px', top: Math.max(a.top, Math.min(a.top + 30 + off, a.top + a.height - h0)) + 'px' });
  const win = { el, body, bar, toolsLeft, toolsRight, icon, title, app: app || `win${nWin}`, sp, minimized: false, hiddenApp: false, zoomed: null, onclose: null, canClose: null, minW, minH };
  el._win = win;
  win.setTitle = s => { win.title = s; t.textContent = s; if (front === win) renderMenubar(); renderDock(); };
  win.close = () => {
    wins.splice(wins.indexOf(win), 1);
    win.onclose?.();
    if (win.app !== 'finder' && !wins.some(x => x.app === win.app)) running.delete(win.app); // closing an app's last window closes the app
    el.animate([{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.95)' }], { duration: 150, easing: 'ease-in' }).onfinish = () => el.remove();
    if (win.full) exitFullScreen(win, true);
    if (front === win) activateTop(); else { renderDock(); renderMenubar(); }
  };
  win.tryClose = async () => { if (win.canClose && !(await win.canClose())) return; win.close(); };
  wins.push(win);
  running.add(win.app);
  el.addEventListener('pointerdown', () => front !== win && !document.body.classList.contains('mc') && focusWin(win));
  bClose.onclick = () => win.tryClose();
  bMin.onclick = () => minimizeWin(win);
  bZoom.onclick = e => (e.altKey ? toggleFullScreen(win) : toggleZoom(win));
  let hoverT; // hold the pointer on the green button: Move & Resize, as on macOS Sequoia
  bZoom.onpointerenter = e => { if (e.pointerType !== 'mouse') return; hoverT = setTimeout(() => { const r = bZoom.getBoundingClientRect(); showMenu(tileMenu(win), { x: r.left, y: r.bottom + 4 }); }, 700); };
  bZoom.onpointerleave = () => clearTimeout(hoverT);
  bar.ondblclick = e => { if (e.target.closest('button, input, .wtools button')) return; PREFS.dblclick === 'minimize' ? minimizeWin(win) : toggleZoom(win); };
  dragWindow(win);
  if (isPhone()) { fit(win, area()); history.pushState({ deskroomWindow: true }, ''); } // so Android's back button closes it
  focusWin(win);
  win.setTitle(title);
  if (isIOS()) iosAppear(win); // zooms out of its home-screen icon
  else el.animate([{ opacity: 0, transform: 'scale(.94)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 190, easing: 'cubic-bezier(.2,.9,.3,1)' });
  return win;
}
const fit = (w, r) => Object.assign(w.el.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
const geom = w => ({ left: w.el.offsetLeft, top: w.el.offsetTop, width: w.el.offsetWidth, height: w.el.offsetHeight });
// geometry changes glide, like macOS zoom and tiling
function glide(w, r) { w.el.classList.add('glide'); fit(w, r); setTimeout(() => w.el.classList.remove('glide'), 260); }
function toggleZoom(w) {
  if (w.full) return;
  if (isPhone()) { w.phoneFull = !w.phoneFull; fit(w, w.phoneFull ? { left: 0, top: 0, width: innerWidth, height: innerHeight } : area()); return syncFull(); } // phones: already filling the space; this hides the bars too
  if (w.zoomed) { glide(w, w.zoomed); w.zoomed = null; }
  else { w.zoomed = geom(w); glide(w, area()); }
}
function tile(w, where) {
  const a = area(), half = Math.round(a.width / 2);
  if (!w.zoomed) w.zoomed = geom(w);
  if (where === 'fill') return glide(w, a);
  if (where === 'center') { const g = w.zoomed, width = Math.min(g.width, a.width), height = Math.min(g.height, a.height); w.zoomed = null; return glide(w, { left: (a.width - width) / 2, top: a.top + (a.height - height) / 2, width, height }); } // never under the menu bar
  glide(w, { left: where === 'left' ? 0 : half, top: a.top, width: half, height: a.height });
}
const tileMenu = w => [
  { label: w.full ? 'Exit Full Screen' : 'Enter Full Screen', action: () => toggleFullScreen(w) }, '-',
  { label: 'Move & Resize', disabled: true },
  { label: '    Left', action: () => tile(w, 'left') }, { label: '    Right', action: () => tile(w, 'right') },
  { label: '    Fill', action: () => tile(w, 'fill') }, { label: '    Center', action: () => tile(w, 'center') },
];

function focusWin(w) {
  if (w.sp !== curSpace()) switchSpace(spaces.indexOf(w.sp));
  if (w.minimized) return restoreWin(w);
  w.hiddenApp = w.el.hidden = false;
  w.el.style.zIndex = ++zTop;
  front = w;
  wins.forEach(x => x.el.classList.toggle('active', x === w));
  setActiveApp(w.app);
  syncFull();
}
function setActiveApp(key) {
  activeApp = key;
  appOrder = [key, ...appOrder.filter(k => k !== key)];
  renderMenubar(); renderDock();
}
// the next window down (on this Space) becomes active; with none, Files does — like clicking the desktop
function activateTop() {
  const next = wins.filter(x => x.sp === curSpace() && !x.minimized && !x.hiddenApp).sort((a, b) => b.el.style.zIndex - a.el.style.zIndex)[0];
  if (next) return focusWin(next);
  focusDesktop();
}
// clicking the desktop: no window is in front any more (their buttons grey out) and Files is the active app
function focusDesktop() {
  front = null;
  wins.forEach(x => x.el.classList.remove('active'));
  setActiveApp('finder');
  syncFull();
}
// the menu bar and Dock tuck away for a full-screen Space, or a window a phone has expanded to the whole screen
const syncFull = () => { document.body.classList.toggle('in-full', !!(curSpace()?.full || (front?.phoneFull && !front.minimized))); if (isIOS()) iosSync(); };
// Dock click / app switcher: all of the app's windows come forward together
function activateApp(key) {
  const mine = wins.filter(w => w.app === key && !w.minimized);
  if (!mine.length) return;
  const here = mine.filter(w => w.sp === curSpace());
  const list = (here.length ? here : mine.filter(w => w.sp === mine.sort((a, b) => b.el.style.zIndex - a.el.style.zIndex)[0].sp)).sort((a, b) => a.el.style.zIndex - b.el.style.zIndex);
  list.forEach(w => { w.hiddenApp = w.el.hidden = false; });
  list.forEach(focusWin);
}
// minimizing shrinks the window into its spot in the Dock (macOS "Scale effect")
async function minimizeWin(w) {
  if (w.minimized || w.full) return;
  w.minimized = true;
  renderDock();
  const from = w.el.getBoundingClientRect(), to = isIOS() ? iosIconRect(w.app) : $(`#dock [data-win="${wins.indexOf(w)}"]`)?.getBoundingClientRect(); // iPhone: back into its icon
  if (to) {
    w.el.style.transformOrigin = '0 0';
    await w.el.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width}, ${to.height / from.height})`, opacity: 0.2 }], { duration: 320, easing: 'cubic-bezier(.45,0,.75,.6)' }).finished.catch(() => {});
  }
  if (w.minimized && !document.body.classList.contains('ios-switching')) w.el.hidden = true; // the app switcher may have opened (or the app come back) while it animated
  if (front === w) activateTop(); else renderDock();
}
async function restoreWin(w) {
  const to = isIOS() ? iosIconRect(w.app) : $(`#dock [data-win="${wins.indexOf(w)}"]`)?.getBoundingClientRect();
  if (w.sp !== curSpace() && !w.full) { w.sp = curSpace(); w.sp.el.append(w.el); } // comes back on the Space you're on
  w.minimized = false;
  w.el.hidden = false;
  focusWin(w);
  if (to) {
    const from = w.el.getBoundingClientRect();
    w.el.style.transformOrigin = '0 0';
    w.el.animate([{ transform: `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width}, ${to.height / from.height})`, opacity: 0.2 }, { transform: 'none', opacity: 1 }], { duration: 300, easing: 'cubic-bezier(.25,.4,.55,1)' });
  }
}
function hideApp(key) {
  wins.filter(w => w.app === key && !w.minimized).forEach(w => { w.hiddenApp = w.el.hidden = true; });
  if (front?.app === key) activateTop(); else renderDock();
}
async function quitApp(key, force) {
  for (const w of wins.filter(x => x.app === key)) { if (!force && w.canClose && !(await w.canClose())) return; w.close(); }
  if (key !== 'finder') running.delete(key);
  renderDock();
}

// drag by the title bar (it always stays reachable); drop at an edge to tile: left/right half, top fills the screen
function dragWindow(win) {
  const { el, bar } = win;
  bar.onpointerdown = e => {
    if (e.button !== 0 || e.target.closest('button, input, select') || isPhone() || win.full) return;
    e.preventDefault(); // otherwise Chrome may start a file drag from whatever ends up under the press point
    const sx = e.clientX, sy = e.clientY;
    let dx = sx - el.offsetLeft, dy = sy - el.offsetTop, moved = false, snap = null;
    bar.setPointerCapture(e.pointerId);
    bar.onpointermove = m => {
      if (!moved) {
        if (Math.hypot(m.clientX - sx, m.clientY - sy) < 4) return;
        moved = true;
        document.body.classList.add('dragging');
        if (win.zoomed) { const r = dx / el.offsetWidth; el.style.width = win.zoomed.width + 'px'; el.style.height = win.zoomed.height + 'px'; dx = el.offsetWidth * r; win.zoomed = null; }
      }
      const a = area();
      el.style.left = Math.min(innerWidth - 80, Math.max(80 - el.offsetWidth, m.clientX - dx)) + 'px';
      el.style.top = Math.min(a.top + a.height - 30, Math.max(a.top, m.clientY - dy)) + 'px';
      snap = m.clientX < 3 ? 'left' : m.clientX > innerWidth - 4 ? 'right' : m.clientY <= MB() + 1 ? 'fill' : null;
      const s = $('#snap'), h = Math.round(a.width / 2);
      s.hidden = !snap;
      if (snap) Object.assign(s.style, { left: (snap === 'right' ? h : 0) + 'px', top: a.top + 'px', width: (snap === 'fill' ? a.width : h) + 'px', height: a.height + 'px' });
    };
    bar.onpointerup = bar.onpointercancel = () => {
      bar.onpointermove = bar.onpointerup = bar.onpointercancel = null;
      document.body.classList.remove('dragging');
      $('#snap').hidden = true;
      if (snap) tile(win, snap);
    };
  };
  el.querySelectorAll('.rz').forEach(h => (h.onpointerdown = e => {
    if (e.button !== 0 || win.full || isPhone()) return;
    e.preventDefault();
    h.setPointerCapture(e.pointerId);
    document.body.classList.add('dragging');
    win.zoomed = null;
    const d = h.dataset.d, r = { x: e.clientX, y: e.clientY, ...geom(win) }, top = area().top;
    h.onpointermove = m => {
      const mx = m.clientX - r.x, my = m.clientY - r.y;
      if (d.includes('e')) el.style.width = Math.max(win.minW, r.width + mx) + 'px';
      if (d.includes('s')) el.style.height = Math.max(win.minH, r.height + my) + 'px';
      if (d.includes('w')) { const nw = Math.max(win.minW, r.width - mx); el.style.width = nw + 'px'; el.style.left = r.left + r.width - nw + 'px'; }
      if (d.includes('n')) { const nh = Math.max(win.minH, Math.min(r.height - my, r.top + r.height - top)); el.style.height = nh + 'px'; el.style.top = r.top + r.height - nh + 'px'; }
    };
    h.onpointerup = h.onpointercancel = () => { h.onpointermove = h.onpointerup = h.onpointercancel = null; document.body.classList.remove('dragging'); };
  }));
}
addEventListener('resize', () => {
  applyPrefs();
  layoutSpaces(false);
  const a = area();
  for (const w of wins) {
    if (w.full) continue;
    if (w.phoneFull && isPhone()) { fit(w, { left: 0, top: 0, width: innerWidth, height: innerHeight }); continue; }
    if (isPhone() || w.zoomed) { fit(w, a); continue; }
    const s = w.el.style;
    s.width = Math.min(parseFloat(s.width), a.width) + 'px';
    s.height = Math.min(parseFloat(s.height), a.height) + 'px';
    s.left = Math.max(80 - parseFloat(s.width), Math.min(parseFloat(s.left), a.width - 80)) + 'px';
    s.top = Math.max(a.top, Math.min(parseFloat(s.top), a.top + a.height - 30)) + 'px';
  }
});

/* ---------- Spaces: desktops side by side; full-screen apps get their own ---------- */
const spaces = [];
let cur = 0;
const curSpace = () => spaces[cur];
function addSpace(full = null, at = spaces.length) {
  const sp = { full, el: mk('div', 'space' + (full ? ' fullspace' : '')) };
  spaces.splice(at, 0, sp);
  $('#strip').append(sp.el);
  layoutSpaces(false);
  return sp;
}
function layoutSpaces(animate = true) {
  spaces.forEach((s, i) => (s.el.style.left = i * 100 + 'vw'));
  const strip = $('#strip');
  strip.style.transition = animate ? '' : 'none';
  strip.style.transform = `translateX(${-cur * 100}vw)`;
  if (!animate) strip.offsetWidth; // apply before transitions come back
  strip.style.transition = '';
}
// slide to another Space; the desktop's icons travel with the desktop you land on
function switchSpace(i) {
  if (i < 0 || i >= spaces.length || i === cur) return;
  cur = i;
  const sp = curSpace();
  if (!sp.full) sp.el.prepend($('#desktop'), $('#ios-home'));
  layoutSpaces(true);
  const top = wins.filter(w => w.sp === sp && !w.minimized && !w.hiddenApp).sort((a, b) => b.el.style.zIndex - a.el.style.zIndex)[0];
  if (top) focusWin(top); else activateTop();
}
function toggleFullScreen(w) { w.full ? exitFullScreen(w) : enterFullScreen(w); }
function enterFullScreen(w) {
  if (isPhone()) return w.phoneFull || toggleZoom(w);
  w.beforeFull = { sp: w.sp, g: geom(w) };
  const sp = addSpace(w, cur + 1);
  w.full = true;
  w.sp = sp;
  sp.el.append(w.el);
  w.el.classList.add('full');
  fit(w, { left: 0, top: 0, width: innerWidth, height: innerHeight });
  switchSpace(cur + 1);
}
function exitFullScreen(w, closing) {
  const sp = w.sp, back = w.beforeFull;
  w.full = false;
  w.el.classList.remove('full');
  if (!closing && back) { w.sp = spaces.includes(back.sp) ? back.sp : spaces[0]; w.sp.el.append(w.el); fit(w, back.g); }
  const i = spaces.indexOf(sp);
  switchSpace(spaces.indexOf(back && spaces.includes(back.sp) ? back.sp : spaces[0]));
  setTimeout(() => { if (spaces[i] === sp) { spaces.splice(i, 1); sp.el.remove(); if (cur > i) cur--; layoutSpaces(false); } }, 560);
}
function removeSpace(sp) { // its windows move to the first desktop
  if (sp.full || spaces.filter(s => !s.full).length < 2) return;
  const home = spaces.find(s => !s.full && s !== sp);
  wins.filter(w => w.sp === sp).forEach(w => { w.sp = home; home.el.append(w.el); });
  const i = spaces.indexOf(sp);
  spaces.splice(i, 1); sp.el.remove();
  if (cur >= i) cur = Math.max(0, cur - 1);
  if (!curSpace().full) curSpace().el.prepend($('#desktop'), $('#ios-home'));
  layoutSpaces(false);
}
// two-finger swipe sideways on the desktop (or a finger on a phone) changes Space
let swipe = 0, swipeT;
addEventListener('wheel', e => {
  if (!e.target.closest('#desktop, .space') || e.target.closest('.window, .item') || Math.abs(e.deltaX) < Math.abs(e.deltaY)) return;
  swipe += e.deltaX; clearTimeout(swipeT); swipeT = setTimeout(() => (swipe = 0), 200);
  if (Math.abs(swipe) > 120) { switchSpace(cur + Math.sign(swipe)); swipe = 0; }
}, { passive: true });
let touchX = null;
addEventListener('touchstart', e => { touchX = e.target.closest('#desktop') && !e.target.closest('.item') ? e.touches[0].clientX : null; }, { passive: true });
addEventListener('touchend', e => { if (touchX == null) return; const d = e.changedTouches[0].clientX - touchX; if (Math.abs(d) > 90) switchSpace(cur - Math.sign(d)); touchX = null; }, { passive: true });

/* ---------- Overview: every window on this Space, spread out; Spaces along the top ---------- */
let mc = null;
function missionControl(appKey) {
  if (mc) return exitMC();
  closeMenus(); closeOverlays();
  const ws = wins.filter(w => w.sp === curSpace() && !w.minimized && !w.hiddenApp && !w.full && (!appKey || w.app === appKey));
  mc = { appKey, ws };
  document.body.classList.add('mc');
  $('#mission').hidden = false;
  $('#mc-bar').hidden = !!appKey;
  if (!appKey) renderSpacesBar();
  layoutMC();
}
function layoutMC() {
  const ws = mc.ws, top = mc.appKey ? 50 : 150, box = { left: 40, top, width: innerWidth - 80, height: innerHeight - top - 120 };
  const cols = Math.ceil(Math.sqrt(ws.length * box.width / box.height / 1.3)) || 1, rows = Math.ceil(ws.length / cols) || 1;
  const cw = box.width / cols, ch = box.height / rows;
  ws.forEach((w, i) => {
    const g = geom(w), s = Math.min((cw - 40) / g.width, (ch - 50) / g.height, 1);
    const cx = box.left + ((i % cols) + 0.5) * cw, cy = box.top + (Math.floor(i / cols) + 0.5) * ch;
    w.el.style.transformOrigin = '50% 50%';
    w.el.style.transform = `translate(${cx - (g.left + g.width / 2)}px, ${cy - (g.top + g.height / 2)}px) scale(${s})`;
  });
}
function exitMC(focus) {
  if (!mc) return;
  mc.ws.forEach(w => (w.el.style.transform = ''));
  mc = null;
  $('#mission').hidden = true;
  $('#mc-label').hidden = true;
  setTimeout(() => document.body.classList.remove('mc'), 330);
  if (focus) focusWin(focus);
}
function renderSpacesBar() {
  const bar = $('#mc-bar'), sc = 0.11;
  bar.replaceChildren(...spaces.map((sp, i) => {
    const th = mk('div', 'mc-space' + (i === cur ? ' current' : '') + (sp.full ? ' full' : '')), mini = th.appendChild(mk('div', 'mc-mini'));
    mini.style.width = innerWidth * sc + 'px'; mini.style.height = innerHeight * sc + 'px';
    for (const w of wins.filter(x => x.sp === sp && !x.minimized && !x.hiddenApp)) {
      const g = geom(w), r = mini.appendChild(mk('div', 'mc-miniwin'));
      Object.assign(r.style, { left: g.left * sc + 'px', top: g.top * sc + 'px', width: g.width * sc + 'px', height: g.height * sc + 'px' });
    }
    th.append(mk('div', 'mc-name', sp.full ? sp.full.title : `Desktop ${spaces.filter(s => !s.full).indexOf(sp) + 1}`));
    th.onclick = () => { exitMC(); switchSpace(i); };
    if (!sp.full && spaces.filter(s => !s.full).length > 1) { const x = th.appendChild(btn('×', e => { e.stopPropagation(); removeSpace(sp); renderSpacesBar(); }, 'mc-del', 'Remove Desktop')); x.onpointerdown = e => e.stopPropagation(); }
    th.dataset.space = i;
    return th;
  }), btn('+', () => { addSpace(null, spaces.length); renderSpacesBar(); }, 'mc-add', 'Add Desktop'));
}
// in Overview: click a window to go to it; drag it onto a Space to move it there
document.addEventListener('pointerdown', e => {
  if (!mc || e.target.closest('#mc-bar')) return;
  const w = e.target.closest('.window')?._win;
  e.preventDefault(); e.stopPropagation();
  if (!w || !mc.ws.includes(w)) return exitMC();
  const sx = e.clientX, sy = e.clientY, t0 = w.el.style.transform;
  let moved = false;
  const move = m => { if (Math.hypot(m.clientX - sx, m.clientY - sy) > 6) moved = true; if (moved) w.el.style.transform = `translate(${m.clientX - sx}px, ${m.clientY - sy}px) ${t0}`; };
  const up = u => {
    removeEventListener('pointermove', move, true); removeEventListener('pointerup', up, true);
    if (!moved) return exitMC(w);
    const target = document.elementsFromPoint(u.clientX, u.clientY).find(x => x.dataset?.space)?.dataset.space;
    const sp = target != null && spaces[+target];
    if (sp && sp !== w.sp && !sp.full) { w.sp = sp; sp.el.append(w.el); w.el.style.transform = ''; mc.ws = mc.ws.filter(x => x !== w); renderSpacesBar(); }
    else w.el.style.transform = t0;
    layoutMC();
  };
  addEventListener('pointermove', move, true); addEventListener('pointerup', up, true);
}, true);
document.addEventListener('pointerover', e => { // the window's title under the pointer
  const l = $('#mc-label'), w = mc && e.target.closest?.('.window')?._win;
  if (!w || !mc.ws.includes(w)) return void (l.hidden = true);
  const r = w.el.getBoundingClientRect();
  l.hidden = false; l.textContent = w.title;
  Object.assign(l.style, { left: r.left + r.width / 2 + 'px', top: r.bottom + 8 + 'px' });
});

/* ---------- the app switcher (Option-Tab; Cmd-Tab never reaches a web page) ---------- */
let sw = null;
function renderSwitcher() {
  const s = $('#switcher');
  s.hidden = false;
  s.replaceChildren(...sw.order.map((k, i) => { const info = appInfo(k), b = mk('div', 'sw-app' + (i === sw.i ? ' on' : '')); b.append(appIconEl(info.icon, info.tile)); if (i === sw.i) b.append(mk('div', 'sw-name', info.name)); b.onclick = () => { sw.i = i; commitSwitch(); }; return b; }));
}
function commitSwitch() {
  const key = sw?.order[sw.i];
  sw = null; $('#switcher').hidden = true;
  if (key) dockClick(key, true);
}
addEventListener('keyup', e => { if (sw && (e.key === 'Alt' || e.key === 'Meta')) commitSwitch(); }, true);

/* ---------- the Dock ---------- */
function dockClick(key, fromSwitcher) {
  if (key === 'launchpad') return toggleLaunchpad();
  closeOverlays();
  const mine = wins.filter(w => w.app === key);
  if (!mine.length) return launchApp(key); // not running, or running with no windows: open one
  const shown = mine.filter(w => !w.minimized);
  if (!fromSwitcher && activeApp === key && front?.app === key && !front.minimized && front.sp === curSpace() && !front.full) return minimizeWin(front); // in front: minimize, like a taskbar
  if (!shown.length) return restoreWin(mine.sort((a, b) => b.el.style.zIndex - a.el.style.zIndex)[0]); // all minimized: bring one back
  activateApp(key);
}
function launchApp(key) {
  const info = appInfo(key);
  if (!info?.launch) return;
  const t = $(`#dock .dock-item[data-key="${CSS.escape(key)}"]`);
  if (t && !running.has(key)) { t.classList.remove('bounce'); void t.offsetWidth; t.classList.add('bounce'); } // launching: the icon bounces
  info.launch();
}
function togglePinDock(key) {
  const list = dockPinned().filter(k => k !== 'finder');
  PREFS.dock = ['finder', ...(list.includes(key) ? list.filter(k => k !== key) : [...list, key])];
  savePrefs(); renderDock();
}
function dockMenu(key, at) {
  const info = appInfo(key), mine = wins.filter(w => w.app === key), pinned = dockPinned().includes(key);
  if (key === 'launchpad') return showMenu([{ label: 'Open', action: () => toggleLaunchpad() }, { label: 'Remove from Dock', action: () => togglePinDock(key) }], at);
  showMenu([
    ...mine.map(w => ({ label: w.title, checked: w === front, action: () => focusWin(w) })), mine.length && '-',
    info.launch && { label: 'New Window', action: () => launchApp(key) }, '-',
    key !== 'finder' && (pinned || pinnable(key)) && { label: pinned ? 'Remove from Dock' : 'Keep in Dock', action: () => togglePinDock(key) },
    mine.length && { label: 'Show All Windows', action: () => missionControl(key) },
    mine.length && key !== 'finder' && { label: 'Hide', action: () => hideApp(key) },
    running.has(key) && key !== 'finder' && { label: 'Quit', action: () => quitApp(key) },
  ], at);
}
function renderDock() {
  const pinned = dockPinned().filter(k => appInfo(k));
  const keys = [...pinned, ...[...running].filter(k => !pinned.includes(k) && appInfo(k))];
  const tiles = keys.map(key => {
    const info = appInfo(key), t = mk('div', 'dock-item' + (running.has(key) && key !== 'launchpad' ? ' running' : '') + (key === activeApp ? ' active' : ''));
    t.dataset.key = key;
    t.append(mk('span', 'dock-label', info.name), appIconEl(info.icon, info.tile), mk('span', 'dot'));
    t.onclick = () => dockClick(key);
    t.oncontextmenu = e => { e.preventDefault(); dockMenu(key, e); };
    t.onanimationend = () => t.classList.remove('bounce');
    return t;
  });
  const minis = wins.filter(w => w.minimized).map(w => { // minimized windows sit at the right of the Dock
    const info = appInfo(w.app) || { icon: w.icon }, t = mk('div', 'dock-item mini');
    t.dataset.win = wins.indexOf(w);
    t.append(mk('span', 'dock-label', w.title), mk('span', 'mini-win'), appIconEl(info.icon, info.tile));
    t.onclick = () => restoreWin(w);
    return t;
  });
  const trash = mk('div', 'dock-item trash');
  trash.dataset.key = 'trash';
  trash.append(mk('span', 'dock-label', 'Trash'), appIconEl('🗑️', 'bin'));
  trash.onclick = () => finder('/Trash');
  trash.oncontextmenu = e => { e.preventDefault(); showMenu([{ label: 'Open', action: () => finder('/Trash') }, '-', { label: 'Empty Trash', action: emptyTrash }], e); };
  dropTarget(trash, () => '/Trash');
  $('#dock-inner').replaceChildren(...tiles, mk('div', 'dock-sep'), ...minis, trash);
  dockBase = null;
  for (const it of $('#dock-inner').children) it.style.setProperty('--s', 'var(--dock-size)');
}
// magnification: icons swell as the pointer passes over them
// magnification: positions come from the Dock's resting layout (never from icons mid-animation), and the Dock
// shifts so the icon under the pointer stays under it — otherwise growth pushes it aside and the next move picks another
let dockBase = null;
function restingDock() {
  const inner = $('#dock-inner'), cs = getComputedStyle(inner), gap = parseFloat(cs.columnGap) || 0, b = PREFS.dockSize, out = [];
  let x = parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth);
  for (const el of inner.children) {
    const sep = !el.classList.contains('dock-item'), ms = sep && getComputedStyle(el), w = sep ? el.offsetWidth + parseFloat(ms.marginLeft) + parseFloat(ms.marginRight) : b;
    if (!sep) out.push([el, x + w / 2]);
    x += w + gap;
  }
  const left = innerWidth / 2 - (x - gap + parseFloat(cs.paddingRight) + parseFloat(cs.borderRightWidth)) / 2;
  return out.map(([el, c]) => [el, left + c]);
}
$('#dock').addEventListener('pointermove', e => {
  if (!PREFS.magnify || isPhone() || e.pointerType !== 'mouse') return;
  const dock = $('#dock'), base = (dockBase ||= restingDock()), b = PREFS.dockSize, m = PREFS.magnifySize, range = b * 2.6;
  dock.classList.add('magnify');
  let k = 0, best = Infinity;
  const sizes = base.map(([, cx], i) => { const d = Math.abs(e.clientX - cx); if (d < best) { best = d; k = i; } const f = d >= range ? 0 : Math.cos((d / range) * Math.PI / 2); return b + (m - b) * f * f; });
  base.forEach(([el], i) => el.style.setProperty('--s', sizes[i] + 'px'));
  const g = sizes.map(s => s - b), f = Math.min(1, Math.max(0, (e.clientX - (base[k][1] - b / 2)) / b));
  const drift = -g.reduce((t, x) => t + x, 0) / 2 + g.slice(0, k).reduce((t, x) => t + x, 0) + f * g[k];
  dock.style.setProperty('--dock-shift', -drift + 'px');
});
$('#dock').addEventListener('pointerleave', () => {
  const dock = $('#dock');
  dockBase = null;
  dock.classList.remove('magnify');
  dock.style.setProperty('--dock-shift', '0px');
  for (const el of $('#dock-inner').children) el.style.setProperty('--s', 'var(--dock-size)');
});

/* ---------- menus: the menu bar's and every right-click menu ---------- */
// items: { label, action, shortcut, disabled, checked, submenu } or '-'
function showMenu(items, at, level = 0) {
  closeMenus(level);
  const list = items.filter(Boolean).filter((x, i, a) => !(x === '-' && (i === 0 || i === a.length - 1 || a[i - 1] === '-')));
  const m = $('#menus').appendChild(mk('div', 'menu'));
  m.dataset.level = level;
  m.setAttribute('role', 'menu');
  for (const it of list) {
    if (it === '-') { m.append(mk('div', 'menu-sep')); continue; }
    const row = m.appendChild(mk('div', 'menu-item' + (it.disabled ? ' disabled' : '')));
    row.setAttribute('role', 'menuitem');
    row.append(mk('span', 'mi-check', it.checked ? '✓' : ''), mk('span', 'mi-label', it.label), mk('span', 'mi-key', it.submenu ? '›' : it.shortcut || ''));
    const open = () => { if (it.submenu && !it.disabled) { const r = row.getBoundingClientRect(); showMenu(it.submenu, { x: r.right - 3, y: r.top - 5, sub: r }, level + 1); } else closeMenus(level + 1); };
    row.onpointerenter = e => e.pointerType === 'mouse' && open();
    row.onclick = e => { if (it.disabled) return; if (it.submenu) return open(); closeMenus(); it.action?.(e); };
  }
  const x = at.clientX ?? at.x, y = at.clientY ?? at.y, r = m.getBoundingClientRect();
  m.style.left = Math.max(4, x + r.width > innerWidth - 4 ? (at.sub ? at.sub.left - r.width + 3 : innerWidth - r.width - 4) : x) + 'px';
  m.style.top = Math.max(MB(), Math.min(y, innerHeight - r.height - 4)) + 'px';
  return m;
}
function closeMenus(from = 0) {
  [...$('#menus').children].forEach(m => +m.dataset.level >= from && m.remove());
  if (!from) { mbOpen = null; document.querySelectorAll('#menubar .open').forEach(b => b.classList.remove('open')); }
}
document.addEventListener('pointerdown', e => {
  if (!e.target.closest('#menus, #menubar')) closeMenus();
  if (!e.target.closest('#cc, #nc, #mb-cc, #mb-clock')) { $('#cc').hidden = true; $('#nc').hidden = true; }
});

/* ---------- the menu bar ---------- */
let mbOpen = null;
const appMenu = key => {
  const info = appInfo(key) || appInfo('finder');
  return [
    { label: `About ${info.name}`, action: () => aboutApp(key) }, '-',
    { label: 'Settings…', action: () => settingsApp(), shortcut: '⌘,' }, '-',
    { label: `Hide ${info.name}`, shortcut: '⌘H', action: () => hideApp(key) },
    { label: 'Hide Others', action: () => [...running].filter(k => k !== key).forEach(hideApp) },
    { label: 'Show All', action: () => wins.filter(w => w.hiddenApp).forEach(w => { w.hiddenApp = w.el.hidden = false; }) }, '-',
    { label: `Quit ${info.name}`, shortcut: '⌘Q', disabled: key === 'finder', action: () => quitApp(key) },
  ];
};
const logoMenu = () => [
  { label: 'About This Server', action: aboutServer }, '-',
  { label: 'Settings…', action: () => settingsApp() }, '-',
  { label: 'Overview', shortcut: 'F3', action: () => missionControl() }, { label: 'Apps', shortcut: 'F4', action: () => toggleLaunchpad() }, '-',
  { label: 'Force Quit…', action: forceQuit }, '-',
  { label: 'Restart Deskroom…', action: async () => (await dlg.confirm('Restart Deskroom?', 'All windows will close; you’ll be asked about unsaved changes first.', { ok: 'Restart' })) && safeReload() }, '-',
  { label: 'Sign Out', action: () => signOut() },
];
// File/Edit/View/Window/Help for apps that don't have their own (Files adds its own in finder.js)
const APP_MENUS = {};
function windowMenu(key) {
  const w = front, mine = wins.filter(x => x.app === key);
  return [
    { label: 'Minimize', shortcut: '⌘M', disabled: !w, action: () => minimizeWin(w) }, { label: 'Zoom', disabled: !w, action: () => toggleZoom(w) },
    { label: 'Move & Resize', disabled: !w, submenu: w && [{ label: 'Left', action: () => tile(w, 'left') }, { label: 'Right', action: () => tile(w, 'right') }, { label: 'Fill', action: () => tile(w, 'fill') }, { label: 'Center', action: () => tile(w, 'center') }] },
    { label: w?.full ? 'Exit Full Screen' : 'Enter Full Screen', shortcut: '⌃⌘F', disabled: !w, action: () => toggleFullScreen(w) }, '-',
    { label: 'Bring All to Front', action: () => activateApp(key) }, mine.length && '-',
    ...mine.map(x => ({ label: x.title, checked: x === front, action: () => focusWin(x) })),
  ];
}
function menusFor(key) {
  if (APP_MENUS[key]) return APP_MENUS[key]();
  const info = appInfo(key);
  return [
    ['File', [{ label: 'New Window', shortcut: '⌘N', disabled: !info?.launch, action: () => launchApp(key) }, '-', { label: 'Close Window', shortcut: '⌘W', disabled: !front, action: () => front?.tryClose() }]],
    ['Edit', [{ label: 'Undo', disabled: true }, '-', { label: 'Cut', shortcut: '⌘X', disabled: true }, { label: 'Copy', shortcut: '⌘C', disabled: true }, { label: 'Paste', shortcut: '⌘V', disabled: true }]],
    ['View', [{ label: front?.full ? 'Exit Full Screen' : 'Enter Full Screen', shortcut: '⌃⌘F', disabled: !front, action: () => toggleFullScreen(front) }]],
    ['Window', windowMenu(key)],
    ['Help', helpMenu()],
  ];
}
const helpMenu = () => [{ label: 'Keyboard Shortcuts', action: shortcutsHelp }];
function renderMenubar() {
  const key = activeApp, info = appInfo(key) || appInfo('finder');
  const titles = [['', null, 'mb-logo'], [info.name, null, 'mb-app'], ...menusFor(key)];
  $('#mb-left').replaceChildren(...titles.map(([title, items, cls], i) => {
    const b = mk('button', 'mb-item ' + (cls || ''), title);
    if (i === 0) b.append(mk('span', 'logo-mark')), (b.ariaLabel = 'Deskroom menu');
    const list = () => (i === 0 ? logoMenu() : i === 1 ? appMenu(key) : menusFor(key)[i - 2][1]); // built fresh when opened
    const open = () => { const r = b.getBoundingClientRect(); showMenu(list(), { x: r.left, y: r.bottom }); mbOpen = b; b.classList.add('open'); }; // showMenu clears the old one first
    b.onclick = () => (mbOpen === b ? closeMenus() : open());
    b.onpointerenter = () => mbOpen && mbOpen !== b && open(); // slide along the menu bar once a menu is open
    return b;
  }));
}
function clockTick() {
  const d = new Date();
  $('#mb-clock').textContent = d.toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '') + '  ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/* ---------- system-wide keys ---------- */
addEventListener('keydown', e => {
  const k = e.key, mod = e.ctrlKey || e.metaKey;
  if (e.altKey && (k === 'Tab' || k === '`')) {
    e.preventDefault();
    if (k === '`') { const mine = wins.filter(w => w.app === activeApp && !w.minimized).sort((a, b) => a.el.style.zIndex - b.el.style.zIndex); return mine.length > 1 && focusWin(mine[0]); }
    const order = appOrder.filter(x => running.has(x) && appInfo(x));
    if (!order.length) return;
    if (!sw) sw = { order, i: Math.min(1, order.length - 1) }; else sw.i = (sw.i + (e.shiftKey ? -1 : 1) + order.length) % order.length;
    return renderSwitcher();
  }
  if (k === 'Escape') {
    if ($('#menus').children.length) return closeMenus();
    if (mc) return exitMC();
    if (!$('#launchpad').hidden || !$('#spotlight').hidden || !$('#ql').hidden) return closeOverlays();
  }
  if (((e.ctrlKey && !e.target.closest?.('.xterm')) || e.altKey) && k === ' ') { e.preventDefault(); return toggleSpotlight(); } // ⌘Space belongs to the OS; Ctrl-Space stays the terminal's
  if (typing(e)) return;
  if (k === 'F3' || (e.ctrlKey && k === 'ArrowUp')) { e.preventDefault(); return missionControl(); }
  if (e.ctrlKey && k === 'ArrowDown') { e.preventDefault(); return missionControl(activeApp); }
  if (k === 'F4') { e.preventDefault(); return toggleLaunchpad(); }
  if (e.ctrlKey && (k === 'ArrowLeft' || k === 'ArrowRight') && !e.altKey) { e.preventDefault(); return switchSpace(cur + (k === 'ArrowRight' ? 1 : -1)); }
  if (mod && !e.shiftKey && k.toLowerCase() === 'm' && front) { e.preventDefault(); return minimizeWin(front); }
  if (mod && k.toLowerCase() === 'h' && !e.shiftKey) { e.preventDefault(); return hideApp(activeApp); }
  if (mod && k.toLowerCase() === 'q' && activeApp !== 'finder') { e.preventDefault(); return quitApp(activeApp); }
  if (mod && k === ',') { e.preventDefault(); return settingsApp(); }
  if (e.ctrlKey && (e.metaKey || e.shiftKey) && k.toLowerCase() === 'f' && front) { e.preventDefault(); return toggleFullScreen(front); }
});
// Android's back button closes the front window instead of leaving Deskroom
addEventListener('popstate', () => isIOS() && iosBack()); // Android's back button: back within the app, then home

// leaving the page (reload, closing the tab, Ctrl-W) loses unsaved documents and ends terminal sessions: the browser asks first
const unsavedWork = () => wins.some(w => w.dirty?.() || w.live?.());
let leaving = false;
addEventListener('beforeunload', e => { if (!leaving && unsavedWork()) { e.preventDefault(); e.returnValue = ''; } });
async function leave(then, ok = 'End and Reload') { // Deskroom's own reloads and sign-outs ask each window first, like quitting apps on a Mac
  for (const w of wins.filter(x => x.dirty?.())) { focusWin(w); if (!(await w.canClose())) return; }
  if (wins.some(w => w.live?.()) && !(await dlg.confirm('End your terminal sessions?', 'Programs running in Terminal will stop.', { ok, danger: true }))) return;
  leaving = true; await then();
}
const safeReload = () => leave(() => location.reload());
async function signOut(everywhere) {
  if (everywhere && !(await dlg.confirm('Sign out everywhere?', 'Every browser signed in to Deskroom is signed out and every open terminal closes. If someone else may know your password, change it too.', { ok: 'Sign Out Everywhere', danger: true }))) return;
  leave(async () => { await api('logout', everywhere ? { all: 1 } : {}, 'POST').catch(() => {}); location.assign('/login.html'); }, 'End and Sign Out');
}
let toldSignedOut = false;
async function signedOut() { // asked once; leaving the page still warns about unsaved documents
  if (toldSignedOut || leaving) return;
  toldSignedOut = true;
  if (await dlg.confirm('You were signed out', 'Sign in again to go on working.', { ok: 'Sign In' })) location.assign('/login.html');
}
