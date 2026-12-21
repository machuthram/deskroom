/* ---------- Sketches in Notes: draw with finger, pen or mouse; each sketch is an .svg in the notes' Drawings folder ---------- */
// The .svg shows anywhere as a picture; the strokes ride along in its <metadata>, so it opens here again for editing.
const DW_COLORS = ['#1c1c1e', '#ff3b30', '#ff9500', '#34c759', '#007aff', '#af52de'];
const DW_SIZES = [[2, 18, 'S'], [4, 28, 'M'], [9, 44, 'L']]; // pen width, text size, label
const DW_TOOLS = [['pen', '✏️', 'Pen'], ['line', '╱', 'Line'], ['arrow', '↗', 'Arrow'], ['rect', '▭', 'Box'], ['ellipse', '◯', 'Circle'], ['text', 'T', 'Text'], ['eraser', '⌫', 'Eraser'], ['hand', '✋', 'Move around']];
const xmlEsc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function dwBounds(items) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  const add = (x, y, r = 0) => { x1 = Math.min(x1, x - r); y1 = Math.min(y1, y - r); x2 = Math.max(x2, x + r); y2 = Math.max(y2, y + r); };
  for (const it of items) {
    if (it.t === 'pen') it.p.forEach(p => add(p[0], p[1], it.w));
    else if (it.t === 'text') { add(it.at[0], it.at[1] - it.w); add(it.at[0] + it.s.length * it.w * 0.6, it.at[1] + it.w * 0.3 * it.s.split('\n').length * 3.3); }
    else { add(...it.a, it.w); add(...it.b, it.w); }
  }
  return isFinite(x1) ? { x: x1 - 20, y: y1 - 20, w: x2 - x1 + 40, h: y2 - y1 + 40 } : { x: 0, y: 0, w: 800, h: 600 };
}
const penPath = p => p.length < 2 ? `M${p[0][0]} ${p[0][1]}l0.01 0` : 'M' + p[0][0] + ' ' + p[0][1] + p.slice(1).map((q, i) => { const m = p[i]; return ` Q${m[0]} ${m[1]} ${(m[0] + q[0]) / 2} ${(m[1] + q[1]) / 2}`; }).join('') + ` L${p.at(-1)[0]} ${p.at(-1)[1]}`;
const arrowHead = (a, b, w) => { const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), l = 10 + w * 3; return [[b[0] - l * Math.cos(ang - 0.45), b[1] - l * Math.sin(ang - 0.45)], [b[0] - l * Math.cos(ang + 0.45), b[1] - l * Math.sin(ang + 0.45)]]; };
function dwSvg(doc) {
  const b = dwBounds(doc.items), bg = doc.bg === 'dark' ? '#1c1c1e' : '#ffffff', out = [];
  for (const it of doc.items) {
    const st = `stroke="${it.c}" stroke-width="${it.w}" stroke-linecap="round" stroke-linejoin="round" fill="none"`;
    if (it.t === 'pen') out.push(`<path d="${penPath(it.p)}" ${st}/>`);
    else if (it.t === 'line') out.push(`<line x1="${it.a[0]}" y1="${it.a[1]}" x2="${it.b[0]}" y2="${it.b[1]}" ${st}/>`);
    else if (it.t === 'arrow') { const [h1, h2] = arrowHead(it.a, it.b, it.w); out.push(`<path d="M${it.a[0]} ${it.a[1]}L${it.b[0]} ${it.b[1]}M${h1[0]} ${h1[1]}L${it.b[0]} ${it.b[1]}L${h2[0]} ${h2[1]}" ${st}/>`); }
    else if (it.t === 'rect') out.push(`<rect x="${Math.min(it.a[0], it.b[0])}" y="${Math.min(it.a[1], it.b[1])}" width="${Math.abs(it.b[0] - it.a[0])}" height="${Math.abs(it.b[1] - it.a[1])}" rx="4" ${st}/>`);
    else if (it.t === 'ellipse') out.push(`<ellipse cx="${(it.a[0] + it.b[0]) / 2}" cy="${(it.a[1] + it.b[1]) / 2}" rx="${Math.abs(it.b[0] - it.a[0]) / 2}" ry="${Math.abs(it.b[1] - it.a[1]) / 2}" ${st}/>`);
    else if (it.t === 'text') out.push(`<text x="${it.at[0]}" y="${it.at[1]}" fill="${it.c}" font-family="system-ui, sans-serif" font-size="${it.w}">${it.s.split('\n').map((l, i) => `<tspan x="${it.at[0]}" dy="${i ? it.w * 1.25 : 0}">${xmlEsc(l)}</tspan>`).join('')}</text>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.x} ${b.y} ${b.w} ${b.h}" width="${Math.round(b.w)}" height="${Math.round(b.h)}">\n<metadata id="deskroom-drawing">${xmlEsc(JSON.stringify(doc))}</metadata>\n<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="${bg}"/>\n${out.join('\n')}\n</svg>\n`;
}
function dwParse(svg) {
  const m = /<metadata id="deskroom-drawing">([\s\S]*?)<\/metadata>/.exec(svg);
  if (!m) return null;
  try { const d = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')); return Array.isArray(d.items) ? d : null; } catch { return null; }
}

// sketchBoard(host, { folder, path, onDone }): the board inside a Notes window. path = an existing sketch to edit,
// or null for a new one (saved as "Drawing <date>.svg" once something is drawn). onDone(path or null) after it is saved.
function sketchBoard(host, { folder, path, onDone }) {
  const FOLDER = folder, boardCol = host;
  let cur = null, saveTimer = null, saving = null, tool = 'pen', color = DW_COLORS[0], size = 1;
  const keys = e => { if (!host.isConnected) return removeEventListener('keydown', keys); if (typing(e) || !cur) return; if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.stopPropagation(); e.shiftKey ? redo() : undo(); } };
  addEventListener('keydown', keys, true);
  async function done() { await save(); removeEventListener('keydown', keys, true); onDone?.(cur.path); }
  // ----- the board -----
  let canvas, ctx, view = { x: 0, y: 0, z: 1 }, live = null, toolbar;
  function renderBoard() {
    const bar = mk('div', 'nt-bar dw-bar'), tools = mk('div', 'dw-group'), colors = mk('div', 'dw-group'), sizes = mk('div', 'segmented');
    for (const [k, ic, l] of DW_TOOLS) { const b = tools.appendChild(btn(ic, () => { tool = k; paintBar(); }, 'dw-tool', l)); b.dataset.tool = k; }
    for (const c of DW_COLORS) { const b = colors.appendChild(btn('', () => { color = c; if (tool === 'eraser' || tool === 'hand') tool = 'pen'; paintBar(); }, 'dw-color', 'Colour')); b.style.setProperty('--c', c); b.dataset.color = c; }
    DW_SIZES.forEach(([, , l], i) => { const b = sizes.appendChild(btn(l, () => { size = i; paintBar(); })); b.dataset.size = i; });
    bar.append(btn('‹ Done', done, 'link dw-done'), tools, colors, sizes,
      btn('↶', undo, 'dk-act', 'Undo'), btn('↷', redo, 'dk-act', 'Redo'), mk('span', 'nt-status', ''),
      btn(cur.doc.bg === 'dark' ? '☀︎' : '☾', () => { change(d => { d.bg = d.bg === 'dark' ? 'white' : 'dark'; }); renderBoard(); }, 'dk-act', 'Board colour'),
      btn('⋯', more, 'dk-act', 'More'));
    toolbar = bar;
    const host = mk('div', 'dw-host'); canvas = host.appendChild(mk('canvas', 'dw-canvas'));
    host.classList.toggle('dark', cur.doc.bg === 'dark');
    boardCol.replaceChildren(bar, host);
    ctx = canvas.getContext('2d');
    new ResizeObserver(() => fit()).observe(host);
    bindInput(); paintBar(); fit(true);
    status(cur.name ? '' : 'New drawing');
  }
  const status = s => { const el = boardCol.querySelector('.nt-status'); if (el) el.textContent = s; };
  function paintBar() {
    toolbar.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === tool));
    toolbar.querySelectorAll('[data-color]').forEach(b => b.classList.toggle('on', b.dataset.color === color && tool !== 'eraser'));
    toolbar.querySelectorAll('[data-size]').forEach(b => b.classList.toggle('on', +b.dataset.size === size));
    if (canvas) canvas.style.cursor = tool === 'hand' ? 'grab' : tool === 'text' ? 'text' : 'crosshair';
  }
  function fit(center) {
    const r = canvas.parentElement.getBoundingClientRect(), dpr = devicePixelRatio || 1;
    canvas.width = Math.max(1, r.width * dpr); canvas.height = Math.max(1, r.height * dpr); canvas.style.width = r.width + 'px'; canvas.style.height = r.height + 'px';
    if (center && cur.doc.items.length) { const b = dwBounds(cur.doc.items); view.z = Math.min(2, Math.max(0.2, Math.min(r.width / b.w, r.height / b.h))); view.x = b.x - (r.width / view.z - b.w) / 2; view.y = b.y - (r.height / view.z - b.h) / 2; }
    else if (center) view = { x: 0, y: 0, z: 1 };
    draw();
  }
  function drawItem(it) {
    ctx.strokeStyle = ctx.fillStyle = cur.doc.bg === 'dark' && it.c === '#1c1c1e' ? '#f2f2f7' : it.c; ctx.lineWidth = it.w; ctx.lineCap = ctx.lineJoin = 'round';
    if (it.t === 'pen') { ctx.stroke(new Path2D(penPath(it.p))); return; }
    if (it.t === 'text') { ctx.font = `${it.w}px system-ui, sans-serif`; it.s.split('\n').forEach((l, i) => ctx.fillText(l, it.at[0], it.at[1] + i * it.w * 1.25)); return; }
    ctx.beginPath();
    if (it.t === 'line') { ctx.moveTo(...it.a); ctx.lineTo(...it.b); }
    else if (it.t === 'arrow') { const [h1, h2] = arrowHead(it.a, it.b, it.w); ctx.moveTo(...it.a); ctx.lineTo(...it.b); ctx.moveTo(...h1); ctx.lineTo(...it.b); ctx.lineTo(...h2); }
    else if (it.t === 'rect') ctx.roundRect(Math.min(it.a[0], it.b[0]), Math.min(it.a[1], it.b[1]), Math.abs(it.b[0] - it.a[0]), Math.abs(it.b[1] - it.a[1]), 4);
    else if (it.t === 'ellipse') ctx.ellipse((it.a[0] + it.b[0]) / 2, (it.a[1] + it.b[1]) / 2, Math.abs(it.b[0] - it.a[0]) / 2, Math.abs(it.b[1] - it.a[1]) / 2, 0, 0, 7);
    ctx.stroke();
  }
  function draw() {
    if (!ctx) return;
    const dpr = devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr * view.z, 0, 0, dpr * view.z, -view.x * dpr * view.z, -view.y * dpr * view.z);
    for (const it of cur.doc.items) drawItem(it);
    if (live) drawItem(live);
  }

  // ----- input: one finger/pen/mouse draws; two fingers move and zoom; wheel scrolls, ⌘/Ctrl-wheel zooms -----
  function bindInput() {
    const pts = new Map(); let pinch = null, erased = false, panFrom = null;
    const world = e => { const r = canvas.getBoundingClientRect(); return [view.x + (e.clientX - r.left) / view.z, view.y + (e.clientY - r.top) / view.z]; };
    const rnd = v => Math.round(v * 10) / 10;
    canvas.onpointerdown = async e => {
      canvas.setPointerCapture(e.pointerId); pts.set(e.pointerId, e);
      if (pts.size === 2) { live = null; draw(); const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), z: view.z, mid: world({ clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 }) }; return; }
      if (pts.size > 2) return;
      const p = world(e), [pw, tw] = DW_SIZES[size];
      if (tool === 'hand' || e.button === 1) { panFrom = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y }; return; }
      if (tool === 'eraser') { erased = false; eraseAt(p); return; }
      if (tool === 'text') {
        pts.delete(e.pointerId);
        const s = await dlg.prompt('Text', '', 'Add');
        if (s && s.trim()) change(d => d.items.push({ t: 'text', c: color, w: tw, at: p.map(rnd), s: s.trim() }));
        return;
      }
      live = tool === 'pen' ? { t: 'pen', c: color, w: pw, p: [p.map(rnd)] } : { t: tool, c: color, w: pw, a: p.map(rnd), b: p.map(rnd) };
      draw();
    };
    canvas.onpointermove = e => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, e);
      if (pinch && pts.size === 2) {
        const [a, b] = [...pts.values()], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), r = canvas.getBoundingClientRect();
        view.z = Math.min(8, Math.max(0.1, pinch.z * d / pinch.d));
        const mx = (a.clientX + b.clientX) / 2 - r.left, my = (a.clientY + b.clientY) / 2 - r.top;
        view.x = pinch.mid[0] - mx / view.z; view.y = pinch.mid[1] - my / view.z; draw(); return;
      }
      if (panFrom) { view.x = panFrom.vx - (e.clientX - panFrom.x) / view.z; view.y = panFrom.vy - (e.clientY - panFrom.y) / view.z; draw(); return; }
      const p = world(e);
      if (tool === 'eraser') { eraseAt(p); return; }
      if (!live) return;
      if (live.t === 'pen') { const l = live.p.at(-1); if (Math.hypot(p[0] - l[0], p[1] - l[1]) * view.z > 1.5) live.p.push(p.map(rnd)); }
      else live.b = p.map(rnd);
      draw();
    };
    canvas.onpointerup = canvas.onpointercancel = e => {
      pts.delete(e.pointerId);
      if (pinch) { if (pts.size < 2) pinch = null; return; }
      panFrom = null;
      if (live && e.type === 'pointerup') { const it = live; live = null; if (it.t === 'pen' || Math.hypot(it.b[0] - it.a[0], it.b[1] - it.a[1]) > 2) change(d => d.items.push(it)); else draw(); }
      else { live = null; draw(); }
    };
    canvas.onwheel = e => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) { const p = world(e), r = canvas.getBoundingClientRect(); view.z = Math.min(8, Math.max(0.1, view.z * Math.exp(-e.deltaY / 300))); view.x = p[0] - (e.clientX - r.left) / view.z; view.y = p[1] - (e.clientY - r.top) / view.z; }
      else { view.x += e.deltaX / view.z; view.y += e.deltaY / view.z; }
      draw();
    };
    function eraseAt(p) { // removes whole strokes or shapes the eraser touches; one undo step per drag
      const r = 8 / view.z, near = it => {
        const segs = it.t === 'pen' ? it.p.map((q, i) => [it.p[Math.max(0, i - 1)], q]) : it.t === 'text' ? [[it.at, [it.at[0] + it.s.length * it.w * 0.6, it.at[1]]]] :
          it.t === 'rect' ? [[it.a, [it.b[0], it.a[1]]], [[it.b[0], it.a[1]], it.b], [it.b, [it.a[0], it.b[1]]], [[it.a[0], it.b[1]], it.a]] :
          it.t === 'ellipse' ? Array.from({ length: 24 }, (_, i) => { const c = [(it.a[0] + it.b[0]) / 2, (it.a[1] + it.b[1]) / 2], rx = Math.abs(it.b[0] - it.a[0]) / 2, ry = Math.abs(it.b[1] - it.a[1]) / 2, f = k => [c[0] + rx * Math.cos(k * Math.PI / 12), c[1] + ry * Math.sin(k * Math.PI / 12)]; return [f(i), f(i + 1)]; }) : [[it.a, it.b]];
        return segs.some(([a, b]) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) <= r + it.w / 2 + (it.t === 'text' ? it.w / 2 : 0); });
      };
      const keep = cur.doc.items.filter(it => !near(it));
      if (keep.length === cur.doc.items.length) return;
      if (!erased) { erased = true; change(d => { d.items = keep; }); } else { cur.doc.items = keep; draw(); scheduleSave(); }
    }
  }

  // ----- changes, undo, saving -----
  function change(fn) { cur.undo.push(JSON.stringify(cur.doc)); if (cur.undo.length > 100) cur.undo.shift(); cur.redo = []; fn(cur.doc); draw(); scheduleSave(); }
  function undo() { if (!cur?.undo.length) return; cur.redo.push(JSON.stringify(cur.doc)); cur.doc = JSON.parse(cur.undo.pop()); draw(); scheduleSave(); }
  function redo() { if (!cur?.redo.length) return; cur.undo.push(JSON.stringify(cur.doc)); cur.doc = JSON.parse(cur.redo.pop()); draw(); scheduleSave(); }
  const scheduleSave = () => { status('Edited'); clearTimeout(saveTimer); saveTimer = setTimeout(save, 1000); };
  async function save() {
    clearTimeout(saveTimer);
    if (!cur || JSON.stringify(cur.doc) === cur.saved || (!cur.path && !cur.doc.items.length)) return;
    if (saving) return saving.then(() => save());
    const d = cur, json = JSON.stringify(d.doc), svg = dwSvg(d.doc);
    saving = (async () => {
      try {
        if (!d.path) { // new drawing: named by when it was started; never overwrites another file
          const stamp = new Date().toLocaleString('sv').slice(0, 16).replace(' ', ' at ').replace(':', '.');
          await api('fs/mkdir', { path: FOLDER, exist_ok: 1 }, 'POST').catch(() => {});
          for (let i = 1; ; i++) {
            const name = `Drawing ${stamp}${i > 1 ? ' ' + i : ''}.svg`;
            try { await api('fs/write', { path: `${FOLDER}/${name}` }, 'PUT', svg); d.path = `${FOLDER}/${name}`; d.name = name; break; } catch (e) { if (e.status !== 409 || i > 50) throw e; }
          }
        } else await api('fs/write', { path: d.path, overwrite: 1 }, 'PUT', svg);
        d.saved = json;
        if (d === cur) status(JSON.stringify(d.doc) === json ? 'Saved' : 'Edited');
      } catch (e) { if (d === cur) status('Not saved: ' + e.message); }
    })();
    await saving; saving = null;
  }
  async function more() {
    const choice = await sheet({ title: 'This drawing', icon: '🎨', buttons: [['Cancel', null], ['Clear the Board', 'clear']] });
    if (choice === 'clear' && cur.doc.items.length) change(d => { d.items = []; });
  }
  (async () => {
    if (!path) cur = { path: null, name: null, doc: { v: 1, bg: 'white', items: [] }, saved: '', undo: [], redo: [] };
    else {
      let doc; try { doc = dwParse(await api('fs/read', { path })); } catch (e) { await err(e); return onDone?.(null); }
      if (!doc) { await dlg.alert('This picture wasn’t drawn here, so it can’t be edited.'); return onDone?.(null); }
      cur = { path, name: path.split('/').pop(), doc, saved: JSON.stringify(doc), undo: [], redo: [] };
    }
    renderBoard();
  })();
  return { dirty: () => !!cur && JSON.stringify(cur.doc) !== cur.saved && cur.doc.items.length > 0, save: () => save() };
}
