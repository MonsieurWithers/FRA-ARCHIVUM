import { sb, requireProfile, logout, $, $$, h, esc, level, levelBadge, fmtDate, toast, setClassBanners, divisionName, docDate, tagChips, signedUrl,
  FICHE_KINDS, ficheKind, isGroup, isFiche, isDivisionFile, sectionOf, DIV_INFO, DIV_DESC, DOSSIER_SECTIONS } from './core.js';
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
const DOC_COLS = 'id,code,title,category,division,clearance,locked,published,sort_order,updated_at,created_at,doc_date,tags';
let hasRelated = true;
async function loadDocList() {
  const run = (cols) => sb.from('documents').select(cols).eq('published', true).order('sort_order').order('code');
  if (hasRelated) {
    const r = await run(DOC_COLS + ',related');
    if (!r.error) return r;
    hasRelated = false;   // script liens_install.sql pas encore exécuté : on continue sans les rattachements
  }
  return run(DOC_COLS);
}
async function loadDocs() {
  const [{ data: docs, error }, { data: unl }] = await Promise.all([
    loadDocList(),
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

// ---------- Lignes de dossiers (partagées par toutes les listes) ----------
const linkedTo = (id) => state.docs.filter((d) => (d.related || []).includes(id));
function accessTag(d) {
  const ok = canRead(d);
  const rec = !ok && state.recovered?.has(d.id);
  return ok
    ? (state.unlocks.has(d.id) ? '<span class="tag gold">Dérogation</span>' : '<span class="tag green">Autorisé</span>')
    : rec ? `<span class="tag gold">Corrompu · ${100 - state.recovered.get(d.id)} %</span>`
    : (d.locked ? '<span class="tag red">Code requis</span>' : '<span class="tag red">Refusé</span>');
}
function docRows(list, { links = false, cat = true, empty = 'Aucun enregistrement.' } = {}) {
  const cols = 4 + (links ? 1 : 0) + (cat ? 1 : 0);
  if (!list.length) return `<tr><td colspan="${cols}" class="empty">${empty}</td></tr>`;
  return list.map((d) => {
    const ok = canRead(d), rec = !ok && state.recovered?.has(d.id);
    const n = links ? linkedTo(d.id).length : 0;
    return `<tr class="doc ${ok || rec ? '' : 'denied'} ${seen.has(d.id) ? '' : 'new'}" data-id="${d.id}">
      <td class="code">${esc(d.code || '—')}</td>
      <td class="title">${esc(d.title)}${!links && d.division ? `<div class="dim" style="font-size:11.5px;font-weight:400">${esc(divisionName(d.division))}</div>` : ''}${(d.tags || []).length ? `<div>${tagChips(d.tags, true)}</div>` : ''}</td>
      ${cat ? `<td class="hide-m muted">${esc(d.category || '')}</td>` : ''}
      <td>${levelBadge(d.clearance)}</td>
      ${links ? `<td class="hide-m mono muted" style="font-size:12px">${n ? `${n} rapport${n > 1 ? 's' : ''}` : '—'}</td>` : `<td class="hide-m muted mono" style="font-size:12px">${fmtDate(docDate(d))}</td>`}
      <td class="hide-m">${accessTag(d)}</td></tr>`;
  }).join('');
}
function docTable(list, opts = {}) {
  const { links = false, cat = true } = opts;
  return `<div class="table-frame"><table class="doc-table">
    <thead><tr><th>Référence</th><th>${links ? 'Désignation' : 'Objet'}</th>${cat ? '<th class="hide-m">Catégorie</th>' : ''}<th>Classification</th><th class="hide-m">${links ? 'Rapports' : 'Date'}</th><th class="hide-m">Accès</th></tr></thead>
    <tbody class="rows">${docRows(list, opts)}</tbody></table></div>`;
}
function bindRows(root) {
  root.addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-id]'); if (tr && !e.target.closest('.tagchip')) location.hash = `#/doc/${tr.dataset.id}`;
  });
}

// ---------- Vue : aberrations ----------
function renderAberrations(key) {
  const kind = FICHE_KINDS.find((k) => k.key === key) || FICHE_KINDS[0];
  setNav('aberrations');
  setClassBanners(profile.clearance);
  const list = state.docs.filter((d) => kind.cats.includes(d.category));
  view.innerHTML = `
    <div class="page-head">
      <div><div class="kicker">ARCHIVUM › Aberrations</div><h1>Aberrations</h1></div>
      <div class="muted" style="font-size:12.5px">Votre habilitation : ${levelBadge(profile.clearance)}</div>
    </div>
    <nav class="tabs">${FICHE_KINDS.map((k) => {
      const n = state.docs.filter((d) => k.cats.includes(d.category)).length;
      return `<a href="#/aberrations/${k.key}" class="${k.key === kind.key ? 'on' : ''}">${esc(k.label)}<span>${n}</span></a>`;
    }).join('')}</nav>
    <p class="lead">${{ evenements: 'Phénomènes et incidents répertoriés par l\'Agence.', entites: 'Êtres anormaux identifiés, observés ou confinés.', objets: 'Objets anormaux saisis, étudiés ou recherchés.' }[kind.key]}</p>
    ${docTable(list, { links: true, cat: false, empty: `Aucune fiche « ${kind.one} » n'est consultable.` })}`;
  bindRows(view);
}

// ---------- Vue : groupes d'intérêt ----------
function renderGroups() {
  setNav('groupes');
  setClassBanners(profile.clearance);
  const list = state.docs.filter((d) => isGroup(d.category));
  view.innerHTML = `
    <div class="page-head">
      <div><div class="kicker">ARCHIVUM › Groupes d'intérêt</div><h1>Groupes d'intérêt</h1></div>
      <div class="muted" style="font-size:12.5px">Votre habilitation : ${levelBadge(profile.clearance)}</div>
    </div>
    <p class="lead">Organisations, cultes, agences et individus dont les activités recoupent celles de l'Agence.</p>
    ${docTable(list, { links: true, cat: false, empty: 'Aucun groupe d\'intérêt n\'est consultable.' })}`;
  bindRows(view);
}

// ---------- Vue : divisions ----------
// dossiers « sur » une division : ses fiches (catégorie Division) et tout ce qui leur est rattaché
function divisionFiles(code) {
  const own = state.docs.filter((d) => isDivisionFile(d.category) && d.division === code);
  const ids = new Set(own.map((d) => d.id));
  const linked = state.docs.filter((d) => !ids.has(d.id) && (d.related || []).some((r) => ids.has(r)));
  return [...own, ...linked];
}
function renderDivisions() {
  setNav('divisions');
  setClassBanners(profile.clearance);
  view.innerHTML = `
    <div class="page-head">
      <div><div class="kicker">ARCHIVUM › Divisions</div><h1>Divisions de l'Agence</h1></div>
    </div>
    <p class="lead">Organisation de la Federal Research Agency telle que définie par le Warden Act (1951).</p>
    <div class="div-list">${DIVISIONS.map((v) => {
      const n = divisionFiles(v.code).length;
      return `<a class="div-item" href="#/division/${v.code}">
        <span class="div-code">${esc(v.code)}</span>
        <span class="div-main"><b>${esc(v.name)}</b><span>${esc(DIV_INFO[v.code] || '')}</span></span>
        <span class="div-count">${n ? `${n} dossier${n > 1 ? 's' : ''}` : ''}</span></a>`;
    }).join('')}</div>`;
}
function renderDivision(code) {
  setNav('divisions');
  setClassBanners(profile.clearance);
  const v = DIVISIONS.find((x) => x.code === code);
  if (!v) return renderDivisions();
  const d = DIV_DESC[v.code] || { text: DIV_INFO[v.code] || '', points: [] };
  const files = divisionFiles(code);
  view.innerHTML = `
    <div class="page-head">
      <div><div class="kicker">ARCHIVUM › <a href="#/divisions">Divisions</a> › ${esc(v.code)}</div><h1>${esc(v.name)}</h1></div>
    </div>
    <div class="div-sheet">
      <div class="div-text"><p>${esc(d.text)}</p></div>
      <dl class="div-facts">
        <dt>Sigle</dt><dd class="mono">${esc(v.code)}</dd>
        <dt>Direction</dt><dd>${esc(v.chief || '—')}</dd>
        ${d.points.length ? `<dt>Attributions</dt><dd><ul>${d.points.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></dd>` : ''}
      </dl>
    </div>
    <h2 class="section-title">Dossiers sur la division</h2>
    ${docTable(files, { empty: 'Aucun dossier consultable sur cette division.' })}`;
  bindRows(view);
}

// ---------- Vue : recherche (registre complet) ----------
function renderIndex() {
  setNav('');
  setClassBanners(profile.clearance);
  const cats = [...new Set(state.docs.map((d) => d.category).filter(Boolean))].sort();
  const allTags = [...new Set(state.docs.flatMap((d) => d.tags || []))].sort();
  view.innerHTML = `
    <div class="page-head">
      <div><div class="kicker">ARCHIVUM › Recherche</div><h1>Recherche dans les archives</h1></div>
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
    ${docTable([])}`;
  const drawRows = () => {
    const q = state.q.toLowerCase();
    const list = state.docs.filter((d) =>
      (!q || `${d.code} ${d.title} ${(d.tags || []).join(' ')}`.toLowerCase().includes(q)) &&
      (!state.tag || (d.tags || []).includes(state.tag)) &&
      (!state.cat || d.category === state.cat) &&
      (!state.div || d.division === state.div) &&
      (!state.onlyOpen || canRead(d)));
    view.querySelector('.rows').innerHTML = docRows(list, { empty: 'Aucun enregistrement ne correspond à la recherche.' });
    $('#count').textContent = `${list.length} enregistrement(s) sur ${state.docs.length}`;
  };
  drawRows();
  $('#q').oninput = (e) => { state.q = e.target.value; drawRows(); };
  $('#cat').onchange = (e) => { state.cat = e.target.value; drawRows(); };
  $('#div').onchange = (e) => { state.div = e.target.value; drawRows(); };
  $('#onlyOpen').onchange = (e) => { state.onlyOpen = e.target.checked; drawRows(); };
  $('#tag').onchange = (e) => { state.tag = e.target.value; drawRows(); };
  view.querySelector('.rows').addEventListener('click', (e) => {
    const chip = e.target.closest('.tagchip');
    if (chip) { state.tag = chip.dataset.tag; $('#tag').value = state.tag; drawRows(); }
  });
  bindRows(view.querySelector('.rows'));
}

// ---------- Rattachements affichés sous un dossier ----------
function linksBlock(doc) {
  const parents = state.docs.filter((d) => (doc.related || []).includes(d.id));
  const reports = linkedTo(doc.id);
  if (!parents.length && !reports.length) return null;
  const el = h(`<div class="links-block">
    ${parents.length ? `<div class="panel"><h3>Rattaché à</h3>${docTable(parents, { links: true })}</div>` : ''}
    ${reports.length || isFiche(doc.category) ? `<div class="panel"><h3>Rapports liés</h3>${docTable(reports, { empty: 'Aucun rapport consultable n\'est rattaché à cette fiche.' })}</div>` : ''}
  </div>`);
  bindRows(el);
  return el;
}
function crumb(doc) {
  const sec = sectionOf(doc);
  return `<div class="breadcrumb" style="margin:0">ARCHIVUM › <a href="${sec.href}">${esc(sec.label)}</a> › ${esc(doc.code || '')}</div><a class="btn sm ghost" href="${sec.href}">← Retour</a>`;
}
function navFor(doc) {
  if (ficheKind(doc.category)) return 'aberrations';
  if (isDivisionFile(doc.category)) return 'divisions';
  if (isGroup(doc.category)) return 'groupes';
  return 'divisions';
}

// ---------- Vue : dossier ----------
async function renderDoc(id) {
  setClassBanners(profile.clearance);
  view.innerHTML = '<div class="empty cursor">Récupération du dossier </div>';
  const { data: doc } = await sb.from('documents').select('*').eq('id', id).maybeSingle();
  if (!doc) { view.innerHTML = '<div class="denied-box"><div class="big">Enregistrement introuvable</div><p>Ce dossier n\'existe pas ou a été retiré des archives.</p><a class="btn" href="#/divisions">Retour aux archives</a></div>'; return; }
  markSeen(doc.id);
  setNav(navFor(doc));
  const { data: content } = await sb.from('document_contents').select('*').eq('document_id', id).maybeSingle();

  if (!content && state.recovered?.has(id)) {
    // dossier récupéré par uplink avec perte de données : version corrompue générée par le serveur
    const { data: rec } = await sb.rpc('read_recovered_document', { p_doc: id });
    if (rec) {
      view.innerHTML = '';
      setClassBanners(doc.clearance);
      const wrap = h(`<div class="doc-wrap"><div class="doc-back">${crumb(doc)}</div></div>`);
      wrap.append(buildSheet(doc, { summary: rec.summary, body: rec.body }, { viewer: profile, attachments: [], recovered: rec.integrity }));
      const lb = linksBlock(doc); if (lb) wrap.append(lb);
      view.append(wrap);
      window.scrollTo(0, 0);
      return;
    }
  }

  if (!content) {
    const lv = level(doc.clearance);
    view.innerHTML = `
      <div class="doc-back">${crumb(doc)}</div>
      <div class="denied-box">
        <div class="big">ACCÈS REFUSÉ</div><p class="mono" style="font-size:12px;color:var(--ink3)">ERREUR FRA-403 · ${doc.locked ? 'CODE D\'ACCÈS REQUIS' : 'HABILITATION INSUFFISANTE'}</p>
        <p class="mono">${esc(doc.code || '')} — ${esc(doc.title)}</p>
        <p>${doc.locked
          ? 'Ce dossier est protégé par un code d\'accès dérogatoire.'
          : `Habilitation requise : <b>niveau ${doc.clearance} — ${esc(lv.name)}</b>.<br>Votre habilitation actuelle : niveau ${profile.clearance}.`}</p>
        ${doc.locked ? `<form id="unlockForm"><input class="input mono" name="code" placeholder="CODE D'ACCÈS" autocomplete="off" required><button class="btn primary">Valider</button></form>` : ''}
        <p class="dim mono" style="font-size:11px;margin-top:22px">CETTE TENTATIVE D'ACCÈS A ÉTÉ CONSIGNÉE.</p>
      </div>`;
    { const lb = linksBlock(doc); if (lb) view.append(lb); }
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
  const wrap = h(`<div class="doc-wrap"><div class="doc-back">${crumb(doc)}</div></div>`);
  wrap.append(buildSheet(doc, content, { viewer: profile, attachments: atts || [], derog }));
  const lb = linksBlock(doc); if (lb) wrap.append(lb);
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
/** Fiche personnelle : les lignes au-dessus de l'habilitation arrivent vides du serveur et s'affichent caviardées */
async function loadMyFile() {
  const { data, error } = await sb.rpc('my_dossier');
  const box = $('#myFile');
  if (error || !data || !box) return;
  const line = (v) => v.redacted
    ? `<span class="redact file-redact" title="Habilitation insuffisante">${'█'.repeat(Math.max(6, Math.min(48, v.len || 12)))}</span> <span class="file-lvl">ACCÈS N${v.lvl} REQUIS</span>`
    : esc(v.v).replace(/\n/g, '<br>');
  box.innerHTML = DOSSIER_SECTIONS.map((sec) => {
    const rows = sec.fields.filter(([k]) => data[k]);
    if (!rows.length) return '';
    return `<div class="panel"><h3>${esc(sec.title)}</h3><dl class="kv">${rows.map(([k, label]) => `<dt>${esc(label)}</dt><dd>${line(data[k])}</dd>`).join('')}</dl></div>`;
  }).join('');
}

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
    <div id="myFile"></div>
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
  loadMyFile();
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
  const ab = hash.match(/^#\/aberrations(?:\/(\w+))?/); if (ab) return renderAberrations(ab[1]);
  if (hash.startsWith('#/groupes')) return renderGroups();
  const dv = hash.match(/^#\/division\/(\w+)/); if (dv) return renderDivision(dv[1]);
  if (hash.startsWith('#/divisions')) return renderDivisions();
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
  else if (/^#\/(aberrations|groupes|division)/.test(hash)) route();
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
