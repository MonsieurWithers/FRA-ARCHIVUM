import { sb, requireProfile, logout, $, $$, h, esc, level, levelBadge, fmtDate, toast, setClassBanners, divisionName, docDate, tagChips, signedUrl } from './core.js';
import { LEVELS, DIVISIONS } from './config.js';
import { buildSheet } from './sheet.js';
import { setupPlayerEvents } from './events.js';
import { bindAudioButton, sfx } from './sound.js';
import { startShell, drawWho } from './shell.js';
import { createGlobe, markerCard, STATUS } from './globe.js';
import { initConsole, updateConsoleProfile } from './console.js';

let profile = await requireProfile();
if (!profile) throw new Error('no profile');

const view = $('#view');
const state = { docs: [], unlocks: new Set(), messages: [], notices: [], q: '', cat: '', div: '', tag: '', onlyOpen: false, openMsg: null, markers: [], globe: null, mapSel: null };
const SEEN_KEY = `fra-seen-${profile.id}`;
const READ_KEY = `fra-read-${profile.id}`;
const seen = new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]'));
const read = new Set(JSON.parse(localStorage.getItem(READ_KEY) || '[]'));
const markSeen = (id) => { seen.add(id); localStorage.setItem(SEEN_KEY, JSON.stringify([...seen])); };
const markRead = (id) => { read.add(id); localStorage.setItem(READ_KEY, JSON.stringify([...read])); drawMsgCount(); };

const shell = startShell(profile);
initConsole(profile);
if (profile.role === 'gm') $('#gmLink').classList.remove('hidden');
$('#logout').onclick = logout;
bindAudioButton($('#audioBtn'));
window.addEventListener('fra-search', (e) => { state.q = e.detail; location.hash = '#/archives'; route(); });

const REMINDERS = [
  'Verrouillez votre poste avant de quitter votre bureau.',
  'Le besoin d\'en connaître prime sur le niveau d\'habilitation.',
  'Ne discutez jamais du contenu des archives hors d\'une zone sécurisée.',
  'Tout document imprimé doit être restitué au service des archives en fin de journée.',
  'Signalez à la Sécurité et Affaires Internes tout comportement inhabituel d\'un collègue.',
  'Votre accord de non-divulgation reste en vigueur après la fin de votre affectation.',
];

// ---------- Présence (visible par le MJ) ----------
const presence = sb.channel('fra-presence', { config: { presence: { key: profile.id } } });
presence.subscribe(async (status) => {
  if (status === 'SUBSCRIBED') {
    await presence.track({ username: profile.username, display_name: profile.display_name, role: profile.role, at: new Date().toISOString() });
  }
});

// ---------- Données ----------
async function loadDocs() {
  const [{ data: docs, error }, { data: unl }] = await Promise.all([
    sb.from('documents').select('id,code,title,category,division,clearance,locked,published,sort_order,updated_at,created_at,doc_date,tags')
      .eq('published', true).order('sort_order').order('code'),
    sb.from('document_unlocks').select('document_id,degraded').eq('user_id', profile.id),
  ]);
  if (error) { toast(error.message, 'error'); return; }
  state.docs = docs || [];
  state.unlocks = new Set((unl || []).filter((u) => !u.degraded).map((u) => u.document_id));
  state.recovered = new Map((unl || []).filter((u) => u.degraded > 0).map((u) => [u.document_id, u.degraded]));
  if (!localStorage.getItem(SEEN_KEY)) state.docs.forEach((d) => markSeen(d.id)); // première visite : rien de "nouveau"
}

async function loadMessages() {
  const { data } = await sb.from('events').select('id,type,payload,created_at,target')
    .in('type', ['transmission', 'notice']).order('created_at', { ascending: false }).limit(60);
  state.messages = (data || []).filter((e) => e.type === 'transmission');
  state.notices = (data || []).filter((e) => e.type === 'notice');
  drawMsgCount();
}

function drawMsgCount() {
  const n = state.messages.filter((m) => !read.has(m.id)).length;
  const el = $('#msgCount');
  el.textContent = n; el.classList.toggle('hidden', !n);
}

const canRead = (d) => profile.role === 'gm' || state.unlocks.has(d.id) || (profile.clearance >= d.clearance && !d.locked);

// ---------- Vue : accueil ----------
function renderHome() {
  setNav('accueil');
  setClassBanners(profile.clearance);
  const recent = [...state.docs].sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at)).slice(0, 6);
  const unread = state.messages.filter((m) => !read.has(m.id));
  const reminder = REMINDERS[new Date().getDate() % REMINDERS.length];
  view.innerHTML = `
    <div class="page-head">
      <div><div class="kicker">ARCHIVUM › Accueil</div><h1>Bonjour, ${esc(profile.display_name)}</h1></div>
      <div class="muted mono" style="font-size:12px">${new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div>
    </div>
    <div class="home-grid">
      <div>
        <div class="panel">
          <h3>Avis de service</h3>
          ${state.notices.length ? state.notices.slice(0, 6).map((n) => `
            <div class="bulletin"><span class="t">${fmtDate(n.created_at, true)}</span>${esc(n.payload?.message || '')}</div>`).join('')
            : '<div class="dim">Aucun avis de service.</div>'}
        </div>
        <div class="panel">
          <h3>Dernières mises à jour des archives</h3>
          ${recent.length ? `<table class="mini-list"><tbody>${recent.map((d) => `
            <tr data-id="${d.id}"><td class="code">${esc(d.code || '—')}</td>
            <td>${esc(d.title)}${seen.has(d.id) ? '' : ' <span class="tag red" style="font-size:9.5px">nouveau</span>'}</td>
            <td style="text-align:right">${levelBadge(d.clearance)}</td></tr>`).join('')}</tbody></table>`
            : '<div class="dim">Aucun dossier publié.</div>'}
        </div>
      </div>
      <div>
        <div class="panel">
          <h3>Ma session</h3>
          <dl class="kv" style="font-size:13px;grid-template-columns:120px 1fr">
            <dt>Habilitation</dt><dd>${levelBadge(profile.clearance)}</dd>
            <dt>Affectation</dt><dd>${esc(divisionName(profile.division) || 'Non affecté')}</dd>
            <dt>Dérogations</dt><dd>${state.unlocks.size}</dd>
            <dt>Poste</dt><dd class="mono">${shell.ws}</dd>
          </dl>
        </div>
        <div class="panel">
          <h3>Messagerie</h3>
          ${unread.length ? `<p style="margin:0 0 8px"><b>${unread.length}</b> message(s) non lu(s).</p>` : '<p class="dim" style="margin:0 0 8px">Aucun nouveau message.</p>'}
          ${state.messages.slice(0, 3).map((m) => `<div class="bulletin"><span class="t">${fmtDate(m.created_at)}</span>${read.has(m.id) ? '' : '<b>'}${esc(m.payload?.subject || '(sans objet)')}${read.has(m.id) ? '' : '</b>'}</div>`).join('')}
          <a class="btn sm" href="#/messages" style="margin-top:8px">Ouvrir la messagerie</a>
        </div>
        <div class="panel">
          <h3>Rappel de sécurité</h3>
          <div class="reminder">${esc(reminder)}</div>
        </div>
      </div>
    </div>`;
  view.querySelector('.mini-list')?.addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-id]'); if (tr) location.hash = `#/doc/${tr.dataset.id}`;
  });
}

// ---------- Vue : archives ----------
function renderIndex() {
  setNav('archives');
  setClassBanners(profile.clearance);
  const cats = [...new Set(state.docs.map((d) => d.category).filter(Boolean))].sort();
  const allTags = [...new Set(state.docs.flatMap((d) => d.tags || []))].sort();
  view.innerHTML = `
    <div class="page-head">
      <div><div class="kicker">ARCHIVUM › Archives</div><h1>Registre des dossiers</h1></div>
      <div class="muted" style="font-size:12.5px">Votre habilitation : ${levelBadge(profile.clearance)}</div>
    </div>
    <div class="filters">
      <input class="input" id="q" placeholder="Rechercher (référence, objet)…" value="${esc(state.q)}">
      <select class="input" id="div" style="max-width:260px">
        <option value="">Toutes divisions</option>
        ${DIVISIONS.filter((v) => state.docs.some((d) => d.division === v.code)).map((v) => `<option value="${v.code}" ${v.code === state.div ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}
      </select>
      <select class="input" id="cat" style="max-width:220px">
        <option value="">Toutes catégories</option>
        ${cats.map((c) => `<option ${c === state.cat ? 'selected' : ''}>${esc(c)}</option>`).join('')}
      </select>
      <select class="input" id="tag" style="max-width:200px">
        <option value="">Tous les mots-clés</option>
        ${allTags.map((t) => `<option ${t === state.tag ? 'selected' : ''}>${esc(t)}</option>`).join('')}
      </select>
      <label class="check" style="margin:0"><input type="checkbox" id="onlyOpen" ${state.onlyOpen ? 'checked' : ''}> Accessibles uniquement</label>
    </div>
    <p class="results-count" id="count"></p>
    <div style="border:1px solid var(--line2)">
      <table class="doc-table">
        <thead><tr><th>Référence</th><th>Objet</th><th class="hide-m">Catégorie</th><th>Classification</th><th class="hide-m">Date</th><th class="hide-m">Accès</th></tr></thead>
        <tbody id="rows"></tbody>
      </table>
    </div>`;
  const drawRows = () => {
    const q = state.q.toLowerCase();
    const list = state.docs.filter((d) =>
      (!q || `${d.code} ${d.title} ${(d.tags || []).join(' ')}`.toLowerCase().includes(q)) &&
      (!state.tag || (d.tags || []).includes(state.tag)) &&
      (!state.cat || d.category === state.cat) &&
      (!state.div || d.division === state.div) &&
      (!state.onlyOpen || canRead(d)));
    $('#rows').innerHTML = list.length ? list.map((d) => {
      const ok = canRead(d);
      const rec = !ok && state.recovered?.has(d.id);
      const status = ok
        ? (state.unlocks.has(d.id) ? '<span class="tag gold">Dérogation</span>' : '<span class="tag green">Autorisé</span>')
        : rec ? `<span class="tag gold">Corrompu · ${100 - state.recovered.get(d.id)} %</span>`
        : (d.locked ? '<span class="tag red">Code requis</span>' : '<span class="tag red">Refusé</span>');
      return `<tr class="doc ${ok || rec ? '' : 'denied'} ${seen.has(d.id) ? '' : 'new'}" data-id="${d.id}">
        <td class="code">${esc(d.code || '—')}</td>
        <td class="title">${esc(d.title)}${d.division ? `<div class="dim" style="font-size:11.5px;font-weight:400">${esc(divisionName(d.division))}</div>` : ''}${(d.tags || []).length ? `<div>${tagChips(d.tags, true)}</div>` : ''}</td>
        <td class="hide-m muted">${esc(d.category || '')}</td>
        <td>${levelBadge(d.clearance)}</td>
        <td class="hide-m muted mono" style="font-size:12px">${fmtDate(docDate(d))}</td>
        <td class="hide-m">${status}</td></tr>`;
    }).join('') : '<tr><td colspan="6" class="empty">Aucun enregistrement ne correspond à la recherche.</td></tr>';
    $('#count').textContent = `${list.length} enregistrement(s) sur ${state.docs.length}`;
  };
  drawRows();
  $('#q').oninput = (e) => { state.q = e.target.value; drawRows(); };
  $('#cat').onchange = (e) => { state.cat = e.target.value; drawRows(); };
  $('#div').onchange = (e) => { state.div = e.target.value; drawRows(); };
  $('#onlyOpen').onchange = (e) => { state.onlyOpen = e.target.checked; drawRows(); };
  $('#tag').onchange = (e) => { state.tag = e.target.value; drawRows(); };
  $('#rows').onclick = (e) => {
    const chip = e.target.closest('.tagchip');
    if (chip) { state.tag = chip.dataset.tag; $('#tag').value = state.tag; return drawRows(); }
    const tr = e.target.closest('tr[data-id]'); if (tr) location.hash = `#/doc/${tr.dataset.id}`;
  };
}

// ---------- Vue : dossier ----------
async function renderDoc(id) {
  setNav('archives');
  setClassBanners(profile.clearance);
  view.innerHTML = '<div class="empty cursor">Récupération du dossier </div>';
  const { data: doc } = await sb.from('documents').select('*').eq('id', id).maybeSingle();
  if (!doc) { view.innerHTML = '<div class="denied-box"><div class="big">Enregistrement introuvable</div><p>Ce dossier n\'existe pas ou a été retiré des archives.</p><a class="btn" href="#/archives">Retour au registre</a></div>'; return; }
  markSeen(doc.id);
  const { data: content } = await sb.from('document_contents').select('*').eq('document_id', id).maybeSingle();

  if (!content && state.recovered?.has(id)) {
    // dossier récupéré par uplink avec perte de données : version corrompue générée par le serveur
    const { data: rec } = await sb.rpc('read_recovered_document', { p_doc: id });
    if (rec) {
      view.innerHTML = '';
      setClassBanners(doc.clearance);
      const wrap = h(`<div class="doc-wrap"><div class="doc-back"><div class="breadcrumb" style="margin:0">ARCHIVUM › <a href="#/archives">Archives</a> › ${esc(doc.code || '')}</div><a class="btn sm ghost" href="#/archives">← Registre</a></div></div>`);
      wrap.append(buildSheet(doc, { summary: rec.summary, body: rec.body }, { viewer: profile, attachments: [], recovered: rec.integrity }));
      view.append(wrap);
      window.scrollTo(0, 0);
      return;
    }
  }

  if (!content) {
    const lv = level(doc.clearance);
    view.innerHTML = `
      <div class="breadcrumb">ARCHIVUM › <a href="#/archives">Archives</a> › ${esc(doc.code || '')}</div>
      <div class="denied-box">
        <div class="big">ACCÈS REFUSÉ</div><p class="mono" style="font-size:12px;color:var(--ink3)">ERREUR FRA-403 · ${doc.locked ? 'CODE D\'ACCÈS REQUIS' : 'HABILITATION INSUFFISANTE'}</p>
        <p class="mono">${esc(doc.code || '')} — ${esc(doc.title)}</p>
        <p>${doc.locked
          ? 'Ce dossier est protégé par un code d\'accès dérogatoire.'
          : `Habilitation requise : <b>niveau ${doc.clearance} — ${esc(lv.name)}</b>.<br>Votre habilitation actuelle : niveau ${profile.clearance}.`}</p>
        ${doc.locked ? `<form id="unlockForm"><input class="input mono" name="code" placeholder="CODE D'ACCÈS" autocomplete="off" required><button class="btn primary">Valider</button></form>` : ''}
        <p class="dim mono" style="font-size:11px;margin-top:22px">CETTE TENTATIVE D'ACCÈS A ÉTÉ CONSIGNÉE.</p>
      </div>`;
    $('#unlockForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const code = new FormData(e.target).get('code');
      const { data: ok, error } = await sb.rpc('unlock_document', { p_doc: id, p_password: code });
      if (error) return toast(error.message, 'error');
      if (ok) { sfx.success(); toast('Code accepté. Accès dérogatoire accordé.', 'ok'); state.unlocks.add(id); renderDoc(id); }
      else { sfx.error(); toast('Code invalide.', 'error'); e.target.reset(); }
    });
    return;
  }

  const { data: atts } = await sb.from('attachments').select('*').eq('document_id', id).order('sort_order').order('created_at');
  const derog = state.unlocks.has(id) && !(profile.clearance >= doc.clearance && !doc.locked);
  view.innerHTML = '';
  setClassBanners(doc.clearance);
  const wrap = h(`<div class="doc-wrap"><div class="doc-back"><div class="breadcrumb" style="margin:0">ARCHIVUM › <a href="#/archives">Archives</a> › ${esc(doc.code || '')}</div><a class="btn sm ghost" href="#/archives">← Registre</a></div></div>`);
  wrap.append(buildSheet(doc, content, { viewer: profile, attachments: atts || [], derog }));
  view.append(wrap);
  window.scrollTo(0, 0);
}

// ---------- Vue : cartographie ----------
async function loadMarkers() {
  const { data } = await sb.from('map_markers').select('*').eq('published', true).order('event_date', { ascending: false, nullsFirst: false });
  state.markers = data || [];
}

async function renderMap() {
  setNav('carte');
  setClassBanners(profile.clearance);
  view.innerHTML = `
    <div class="page-head"><div><div class="kicker">ARCHIVUM › Cartographie</div><h1>Cartographie des incidents</h1></div>
      <div class="muted" style="font-size:12.5px">Faites tourner le globe à la souris · molette pour zoomer</div></div>
    <div class="map-grid">
      <div class="panel" style="padding:0">
        <div id="globe" class="globe"></div>
      </div>
      <div>
        <div class="panel"><h3>Incident sélectionné</h3><div id="mInfo"><div class="dim">Cliquez sur un point du globe ou dans la liste.</div></div></div>
        <div class="panel"><h3>Incidents répertoriés</h3><div id="mList"></div>
          <div class="legend"><span><i style="background:#8f1d1d"></i>Actif</span><span><i style="background:#1b1b1b"></i>Confiné</span><span><i style="background:#fff;border:1px solid #777"></i>Clos</span></div>
        </div>
      </div>
    </div>`;
  await loadMarkers();
  const show = (m) => {
    state.mapSel = m.id;
    $('#mInfo').innerHTML = markerCard(m, { country: state.globe?.countryAt(+m.lat, +m.lon) });
    state.globe?.select(m.id);
    $$('#mList tr').forEach((tr) => tr.classList.toggle('on', tr.dataset.id === m.id));
  };
  const drawList = () => {
    $('#mList').innerHTML = state.markers.length ? `<table class="mini-list"><tbody>${state.markers.map((m) => `
      <tr data-id="${m.id}"><td class="code">${esc(m.code || '—')}</td><td>${esc(m.title)}</td>
      <td style="text-align:right;font-size:11px" class="dim">${(STATUS[m.status] || STATUS.actif).label}</td></tr>`).join('')}</tbody></table>`
      : '<div class="dim">Aucun incident répertorié à votre niveau d\'habilitation.</div>';
  };
  drawList();
  $('#mList').onclick = (e) => {
    const tr = e.target.closest('tr[data-id]'); if (!tr) return;
    const m = state.markers.find((x) => x.id === tr.dataset.id);
    if (m) { show(m); state.globe?.focus(+m.lat, +m.lon); }
  };
  state.globe = await createGlobe($('#globe'), { onMarkerClick: show });
  state.globe?.setMarkers(state.markers);
  const sel = state.markers.find((m) => m.id === state.mapSel);
  if (sel) { show(sel); state.globe?.focus(+sel.lat, +sel.lon); }
}

// ---------- Vue : messagerie ----------
function renderMessages() {
  setNav('messages');
  setClassBanners(profile.clearance);
  const list = state.messages;
  if (!state.openMsg && list.length) state.openMsg = list[0].id;
  view.innerHTML = `
    <div class="page-head"><div><div class="kicker">ARCHIVUM › Messagerie</div><h1>Messages reçus</h1></div>
      <div class="muted" style="font-size:12.5px">${list.length} message(s)</div></div>
    <div class="mail">
      <div class="mail-list">${list.length ? list.map((m) => `
        <div class="mail-item ${m.id === state.openMsg ? 'on' : ''} ${read.has(m.id) ? '' : 'unread'}" data-id="${m.id}">
          <div class="from">${esc(m.payload?.from || 'INCONNU')} · ${fmtDate(m.created_at, true)}</div>
          <div class="subj">${esc(m.payload?.subject || '(sans objet)')}</div>
        </div>`).join('') : '<div class="empty">Boîte de réception vide.</div>'}</div>
      <div class="mail-read" id="mailRead"></div>
    </div>`;
  const drawRead = () => {
    const m = list.find((x) => x.id === state.openMsg);
    const box = $('#mailRead');
    if (!m) { box.innerHTML = '<div class="empty">Sélectionnez un message.</div>'; return; }
    markRead(m.id);
    const p = m.payload || {};
    const media = p.media_url ? ({
      image: `<img src="${esc(p.media_url)}" alt="">`,
      video: `<video src="${esc(p.media_url)}" controls></video>`,
      audio: `<audio src="${esc(p.media_url)}" controls style="width:100%"></audio>`,
    }[p.media_kind] || `<a href="${esc(p.media_url)}" target="_blank" rel="noopener">Ouvrir la pièce jointe ↗</a>`) : '';
    box.innerHTML = `
      <div class="head">
        <h2>${esc(p.subject || '(sans objet)')} ${p.priority ? `<span class="tag red">${esc(p.priority)}</span>` : ''}</h2>
        <div class="mono" style="font-size:12px">De : ${esc(p.from || 'INCONNU')}<br>Reçu le : ${fmtDate(m.created_at, true)}<br>Destinataire : ${m.target ? esc(profile.username.toUpperCase()) : 'DIFFUSION GÉNÉRALE'}</div>
      </div>
      <div class="body">${esc(p.message || '')}</div>
      ${media ? `<div class="media">${media}<div class="dim" style="font-size:11.5px;margin-top:4px">Les pièces jointes expirent 24 h après l'envoi.</div></div>` : ''}`;
    $$('.mail-item').forEach((el) => el.classList.toggle('on', el.dataset.id === m.id));
    $(`.mail-item[data-id="${m.id}"]`)?.classList.remove('unread');
  };
  drawRead();
  view.querySelector('.mail-list').onclick = (e) => {
    const it = e.target.closest('.mail-item'); if (!it) return;
    state.openMsg = it.dataset.id; drawRead();
  };
}

// ---------- Vue : mon dossier ----------
function renderProfile() {
  setNav('profil');
  setClassBanners(profile.clearance);
  view.innerHTML = `
    <div class="page-head"><div><div class="kicker">ARCHIVUM › Mon dossier</div><h1>Dossier personnel</h1></div></div>
    <div class="panel">
      <h3>Fiche agent</h3>
      <div class="dossier-card">
        <div class="photo" id="myPhoto">PHOTOGRAPHIE<br>NON NUMÉRISÉE</div>
        <dl class="kv">
          <dt>Nom</dt><dd>${esc(profile.display_name)}</dd>
          <dt>Matricule</dt><dd class="mono">${esc(profile.username.toUpperCase())}</dd>
          <dt>Habilitation</dt><dd>${levelBadge(profile.clearance)}</dd>
          <dt>Affectation</dt><dd>${esc(divisionName(profile.division) || 'Non affecté')}</dd>
          <dt>Statut</dt><dd>${esc(profile.affiliation || (profile.role === 'gm' ? 'Direction' : 'Personnel permanent'))}</dd>
          <dt>Dérogations</dt><dd>${state.unlocks.size} dossier(s)</dd>
          <dt>Date d'entrée</dt><dd>${fmtDate(profile.created_at)}</dd>
        </dl>
      </div>
    </div>
    <div class="panel">
      <h3>Niveaux d'habilitation</h3>
      <dl class="kv">${LEVELS.map((l, i) => `<dt>Niveau ${i}</dt><dd>${levelBadge(i)} ${i <= profile.clearance ? '<span class="dim">— autorisé</span>' : ''}</dd>`).join('')}</dl>
    </div>
    <div class="panel">
      <h3>Changer mon mot de passe</h3>
      <form id="pwForm" style="max-width:380px">
        <label class="field"><span>Nouveau mot de passe</span><input class="input" type="password" name="p1" minlength="6" required autocomplete="new-password"></label>
        <label class="field"><span>Confirmation</span><input class="input" type="password" name="p2" minlength="6" required autocomplete="new-password"></label>
        <button class="btn">Mettre à jour</button>
      </form>
    </div>`;
  if (profile.photo_path) {
    signedUrl(profile.photo_path).then((u) => { $('#myPhoto').innerHTML = `<img src="${u}" alt="">`; }).catch(() => {});
  }
  $('#pwForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    if (fd.get('p1') !== fd.get('p2')) return toast('Les deux mots de passe ne correspondent pas.', 'error');
    const { error } = await sb.auth.updateUser({ password: fd.get('p1') });
    if (error) return toast(error.message, 'error');
    toast('Mot de passe mis à jour.', 'ok'); e.target.reset();
  };
}

// ---------- Routeur ----------
function setNav(name) { $$('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === name)); }

async function route() {
  const hash = location.hash || '#/';
  const m = hash.match(/^#\/doc\/([0-9a-f-]+)/i);
  if (m) return renderDoc(m[1]);
  if (hash.startsWith('#/archives')) return renderIndex();
  if (hash.startsWith('#/messages')) return renderMessages();
  if (hash.startsWith('#/carte')) return renderMap();
  if (hash.startsWith('#/profil')) return renderProfile();
  return renderHome();
}
window.addEventListener('hashchange', route);

await Promise.all([loadDocs(), loadMessages()]);
await route();
setupPlayerEvents(profile);

// ---------- Temps réel ----------
const rerenderLists = () => {
  const hash = location.hash || '#/';
  if (hash === '#/' || hash === '#') renderHome();
  else if (hash.startsWith('#/archives')) renderIndex();
  else if (hash.startsWith('#/messages')) renderMessages();
};

let refreshTimer;
const refresh = () => {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    const before = new Set(state.docs.map((d) => d.id));
    await loadDocs();
    const added = state.docs.filter((d) => !before.has(d.id));
    if (added.length) { sfx.chime(); toast(`Nouveau dossier disponible : ${added.map((d) => d.code || d.title).join(', ')}`); }
    rerenderLists();
  }, 400);
};

sb.channel('fra-player-' + profile.id)
  .on('postgres_changes', { event: '*', schema: 'public', table: 'documents' }, refresh)
  .on('postgres_changes', { event: '*', schema: 'public', table: 'map_markers' }, async () => {
    if (!(location.hash || '').startsWith('#/carte')) return;
    await loadMarkers();
    state.globe?.setMarkers(state.markers);
  })
  .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'events' }, async ({ new: ev }) => {
    if (!['transmission', 'notice'].includes(ev.type)) return;
    await loadMessages();
    rerenderLists();
  })
  .on('postgres_changes', { event: '*', schema: 'public', table: 'document_unlocks', filter: `user_id=eq.${profile.id}` }, (p) => {
    if (p.eventType === 'INSERT') toast('Nouvel accès dérogatoire accordé.', 'ok');
    refresh();
  })
  .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${profile.id}` }, ({ new: n }) => {
    if (!n.active) return logout();
    const changed = n.clearance !== profile.clearance;
    profile = { ...profile, ...n };
    drawWho(profile);
    updateConsoleProfile(n);
    if (changed) { sfx.chime(); toast(`Habilitation mise à jour : niveau ${n.clearance} — ${level(n.clearance).name}`, 'ok', 8000); }
    refresh();
    if ((location.hash || '').startsWith('#/profil')) renderProfile();
  })
  .subscribe();
