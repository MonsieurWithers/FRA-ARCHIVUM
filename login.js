import { sb, toEmail, isConfigured, $, esc, level, divisionName } from './core.js';

const form = $('#loginForm');
const msg = $('#loginMsg');
const boot = $('#boot');

if (!isConfigured) {
  msg.textContent = 'Site non configuré : renseigner js/config.js (voir README).';
}
if (new URLSearchParams(location.search).has('refus')) {
  msg.textContent = 'ACCRÉDITATION RÉVOQUÉE OU INEXISTANTE.';
}

// Session déjà ouverte -> on entre directement
(async () => {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return;
  const { data: p } = await sb.from('profiles').select('role,active').eq('id', session.user.id).maybeSingle();
  if (p?.active) location.href = p.role === 'gm' ? 'mj.html' : 'app.html';
})();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function bootSequence(profile) {
  form.classList.add('hidden');
  $('#notice').classList.add('hidden');
  boot.classList.remove('hidden');
  const lv = level(profile.clearance);
  const lines = [
    ['Établissement d\'une liaison chiffrée…', 'OK'],
    ['Vérification des identifiants…', 'OK'],
    [`Agent : <span class="hl">${esc(profile.display_name.toUpperCase())}</span>`, ''],
    [`Habilitation : <span class="hl">NIVEAU ${profile.clearance} — ${esc(lv.name)}</span>`, ''],
    [`Affectation : <span class="hl">${esc((divisionName(profile.division) || 'Non affecté').toUpperCase())}</span>`, ''],
    ['Ouverture de la session…', 'OK'],
  ];
  if (profile.role === 'gm') lines.push(['<span class="hl">Privilèges de direction détectés.</span>', '']);
  for (const [text, ok] of lines) {
    const div = document.createElement('div');
    div.innerHTML = `&gt; ${text} ${ok ? `<span class="ok">[${ok}]</span>` : ''}`;
    boot.append(div);
    await sleep(380);
  }
  const last = document.createElement('div');
  last.className = 'cursor';
  last.innerHTML = '&gt; Accès autorisé ';
  boot.append(last);
  await sleep(700);
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  msg.textContent = '';
  const fd = new FormData(form);
  const username = String(fd.get('username') || '').trim();
  const password = String(fd.get('password') || '');
  const btn = form.querySelector('button');
  btn.disabled = true; btn.textContent = 'Vérification…';

  const { data, error } = await sb.auth.signInWithPassword({ email: toEmail(username), password });
  if (error) {
    const bad = error.code === 'invalid_credentials' || /invalid login credentials/i.test(error.message);
    msg.innerHTML = (bad ? 'IDENTIFIANTS INVALIDES — TENTATIVE ENREGISTRÉE.' : 'CONNEXION REFUSÉE.')
      + `<div style="font-weight:400;font-size:11.5px;color:#555;margin-top:4px">Compte : ${toEmail(username).replace(/</g, '&lt;')} · Détail : ${String(error.message || error.code || error.status).replace(/</g, '&lt;')}</div>`;
    btn.disabled = false; btn.textContent = 'Ouvrir la session';
    return;
  }
  const { data: profile } = await sb.from('profiles').select('*').eq('id', data.user.id).maybeSingle();
  if (!profile || !profile.active) {
    await sb.auth.signOut();
    msg.textContent = 'ACCRÉDITATION RÉVOQUÉE OU INEXISTANTE.';
    btn.disabled = false; btn.textContent = 'Ouvrir la session';
    return;
  }
  await bootSequence(profile);
  location.href = profile.role === 'gm' ? 'mj.html' : 'app.html';
});
