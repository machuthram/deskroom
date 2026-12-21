// The sign-in page. A separate file because Deskroom's pages allow no inline scripts.
const $ = s => document.querySelector(s);
const prefs = (() => { try { return JSON.parse(localStorage.getItem('deskroom.prefs')) || {}; } catch { return {}; } })();
document.documentElement.dataset.wallpaper = prefs.wallpaper || 'dusk'; // the wallpaper this browser chose for the desktop
const form = $('#signin'), msg = $('#msg'), pass = $('#password'), code = $('#code');
const H = { 'X-Deskroom': '1' };

fetch('/api/auth', { headers: H }).then(r => r.json()).then(a => {
  if (a.signedIn) return location.replace('/');
  if (!a.twoFactor) return;
  code.hidden = $('#code-label').hidden = $('#key-help').hidden = !(code.required = true);
  $('summary').textContent = 'Forgot the password, or no code yet?';
}).catch(() => {});

form.onsubmit = async e => {
  e.preventDefault();
  const go = form.querySelector('button');
  go.disabled = true; msg.hidden = true;
  try {
    const r = await fetch('/api/login', { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pass.value, code: code.value.replace(/\s/g, '') }) });
    if (r.ok) return location.replace('/');
    msg.textContent = (await r.text()) || 'That didn’t work. Try again.';
  } catch { msg.textContent = 'Deskroom can’t be reached. Check your connection and try again.'; }
  msg.hidden = false; go.disabled = false;
  form.classList.remove('shake'); void form.offsetWidth; form.classList.add('shake'); // the panel shakes, like a wrong passcode
  (code.required && code.value ? code : pass).select();
};
