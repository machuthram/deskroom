/* ---------- start up ---------- */
applyPrefs();
addSpace(); // Desktop 1
curSpace().el.prepend($('#desktop'), $('#ios-home'));
$('#mb-spot').onclick = () => toggleSpotlight();
$('#mb-cc').onclick = () => toggleCC();
$('#mb-clock').onclick = () => toggleNC();
clockTick();
setInterval(clockTick, 10000);
renderMenubar();
renderDock();
(async () => {
  try { SYS = await api('sys'); } catch {}
  if (SYS.desktop) DESKTOP = SYS.desktop;
  if (SYS.features?.terminal === false) delete SYSAPPS.terminal; // turned off on the server: no app, no menu items
  if (SYS.features?.docker === 'off') delete SYSAPPS.docker;
  document.title = SYS.hostname || 'Deskroom';
  SRV = await api('server-apps').catch(() => []);
  renderDock();
  renderMenubar();
  if (!SYS.drives?.find(d => d.id === DESKTOP.split('/')[1])?.ro) await api('fs/mkdir', { path: DESKTOP, exist_ok: 1 }, 'POST').catch(() => {}); // read-only: the server made it at start
  folderView($('#desktop'), DESKTOP, { desktop: true });
  views.add({ load: renderHome }); // the iPhone home screen shows the Desktop's web shortcuts
  wasIOS = null;
  iosMode();
})();

// an open page notices when Deskroom itself was updated, so it never runs old code against the new server
(async () => {
  const v = (await api('version').catch(() => ({}))).v;
  let told = false;
  const look = async () => { const now = (await api('version').catch(() => ({}))).v; if (v && now && now !== v && !told) { told = true; notify('Deskroom was updated', 'Click here to reload and get the new version.', '⬆️', safeReload); } };
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && look());
  setInterval(look, 5 * 60000);
})();
