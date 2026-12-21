/* ---------- iPhone mode (phones): home screen, status bar, home bar, app switcher ---------- */
// The same apps and windows as the Mac mode; only the shell around them changes. Windows are full screen,
// "going home" minimizes them, and the app switcher lays the live windows out as cards.
const IOS_NAMES = { finder: 'Files', settings: 'Settings' };
const IOS_DOCK = ['finder', 'notes', 'terminal', 'settings'];
let iosFrom = null, iosPage = 0, panelAt = 0;
// a tap that closes an overlay on pointerup must not also click what is underneath once the overlay is gone
const swallowClick = () => { const f = e => { e.stopPropagation(); e.preventDefault(); }; addEventListener('click', f, true); setTimeout(() => removeEventListener('click', f, true), 450); };
const capture = (el, e) => { try { el.setPointerCapture(e.pointerId); } catch {} }; // some synthetic pointers can't be captured; the gesture still works

// the icon an app zooms out of / back into: the one tapped, else its icon on the home screen, else the centre
function iosIconRect(key) {
  const el = $(`#ios-home .ios-app[data-key="${CSS.escape(key)}"]`);
  const r = el?.querySelector('.aicon')?.getBoundingClientRect();
  return r && r.width && r.left > -5 && r.right < innerWidth + 5 ? r : { left: innerWidth / 2 - 30, top: innerHeight / 2 - 30, width: 60, height: 60 };
}
function iosAppear(w) {
  const to = w.el.getBoundingClientRect(), from = iosFrom || iosIconRect(w.app);
  iosFrom = null;
  w.el.style.transformOrigin = '0 0';
  w.el.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`, borderRadius: '40px', opacity: 0.4 }, { transform: 'none', borderRadius: '0px', opacity: 1 }], { duration: 380, easing: 'cubic-bezier(.2,.9,.25,1)' });
}
// open from the home screen: an app already running comes back as it was (iPhone apps don't open twice)
function iosOpen(key, iconEl) {
  closeOverlays();
  iosFrom = iconEl?.querySelector('.aicon')?.getBoundingClientRect() || null;
  const mine = wins.filter(w => w.app === key).sort((a, b) => b.el.style.zIndex - a.el.style.zIndex);
  if (mine.length) { mine[0].minimized ? restoreWin(mine[0]) : focusWin(mine[0]); iosFrom = null; return; }
  launchApp(key);
}
function goHome() {
  closeOverlays();
  const open = wins.filter(w => !w.minimized);
  if (!open.length && iosPage) { iosPage = 0; return renderHome(); } // already home: back to the first page
  open.forEach(minimizeWin);
}
function iosBack() {
  const v = front && !front.minimized && front.finderView;
  if (v?.hist.length) return v.back();
  goHome();
}
// status bar and home bar text go dark over a light app, white over the wallpaper
function iosSync() {
  const appUp = wins.some(w => !w.minimized && !w.hiddenApp);
  document.body.classList.toggle('ios-app-up', appUp);
}

/* ---------- the home screen ---------- */
const homeApps = clips => [
  ...['notes', 'docker'].filter(k => appInfo(k)),
  ...SRV.map(s => 'srv:' + s.id), ...clips,
].filter(k => typeof k !== 'string' || !IOS_DOCK.includes(k));
function homeIcon(entry) {
  const b = btn('', null, 'ios-app');
  if (typeof entry === 'string') { // an app
    const info = appInfo(entry);
    if (!info) return null;
    b.dataset.key = entry;
    b.append(appIconEl(info.icon, info.tile), mk('span', 'ios-label', info.name));
    b.onclick = () => iosOpen(entry, b);
    b.oncontextmenu = e => { e.preventDefault(); showMenu([{ label: 'Open', action: () => iosOpen(entry, b) }, running.has(entry) && entry !== 'finder' && { label: 'Close App', action: () => quitApp(entry) }, entry.startsWith('srv:') && { label: 'Open in Browser Tab', action: () => window.open(SRV.find(s => 'srv:' + s.id === entry).url, '_blank', 'noopener') }].filter(Boolean), e); };
  } else { // a web shortcut from the Desktop folder, like a bookmark added to the home screen
    const it = entry, p = join(DESKTOP, it.name), ic = appIconEl('🌐', 'web');
    b.append(ic, mk('span', 'ios-label', it.name.replace(/\.url$/i, '')));
    readLink(p).then(l => { it.link = l; if (l) siteIcon(ic, l.url); });
    b.onclick = () => openItem(p, it);
    b.oncontextmenu = e => { e.preventDefault(); showMenu([{ label: 'Open', action: () => openItem(p, it) }, { label: 'Delete Bookmark', action: () => trash([p]) }], e); };
  }
  return b;
}
let homeClips = [];
async function renderHome() {
  if (!isIOS()) return;
  homeClips = (await api('fs/readdir', { path: DESKTOP }).catch(() => [])).filter(i => kind(i) === 'link');
  const home = $('#ios-home'), strip = mk('div', 'ios-strip'), dots = mk('div', 'ios-dots'), dock = mk('div', 'ios-dock');
  const wide = innerWidth > innerHeight; // landscape: more columns, fewer rows, a slimmer Dock (see style.css)
  const cols = wide ? Math.max(5, Math.min(8, Math.floor((innerWidth - 24) / 100))) : 4;
  const rows = Math.max(1, Math.floor((innerHeight - (wide ? 30 + 34 + 92 : 58 + 60 + 124)) / 92)), per = cols * rows;
  const list = homeApps(homeClips).map(homeIcon).filter(Boolean), pages = Math.max(1, Math.ceil(list.length / per));
  iosPage = Math.min(iosPage, pages - 1);
  for (let i = 0; i < pages; i++) { const pg = strip.appendChild(mk('div', 'ios-page')); pg.style.gridTemplateRows = `repeat(${rows}, 1fr)`; pg.style.gridTemplateColumns = `repeat(${cols}, 1fr)`; pg.append(...list.slice(i * per, (i + 1) * per)); }
  for (let i = 0; i < pages; i++) dots.append(mk('span', i === iosPage ? 'on' : ''));
  dock.append(...IOS_DOCK.map(k => { const b = homeIcon(k); b?.querySelector('.ios-label')?.remove(); return b; }).filter(Boolean));
  const search = btn('⌕  Search', () => toggleSpotlight(), 'ios-search');
  home.replaceChildren(strip, mk('div', 'ios-under'), dock);
  home.querySelector('.ios-under').append(pages > 1 ? dots : '', search);
  const go = i => { iosPage = Math.max(0, Math.min(pages - 1, i)); strip.style.transition = ''; strip.style.transform = `translateX(${-iosPage * 100}%)`; [...dots.children].forEach((d, j) => d.classList.toggle('on', j === iosPage)); };
  go(iosPage);
  // swipe sideways between pages; pull down for Search
  home.onpointerdown = e => {
    if (e.target.closest('.ios-dock') || e.button > 0) return;
    const sx = e.clientX, sy = e.clientY, w = strip.offsetWidth;
    let mode = null;
    capture(home, e);
    home.onpointermove = m => {
      const dx = m.clientX - sx, dy = m.clientY - sy;
      if (!mode && Math.hypot(dx, dy) > 8) mode = Math.abs(dx) > Math.abs(dy) ? 'x' : dy > 0 ? 'down' : 'up';
      if (mode === 'x') { home.querySelector('.ios-under').classList.add('paging'); strip.style.transition = 'none'; strip.style.transform = `translateX(${-iosPage * w + dx}px)`; }
    };
    home.onpointerup = home.onpointercancel = m => {
      home.onpointermove = home.onpointerup = home.onpointercancel = null;
      setTimeout(() => home.querySelector('.ios-under')?.classList.remove('paging'), 700);
      const dx = m.clientX - sx, dy = m.clientY - sy;
      if (mode === 'x') { if (!iosPage && dx > 50) { go(0); toggleNC(true); } else go(iosPage + (dx < -50 ? 1 : dx > 50 ? -1 : 0)); } // right of the first page: Today View
      else if (mode === 'down' && dy > 60) toggleSpotlight();
      else if (!mode) { const t = document.elementsFromPoint(m.clientX, m.clientY).find(x => x.classList?.contains('ios-app')); t?.click(); } // a tap (the capture swallowed the click)
    };
  };
}

/* ---------- status bar: time, battery; pull down on the left for notifications, on the right for Quick Settings ---------- */
function statusTick() {
  $('#sb-time').textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, '');
}
navigator.getBattery?.().then(b => {
  const show = () => { $('#sb-batt').style.setProperty('--lvl', b.level); $('#sb-batt').classList.toggle('charging', b.charging); $('#sb-batt').title = `${Math.round(b.level * 100)}%`; };
  show(); b.onlevelchange = b.onchargingchange = show;
}).catch(() => {});
$('#ios-status').onpointerdown = e => {
  const sx = e.clientX, sy = e.clientY;
  capture($('#ios-status'), e);
  $('#ios-status').onpointerup = m => {
    $('#ios-status').onpointerup = null;
    if (m.clientY - sy < -10) return;
    if (!$('#nc').hidden || !$('#cc').hidden) { $('#nc').hidden = $('#cc').hidden = true; return; }
    panelAt = Date.now();
    sx > innerWidth * 0.6 ? toggleCC() : toggleNC();
  };
};
for (const id of ['#nc', '#cc']) $(id).addEventListener('click', e => { if (isIOS() && e.target === $(id) && Date.now() - panelAt > 400) $(id).hidden = true; }); // tap outside the tiles to close (not the tap that opened it)

/* ---------- home bar: swipe up (or tap) = home; swipe up and hold = app switcher ---------- */
$('#ios-bar').onpointerdown = e => {
  const bar = $('#ios-bar'), sx = e.clientX, sy = e.clientY, w = wins.filter(x => !x.minimized).sort((a, b) => b.el.style.zIndex - a.el.style.zIndex)[0];
  let dy = 0, dx = 0, holdT, anchor = [sx, sy];
  const trail = []; // recent finger positions: a slow finish means "show the apps", a quick flick means "go home"
  const reset = () => { if (w) { w.el.style.transform = ''; w.el.style.borderRadius = ''; } };
  const end = () => { clearTimeout(holdT); bar.onpointermove = bar.onpointerup = bar.onpointercancel = null; reset(); };
  // holding still (on the bar, or partway up a swipe) opens the app switcher right away; a finger wobbles, so small moves don't count
  const arm = () => { clearTimeout(holdT); holdT = setTimeout(() => { if (Math.abs(dx) > 2 * dy && Math.abs(dx) > 12) return; end(); swallowClick(); appSwitcher(); }, dy > 40 ? 220 : 420); };
  capture(bar, e);
  arm();
  bar.onpointermove = m => {
    dy = Math.max(0, sy - m.clientY); dx = m.clientX - sx;
    trail.push([m.timeStamp, m.clientY]); while (trail.length > 2 && m.timeStamp - trail[0][0] > 100) trail.shift();
    if (Math.hypot(m.clientX - anchor[0], m.clientY - anchor[1]) > 12) { anchor = [m.clientX, m.clientY]; arm(); }
    if (Math.abs(dx) > 2 * dy && Math.abs(dx) > 12) { if (w) w.el.style.transform = `translateX(${dx}px)`; return; } // sliding along the bottom edge
    if (w) { w.el.style.transformOrigin = '50% 100%'; w.el.style.transform = `translateY(${-dy * 0.35}px) scale(${1 - Math.min(dy / innerHeight, 0.55)})`; w.el.style.borderRadius = Math.min(40, dy / 3) + 'px'; }
  };
  bar.onpointerup = bar.onpointercancel = u => {
    end();
    const t0 = trail[0], speed = t0 && u.timeStamp > t0[0] ? (t0[1] - u.clientY) / (u.timeStamp - t0[0]) : 1; // px/ms upwards at the end
    if (Math.abs(dx) > 2 * dy && Math.abs(dx) > 60) return iosSwitchApp(dx > 0 ? 1 : -1);
    if (dy > innerHeight * 0.45 || (dy > 110 && speed < 0.25)) appSwitcher(); else goHome();
  };
};

// swipe right along the bottom edge: the app used before this one; swipe left: back again (iOS keeps the order while you flick)
let flick = null;
function iosSwitchApp(dir) {
  const top = k => wins.filter(w => w.app === k).sort((a, b) => b.el.style.zIndex - a.el.style.zIndex)[0];
  if (!flick || Date.now() - flick.at > 6000) flick = { list: appOrder.filter(k => top(k)), i: 0 };
  const cur = wins.find(w => !w.minimized && w === front);
  if (cur) flick.i = Math.max(0, flick.list.indexOf(cur.app));
  const k = flick.list[flick.i + dir];
  flick.at = Date.now();
  if (!k) return;
  flick.i += dir;
  const pick = top(k), from = wins.filter(w => !w.minimized && w !== pick);
  pick.el.animate([{ transform: `translateX(${dir * -100}%)` }, { transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.2,.9,.3,1)' });
  pick.minimized ? restoreWin(pick) : focusWin(pick);
  from.forEach(w => { w.minimized = w.el.hidden = true; });
  renderDock(); iosSync();
}

/* ---------- app switcher: the live windows as cards; swipe sideways, flick up to close, tap to open ---------- */
function appSwitcher() {
  closeOverlays();
  const cards = appOrder.map(k => wins.filter(w => w.app === k).sort((a, b) => b.el.style.zIndex - a.el.style.zIndex)[0]).filter(Boolean);
  if (!cards.length) return goHome();
  const was = new Map(cards.map(w => [w, w.minimized]));
  const ov = $('#ios-switcher'), labels = mk('div', 'iss-labels');
  ov.replaceChildren(labels);
  ov.hidden = false;
  document.body.classList.add('ios-switching');
  cards.forEach(w => { w.el.hidden = false; });
  const cw = innerWidth * 0.6, step = innerWidth * 0.5, cx0 = innerWidth * 0.62; // the front card sits a little right so a wide strip of the previous app shows, easy to tap
  let offset = 0, lift = null;
  const layout = anim => {
    labels.replaceChildren();
    cards.forEach((w, i) => {
      const g = geom(w), s = cw / g.width, cx = cx0 - i * step + offset, cy = innerHeight / 2 + 10 - (lift?.w === w ? lift.dy : 0);
      w.el.style.transition = anim ? 'transform .35s cubic-bezier(.2,.9,.3,1)' : 'none';
      w.el.style.transformOrigin = '50% 50%';
      w.el.style.transform = `translate(${cx - (g.left + g.width / 2)}px, ${cy - (g.top + g.height / 2)}px) scale(${s})`;
      w.el.style.borderRadius = 40 / s + 'px';
      const info = appInfo(w.app) || { name: w.title, icon: w.icon }, l = labels.appendChild(mk('div', 'iss-label'));
      l.append(appIconEl(info.icon, info.tile), mk('span', '', info.name));
      Object.assign(l.style, { left: Math.max(10, cx - cw / 2) + 'px', top: cy - (g.height * s) / 2 - 38 + 'px' });
    });
  };
  const done = pick => {
    ov.hidden = true;
    ov.onpointerdown = null;
    document.body.classList.remove('ios-switching');
    cards.forEach(w => { w.el.style.transition = ''; w.el.style.transform = ''; w.el.style.borderRadius = ''; if (w !== pick) { w.el.hidden = was.get(w); } });
    if (pick) { pick.minimized ? restoreWin(pick) : focusWin(pick); cards.filter(w => w !== pick && !w.minimized).forEach(w => { w.minimized = w.el.hidden = true; }); }
    else cards.filter(w => !w.minimized).forEach(w => { w.minimized = w.el.hidden = true; });
    renderDock(); iosSync();
  };
  ov.close = () => done(null); // the phone's Back key (Deskroom Android app)
  ov.onpointerdown = e => {
    const sx = e.clientX, sy = e.clientY, o0 = offset;
    const hit = document.elementsFromPoint(sx, sy).find(x => x.classList?.contains('window'))?._win;
    let mode = null;
    capture(ov, e);
    ov.onpointermove = m => {
      const dx = m.clientX - sx, dy = m.clientY - sy;
      if (!mode && Math.hypot(dx, dy) > 8) mode = Math.abs(dx) > Math.abs(dy) ? 'x' : dy < 0 && hit ? 'lift' : 'y';
      if (mode === 'x') { offset = Math.max(-step / 2, Math.min((cards.length - 0.5) * step, o0 + dx)); layout(false); }
      if (mode === 'lift') { lift = { w: hit, dy: Math.max(0, -dy) }; layout(false); }
    };
    ov.onpointerup = ov.onpointercancel = async m => {
      ov.onpointermove = ov.onpointerup = ov.onpointercancel = null;
      if (mode === 'x') { offset = Math.max(0, Math.min(cards.length - 1, Math.round(offset / step))) * step; return layout(true); }
      if (mode === 'lift') {
        const w = lift.w, far = lift.dy > 110;
        lift = null;
        if (!far) return layout(true);
        w.el.style.transition = 'transform .3s ease-in, opacity .3s';
        w.el.style.transform += ' translateY(-120vh)';
        await new Promise(r => setTimeout(r, 280));
        const before = wins.length;
        await w.tryClose(); // an app with unsaved work still asks first
        if (wins.length === before) return layout(true); // kept open
        cards.splice(cards.indexOf(w), 1);
        if (!cards.length) return done(null);
        offset = Math.min(offset, (cards.length - 1) * step);
        return layout(true);
      }
      if (!mode) { swallowClick(); done(hit && cards.includes(hit) ? hit : null); }
    };
  };
  layout(false);
  requestAnimationFrame(() => layout(true));
}

/* ---------- switching modes when the screen size changes ---------- */
let wasIOS = null;
let rotateT;
function iosMode() {
  const on = isIOS();
  if (on === wasIOS) { if (on) { clearTimeout(rotateT); rotateT = setTimeout(renderHome, 150); } return; } // rotation: lay the home screen out again
  wasIOS = on;
  if (on) { renderHome(); iosSync(); wins.forEach(w => fit(w, area())); }
  else { document.body.classList.remove('ios-app-up', 'ios-switching'); $('#ios-switcher').hidden = true; }
  renderDock(); renderMenubar();
}
addEventListener('resize', iosMode);
setInterval(statusTick, 10000);
statusTick();

if (/DeskroomApp\//.test(navigator.userAgent)) document.body.classList.add('deskroom-app'); // its home bar sits above Android's own gesture area

/* ---------- inside the Deskroom Android app: the phone's Back and Home keys drive Deskroom ---------- */
window.deskroomHome = () => { $('#nc').hidden = $('#cc').hidden = true; goHome(); };
window.deskroomBack = () => { // → true when Deskroom used it
  if ($('#dialogs .alert-back')) { dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); return true; } // a question on screen: Cancel
  if (!$('#nc').hidden || !$('#cc').hidden) { $('#nc').hidden = $('#cc').hidden = true; return true; }
  if (!$('#ios-switcher').hidden) { $('#ios-switcher').close?.(); return true; }
  if (!$('#launchpad').hidden || !$('#spotlight').hidden) { closeOverlays(); return true; }
  const inner = front && !front.minimized && [...front.el.querySelectorAll('.dw-done, .nt-back')].find(b => b.offsetParent); // an app's own "‹ Back"
  if (inner) { inner.click(); return true; }
  if (!wins.some(w => !w.minimized)) return false; // already home: nothing to go back to
  iosBack(); return true;
};

