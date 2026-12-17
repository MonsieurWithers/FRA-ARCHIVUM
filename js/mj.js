import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { sb, requireProfile, logout, $, $$, h, esc, level, levelBadge, fmtDate, fmtSize, toast, kindFromMime, toEmail, signedUrl, setClassBanners, divisionName, parseTags, tagChips, docDate, DOSSIER_SECTIONS } from './core.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY, LEVELS, CATEGORIES as BASE_CATEGORIES, DIVISIONS, AFFILIATIONS, MAX_AGENTS } from './config.js';
import { EXTRA_CATEGORIES, FICHE_KINDS, GROUP_CATS, DIVISION_CATS, isFiche } from './core.js';
const CATEGORIES = [...new Set([...BASE_CATEGORIES, ...EXTRA_CATEGORIES])];
import { buildSheet, SIG_FONTS, signatureHtml } from './sheet.js';
import { playEvent, HACK_PRESETS } from './events.js';
import { bindAudioButton, sfx } from './sound.js';
import { startShell } from './shell.js';
import { initConsole, joinUplinkTopic } from './console.js';
import { createGlobe, markerCard, STATUS, fmtCoord } from './globe.js';

const profile = await requireProfile({ gm: true });
if (!profile) throw new Error('no profile');

const view = $('#view');
const state = { agents: [], docs: [], online: {}, media: [] };

startShell(profile);
setClassBanners(5);
initConsole(profile);
$('#logout').onclick = logout;
bindAudioButton($('#audioBtn'));

// =====================================================================
//  Utilitaires
// =====================================================================
async function q(promise, okMsg) {
  const { data, error } = await promise;
  if (error) { toast(error.message, 'error', 7000); throw error; }
  if (okMsg) toast(okMsg, 'ok');
  return data;
}
const levelOptions = (sel, short = false) => LEVELS.map((l, i) => `<option value="${i}" ${+sel === i ? 'selected' : ''}>${short ? `N${i} · ${esc(l.short)}` : `N${i} — ${esc(l.name)}`}</option>`).join('');
const divisionOptions = (sel) => `<option value="">— aucune —</option>` + DIVISIONS.map((d) => `<option value="${d.code}" ${d.code === sel ? 'selected' : ''}>${esc(d.name)}</option>`).join('');
const agentName = (id) => { const a = state.agents.find((x) => x.id === id); return a ? a.display_name : '—'; };
const typeLabel = { alert: 'Alerte', transmission: 'Transmission', hack: 'Piratage', coop: 'Piratage coopératif', decrypt: 'Décryptage', notice: 'Notification' };
const setNav = (n) => $$('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === n));

function modal(html) {
  const bg = h(`<div class="modal-bg"><div class="modal">${html}</div></div>`);
  document.body.append(bg);
  bg.addEventListener('click', (e) => { if (e.target === bg) bg.remove(); });
  return bg;
}

async function loadAgents() {
  state.agents = await q(sb.from('profiles').select('*').order('role', { ascending: false }).order('display_name'));
}
async function loadDocs() {
  state.docs = await q(sb.from('documents').select('*').order('sort_order').order('code'));
}
async function loadMedia() {
  state.media = await q(sb.from('attachments').select('*').is('document_id', null).order('created_at', { ascending: false }));
}

// =====================================================================
//  Présence en ligne
// =====================================================================
const presence = sb.channel('fra-presence', { config: { presence: { key: profile.id } } });
presence
  .on('presence', { event: 'sync' }, () => {
    const st = presence.presenceState();
    state.online = Object.fromEntries(Object.entries(st).map(([k, v]) => [k, v[0]]));
    const list = Object.values(state.online).filter((u) => u.role !== 'gm');
    $('#online').innerHTML = list.length
      ? list.map((u) => `<div><span class="status-dot"></span>${esc(u.display_name)}</div>`).join('')
      : '<div class="dim">Aucun agent</div>';
    $$('[data-online-refresh]').forEach((el) => el.dispatchEvent(new Event('refresh')));
  })
  .subscribe(async (s) => {
    if (s === 'SUBSCRIBED') await presence.track({ username: profile.username, display_name: profile.display_name, role: 'gm' });
  });

// =====================================================================
//  TABLEAU DE BORD
// =====================================================================
async function renderDashboard() {
  setNav('tableau');
  const [events, resps] = await Promise.all([
    q(sb.from('events').select('*').eq('active', true).neq('type', 'notice').order('created_at', { ascending: false })),
    q(sb.from('event_responses').select('*, events(type,payload)').order('created_at', { ascending: false }).limit(25)),
  ]);
  const agents = state.agents.filter((a) => a.role !== 'gm');
  view.innerHTML = `
    <div class="page-head"><div><div class="kicker">Direction</div><h1>Tableau de bord</h1></div>
      <div class="actions"><button class="btn danger" id="stopAll">Tout arrêter</button><a class="btn primary" href="#/evenements">Lancer un événement</a></div></div>
    <div class="grid3">
      <div class="panel"><h3>Agents</h3><div style="font-size:34px;font-family:var(--serif)">${agents.length}</div><div class="muted">${Object.values(state.online).filter((u) => u.role !== 'gm').length} en ligne</div></div>
      <div class="panel"><h3>Dossiers</h3><div style="font-size:34px;font-family:var(--serif)">${state.docs.length}</div><div class="muted">${state.docs.filter((d) => d.published).length} publiés</div></div>
      <div class="panel"><h3>Événements actifs</h3><div style="font-size:34px;font-family:var(--serif)">${events.length}</div><div class="muted">alertes et minijeux en cours</div></div>
    </div>
    <div class="grid2" style="margin-top:16px">
      <div class="panel"><h3>Événements en cours</h3>${activeEventsTable(events)}</div>
      <div class="panel"><h3>Dernières réponses</h3><div class="feed" id="feed">${resps.length ? resps.map(feedItem).join('') : '<div class="dim">Rien pour l\'instant.</div>'}</div></div>
    </div>
    <div class="panel"><h3>Habilitations des agents</h3>
      <table class="list"><thead><tr><th>Agent</th><th>Matricule</th><th>Niveau</th><th>Statut</th></tr></thead><tbody>
      ${agents.map((a) => `<tr><td>${state.online[a.id] ? '<span class="status-dot"></span>' : '<span class="status-dot off"></span>'}${esc(a.display_name)}</td><td class="mono">${esc(a.username)}</td><td>${levelBadge(a.clearance)}</td><td>${a.active ? '<span class="tag green">Actif</span>' : '<span class="tag red">Révoqué</span>'}</td></tr>`).join('') || '<tr><td colspan="4" class="dim">Aucun agent. Créez-en dans l\'onglet Agents.</td></tr>'}
      </tbody></table></div>`;
  bindStopButtons();
  $('#stopAll').onclick = stopAll;
}

function activeEventsTable(events) {
  if (!events.length) return '<div class="dim">Aucun événement actif.</div>';
  return `<table class="list"><tbody>${events.map((e) => `
    <tr><td><span class="tag">${typeLabel[e.type] || e.type}</span></td>
    <td>${esc(e.payload?.title || e.payload?.subject || '')}</td>
    <td class="muted">${e.target ? esc(agentName(e.target)) : 'Tous'}</td>
    <td class="muted mono" style="font-size:12px">${fmtDate(e.created_at, true)}</td>
    <td class="actions"><button class="btn sm danger" data-stop="${e.id}">Arrêter</button></td></tr>`).join('')}</tbody></table>`;
}

function feedItem(r) {
  const ev = r.events || {};
  const p = ev.payload || {};
  let txt;
  if (ev.type === 'hack') txt = `Piratage « ${esc(p.title || p.target_name || '')} » : <b style="color:${r.success ? 'var(--green)' : 'var(--red2)'}">${r.success ? 'RÉUSSI' : 'ÉCHEC'}</b> <span class="dim">(${r.data?.attempts_used ?? '?'} erreur(s), ${r.data?.seconds ?? '?'} s)</span>`;
  else if (ev.type === 'coop') txt = `Piratage coopératif « ${esc(p.title || p.target_name || '')} » (${r.data?.role === 'operator' ? 'opérateur' : 'analyste'}) : <b style="color:${r.success ? 'var(--green)' : 'var(--red2)'}">${r.success ? 'RÉUSSI' : 'ÉCHEC'}</b> <span class="dim">(${r.data?.layers ?? '?'} couche(s), ${r.data?.errors ?? '?'} erreur(s), ${r.data?.seconds ?? '?'} s)</span>`;
  else if (ev.type === 'decrypt') txt = `Décryptage « ${esc(p.title || '')} » : <b style="color:${r.success ? 'var(--green)' : 'var(--red2)'}">${r.success ? 'RÉUSSI' : 'ÉCHEC'}</b>`;
  else if (ev.type === 'transmission') txt = `a accusé réception de « ${esc(p.subject || 'transmission')} »`;
  else txt = `a répondu (${esc(ev.type || '?')})`;
  return `<div class="item"><div class="t">${fmtDate(r.created_at, true)}</div><b>${esc(agentName(r.user_id))}</b> — ${txt}</div>`;
}

function bindStopButtons() {
  $$('[data-stop]').forEach((b) => b.onclick = async () => {
    await q(sb.from('events').update({ active: false }).eq('id', b.dataset.stop), 'Événement arrêté.');
    route();
  });
}
async function stopAll() {
  await q(sb.from('events').update({ active: false }).eq('active', true), 'Tous les événements sont arrêtés.');
  route();
}

// =====================================================================
//  DOSSIERS — liste
// =====================================================================
async function renderDocs() {
  setNav('dossiers');
  await loadDocs();
  view.innerHTML = `
    <div class="page-head"><div><div class="kicker">Archives</div><h1>Dossiers</h1></div>
      <div class="actions"><button class="btn primary" id="newDoc">+ Nouveau dossier</button></div></div>
    <div class="panel" style="padding:0">
      <table class="list"><thead><tr><th>Réf.</th><th>Intitulé</th><th>Catégorie</th><th>Niveau</th><th>Accès</th><th>État</th><th></th></tr></thead><tbody>
      ${state.docs.map((d) => `<tr class="click" data-id="${d.id}">
        <td class="mono" style="color:var(--gold2)">${esc(d.code || '—')}</td>
        <td>${esc(d.title)}</td>
        <td class="muted">${esc(d.category)}${d.division ? `<br><span class="dim" style="font-size:12px">${esc(divisionName(d.division))}</span>` : ''}</td>
        <td>${levelBadge(d.clearance)}</td>
        <td>${d.locked ? '<span class="tag red">Code</span> ' : ''}${d.listed ? '' : '<span class="tag">Masqué</span>'}</td>
        <td>${d.published ? '<span class="tag green">Publié</span>' : '<span class="tag">Brouillon</span>'}</td>
        <td class="actions"><button class="btn sm" data-pub="${d.id}">${d.published ? 'Retirer' : 'Publier'}</button></td></tr>`).join('') || '<tr><td colspan="7" class="empty">Aucun dossier. Créez le premier.</td></tr>'}
      </tbody></table></div>`;
  $('#newDoc').onclick = createDoc;
  view.querySelector('tbody').onclick = async (e) => {
    const pub = e.target.closest('[data-pub]');
    if (pub) {
      e.stopPropagation();
      const d = state.docs.find((x) => x.id === pub.dataset.pub);
      await setPublished(d, !d.published);
      return renderDocs();
    }
    const tr = e.target.closest('tr[data-id]');
    if (tr) location.hash = `#/dossier/${tr.dataset.id}`;
  };
}

async function createDoc() {
  const n = state.docs.length + 1;
  const doc = await q(sb.from('documents').insert({ code: `FRA-${String(n).padStart(4, '0')}`, title: 'Nouveau dossier', category: CATEGORIES[0], sort_order: n }).select().single());
  await q(sb.from('document_contents').insert({ document_id: doc.id, summary: '', body: '' }));
  location.hash = `#/dossier/${doc.id}`;
}

async function setPublished(d, published, notify = true) {
  await q(sb.from('documents').update({ published }).eq('id', d.id), published ? 'Dossier publié.' : 'Dossier retiré.');
  if (published && notify) {
    await q(sb.from('events').insert({ type: 'notice', payload: { message: `Nouveau dossier versé aux archives : ${d.code || d.title}` } }));
  }
}

// =====================================================================
//  DOSSIERS — éditeur
// =====================================================================
async function renderEditor(id) {
  setNav('dossiers');
  const [doc, content, secret, atts, unlocks] = await Promise.all([
    q(sb.from('documents').select('*').eq('id', id).maybeSingle()),
    q(sb.from('document_contents').select('*').eq('document_id', id).maybeSingle()),
    q(sb.from('document_secrets').select('*').eq('document_id', id).maybeSingle()),
    q(sb.from('attachments').select('*').eq('document_id', id).order('sort_order').order('created_at')),
    q(sb.from('document_unlocks').select('*').eq('document_id', id)),
  ]);
  if (!doc) { view.innerHTML = '<div class="empty">Dossier introuvable.</div>'; return; }
  const c = content || { summary: '', body: '' };

  view.innerHTML = `
    <div class="page-head"><div><div class="kicker"><a href="#/dossiers" style="color:inherit">Dossiers</a> / édition</div><h1>${esc(doc.code)} — ${esc(doc.title)}</h1></div>
      <div class="actions">
        <button class="btn danger" id="delDoc">Supprimer</button>
        <button class="btn" id="togglePub">${doc.published ? 'Retirer des archives' : 'Publier + notifier'}</button>
        <button class="btn primary" id="save">Enregistrer</button>
      </div></div>
    <div class="editor-grid">
      <div>
        <div class="panel">
          <h3>Identification</h3>
          <div class="row">
            <label class="field"><span>Référence</span><input class="input mono" id="f_code" value="${esc(doc.code)}"></label>
            <label class="field"><span>Catégorie</span><input class="input" id="f_category" list="cats" value="${esc(doc.category)}">
              <datalist id="cats">${CATEGORIES.map((x) => `<option>${esc(x)}</option>`).join('')}</datalist></label>
          </div>
          <label class="field"><span>Intitulé</span><input class="input" id="f_title" value="${esc(doc.title)}"></label>
          <label class="field"><span>Division émettrice (signataire du mémo)</span><select class="input" id="f_division">${divisionOptions(doc.division)}</select></label>
          <div class="row">
            <label class="field"><span>Habilitation requise</span><select class="input" id="f_clearance">${levelOptions(doc.clearance)}</select></label>
            <label class="field"><span>Ordre d'affichage</span><input class="input" type="number" id="f_sort" value="${doc.sort_order}"></label>
          </div>
          <div class="row">
            <label class="field"><span>Date du dossier</span><input class="input" type="date" id="f_date" value="${esc(doc.doc_date || '')}"></label>
            <label class="field"><span>Photo principale (agrafée au mémo)</span><select class="input" id="f_cover"></select></label>
          </div>
          <h3 style="margin-top:14px">Signature</h3>
          <div class="row">
            <label class="field"><span>Signataire (nom complet)</span><input class="input" id="f_sign_name" list="signerList" value="${esc(doc.sign_name || '')}" placeholder="ex. : Helmann Solomon"></label>
            <label class="field"><span>Fonction</span><input class="input" id="f_sign_title" value="${esc(doc.sign_title || '')}" placeholder="ex. : Directeur"></label>
          </div>
          <datalist id="signerList">${[...new Set(state.docs.map((x) => x.sign_name).filter(Boolean))].map((n) => `<option>${esc(n)}</option>`).join('')}</datalist>
          <div class="row">
            <label class="field"><span>Écriture</span><select class="input" id="f_sign_style">
              <option value="">Automatique (propre au signataire)</option>
              ${SIG_FONTS.map((x) => `<option value="${x.key}" ${doc.sign_style === x.key ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}
            </select></label>
            <label class="field"><span>Ou image de signature (scan)</span><select class="input" id="f_sign_image"></select></label>
          </div>
          <div class="sig-preview" id="sigPrev"></div>
          <p class="help" style="margin-top:-6px">Un même signataire garde la même signature dans tous les dossiers. Pour un vrai scan, joins une image PNG (fond transparent ou blanc) dans « Pièces jointes » puis choisis-la ici. Signataire vide = paraphe générique de la division.</p>
          <label class="field"><span>Mots-clés (séparés par des virgules)</span><input class="input mono" id="f_tags" list="tagList" value="${esc((doc.tags || []).join(', '))}" placeholder="ex. : ENTITÉ, CLASSE-K, CRYPTIDE, ARTEFACT"></label>
          <datalist id="tagList">${[...new Set(state.docs.flatMap((x) => x.tags || []))].map((t) => `<option>${esc(t)}</option>`).join('')}</datalist>
          <p class="help" style="margin-top:-6px">Date vide = date de dernière modification. La photo principale se choisit parmi les images jointes au dossier (voir « Pièces jointes » plus bas).</p>
          <label class="field"><span>Code d'accès dérogatoire (optionnel)</span><input class="input mono" id="f_password" value="${esc(secret?.password || '')}" placeholder="Laisser vide = pas de code" autocomplete="off"></label>
          <p class="help">Un code donne accès au dossier <b>quel que soit le niveau</b> de l'agent. Un dossier avec code est verrouillé pour tous tant que le code n'est pas saisi (ou qu'un accès n'est pas accordé ci-dessous).</p>
          <label class="check"><input type="checkbox" id="f_listed" ${doc.listed ? 'checked' : ''}> Visible dans l'index même sans accès (titre affiché, contenu refusé)</label>
        </div>
        <div class="panel">
          <h3>Rattachement</h3>
          <div id="relBox"></div>
        </div>
        <div class="panel">
          <h3>Contenu</h3>
          <label class="field"><span>Résumé</span><textarea class="input" id="f_summary" style="min-height:70px">${esc(c.summary)}</textarea></label>
          <label class="field"><span>Corps du dossier</span><textarea class="input" id="f_body" style="min-height:380px">${esc(c.body)}</textarea></label>
          <p class="help">Mise en forme : <code># Titre</code> <code>## Section</code> <code>**gras**</code> <code>*italique*</code> <code>- liste</code> <code>&gt; citation</code> <code>---</code> ligne<br>
          <code>[[texte]]</code> = passage caviardé (barre noire) · <code>{{texte}}</code> = annotation manuscrite · <b>Ctrl+S</b> pour enregistrer.</p>
        </div>
        <div class="panel">
          <h3>Pièces jointes (PDF, images, vidéos, sons)</h3>
          <div class="drop" id="drop">Glisser des fichiers ici ou cliquer pour choisir<br><span class="dim">50 Mo max. par fichier (offre gratuite Supabase)</span><input type="file" id="fileInput" multiple hidden></div>
          <div class="progress hidden" id="prog"><div></div></div>
          <table class="list" style="margin-top:10px"><tbody id="attList"></tbody></table>
        </div>
        <div class="panel">
          <h3>Accès dérogatoires</h3>
          <div id="unlockList"></div>
          <div class="row" style="margin-top:10px;align-items:flex-end">
            <label class="field" style="margin:0"><span>Accorder l'accès à</span><select class="input" id="grantSel">${state.agents.filter((a) => a.role !== 'gm').map((a) => `<option value="${a.id}">${esc(a.display_name)} (${esc(a.username)})</option>`).join('')}</select></label>
            <button class="btn" id="grantBtn" style="flex:0 0 auto">Accorder</button>
          </div>
        </div>
      </div>
      <div class="panel preview-sheet" style="position:sticky;top:76px">
        <h3>Aperçu joueur</h3>
        <div id="preview"></div>
      </div>
    </div>`;

  // ---- rattachement aux fiches (aberrations, groupes d'intérêt)
  const hasRel = 'related' in doc;
  const relSel = new Set(doc.related || []);
  const drawRel = () => {
    if (!hasRel) {
      $('#relBox').innerHTML = '<p class="help">Pour rattacher ce dossier à une aberration ou à un groupe d\'intérêt, exécutez d\'abord une fois le script <code>supabase/liens_install.sql</code> dans Supabase (SQL Editor), puis rechargez la page.</p>';
      return;
    }
    const groups = [...FICHE_KINDS.map((k) => ({ label: k.label, cats: k.cats })), { label: "Groupes d'intérêt", cats: GROUP_CATS }, { label: 'Divisions', cats: DIVISION_CATS }];
    const fiches = (cats) => state.docs.filter((x) => x.id !== id && cats.includes(x.category));
    const any = groups.some((g) => fiches(g.cats).length);
    $('#relBox').innerHTML = (any ? groups.map((g) => {
      const l = fiches(g.cats); if (!l.length) return '';
      return `<div class="rel-group"><div class="label">${esc(g.label)}</div>${l.map((x) => `<label class="check"><input type="checkbox" data-rel="${x.id}" ${relSel.has(x.id) ? 'checked' : ''}> <span class="mono">${esc(x.code)}</span> — ${esc(x.title)}</label>`).join('')}</div>`;
    }).join('') : '<p class="dim">Aucune fiche pour l\'instant. Créez un dossier de catégorie « Événement », « Entité », « Objet », « Groupe d\'intérêt » ou « Division » pour qu\'il apparaisse ici.</p>')
      + `<p class="help">Cochez les fiches auxquelles ce dossier se rapporte : il apparaîtra dans leurs « Rapports liés ». ${isFiche($('#f_category')?.value || doc.category) ? 'Ce dossier est lui-même une fiche : les rapports qui lui sont rattachés s\'affichent sous elle.' : ''}</p>`;
    $$('#relBox [data-rel]').forEach((cb) => cb.onchange = () => { cb.checked ? relSel.add(cb.dataset.rel) : relSel.delete(cb.dataset.rel); });
  };
  drawRel();
  $('#f_category').addEventListener('change', drawRel);

  const get = () => ({
    code: $('#f_code').value.trim(),
    title: $('#f_title').value.trim() || 'Sans titre',
    category: $('#f_category').value.trim(),
    division: $('#f_division').value,
    clearance: +$('#f_clearance').value,
    sort_order: +$('#f_sort').value || 0,
    doc_date: $('#f_date').value || null,
    tags: parseTags($('#f_tags').value),
    cover_attachment: $('#f_cover').value || null,
    sign_name: $('#f_sign_name').value.trim(),
    sign_title: $('#f_sign_title').value.trim(),
    sign_style: $('#f_sign_style').value,
    sign_image: $('#f_sign_image').value || null,
    listed: $('#f_listed').checked,
    ...(hasRel ? { related: [...relSel] } : {}),
  });
  const drawSig = () => {
    const n = $('#f_sign_name').value.trim();
    $('#sigPrev').innerHTML = n && !$('#f_sign_image').value ? signatureHtml(n, $('#f_sign_style').value) : '';
  };
  // signataire déjà utilisé : reprend sa fonction et son écriture
  $('#f_sign_name').addEventListener('change', () => {
    const prev = state.docs.find((x) => x.sign_name && x.sign_name === $('#f_sign_name').value.trim() && x.id !== id);
    if (prev) {
      if (!$('#f_sign_title').value) $('#f_sign_title').value = prev.sign_title || '';
      $('#f_sign_style').value = prev.sign_style || '';
    }
    drawSig(); drawPreview();
  });
  ['#f_sign_name', '#f_sign_style', '#f_sign_image'].forEach((k) => $(k).addEventListener('input', drawSig));
  const drawPreview = () => {
    const d = { ...doc, ...get() };
    const p = $('#preview'); p.innerHTML = '';
    p.append(buildSheet(d, { summary: $('#f_summary').value, body: $('#f_body').value }, { watermark: false, attachments: atts, noAnnexes: true }));
  };
  let t; const debounced = () => { clearTimeout(t); t = setTimeout(drawPreview, 250); };
  $$('#view input, #view textarea, #view select').forEach((el) => el.addEventListener('input', debounced));
  drawPreview(); drawSig();

  let dirty = false;
  $$('#view input, #view textarea, #view select').forEach((el) => el.addEventListener('input', () => { dirty = true; }));

  const save = async () => {
    const fields = get();
    await q(sb.from('documents').update(fields).eq('id', id));
    await q(sb.from('document_contents').upsert({ document_id: id, summary: $('#f_summary').value, body: $('#f_body').value }));
    const pw = $('#f_password').value.trim();
    if (pw) await q(sb.from('document_secrets').upsert({ document_id: id, password: pw }));
    else await q(sb.from('document_secrets').delete().eq('document_id', id));
    dirty = false;
    Object.assign(doc, fields);
    toast('Dossier enregistré.', 'ok');
  };
  $('#save').onclick = save;
  const onKey = (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); save(); } };
  window.addEventListener('keydown', onKey);
  window.addEventListener('hashchange', () => window.removeEventListener('keydown', onKey), { once: true });

  $('#togglePub').onclick = async () => {
    await save();
    await setPublished(doc, !doc.published);
    renderEditor(id);
  };
  $('#delDoc').onclick = async () => {
    if (!confirm(`Supprimer définitivement « ${doc.title} » et ses pièces jointes ?`)) return;
    if (atts.length) await sb.storage.from('fra').remove(atts.map((a) => a.storage_path));
    await q(sb.from('documents').delete().eq('id', id), 'Dossier supprimé.');
    location.hash = '#/dossiers';
  };

  // --- pièces jointes ---
  const drawCover = () => {
    const sel = $('#f_cover'); const cur = sel.value || doc.cover_attachment || '';
    sel.innerHTML = '<option value="">— aucune —</option>' + atts.filter((a) => a.kind === 'image')
      .map((a) => `<option value="${a.id}" ${a.id === cur ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
    const ss = $('#f_sign_image'); const sc = ss.value || doc.sign_image || '';
    ss.innerHTML = '<option value="">— aucune —</option>' + atts.filter((a) => a.kind === 'image')
      .map((a) => `<option value="${a.id}" ${a.id === sc ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
  };
  const drawAtts = (list) => {
    drawCover();
    $('#attList').innerHTML = list.map((a) => `<tr>
      <td><span class="tag">${a.kind}</span></td><td>${esc(a.name)}</td><td class="muted">${fmtSize(a.size)}</td>
      <td class="actions"><button class="btn sm" data-open="${a.id}">Voir</button><button class="btn sm danger" data-del="${a.id}">✕</button></td></tr>`).join('')
      || '<tr><td class="dim">Aucune pièce jointe.</td></tr>';
  };
  drawAtts(atts);
  drawPreview(); drawSig();
  $('#attList').onclick = async (e) => {
    const o = e.target.closest('[data-open]'); const d = e.target.closest('[data-del]');
    if (o) { const a = atts.find((x) => x.id === o.dataset.open); window.open(await signedUrl(a.storage_path), '_blank'); }
    if (d) {
      const a = atts.find((x) => x.id === d.dataset.del);
      if (!confirm(`Supprimer ${a.name} ?`)) return;
      await sb.storage.from('fra').remove([a.storage_path]);
      await q(sb.from('attachments').delete().eq('id', a.id), 'Pièce jointe supprimée.');
      atts.splice(atts.indexOf(a), 1); drawAtts(atts);
    }
  };
  bindDrop($('#drop'), $('#fileInput'), async (files) => {
    const added = await uploadFiles(files, `docs/${id}`, id, $('#prog'));
    atts.push(...added); drawAtts(atts);
  });

  // --- dérogations ---
  const drawUnlocks = () => {
    $('#unlockList').innerHTML = unlocks.length ? `<table class="list"><tbody>${unlocks.map((u) => `<tr>
      <td>${esc(agentName(u.user_id))}</td><td class="muted">${esc({ code: 'code saisi', hack: 'piratage', decrypt: 'décryptage', gm: 'accordé par le MJ' }[u.source] || u.source)}</td>
      <td class="muted mono" style="font-size:12px">${fmtDate(u.created_at, true)}</td>
      <td class="actions"><button class="btn sm danger" data-revoke="${u.user_id}">Révoquer</button></td></tr>`).join('')}</tbody></table>`
      : '<div class="dim">Aucun accès dérogatoire.</div>';
  };
  drawUnlocks();
  $('#unlockList').onclick = async (e) => {
    const b = e.target.closest('[data-revoke]'); if (!b) return;
    await q(sb.from('document_unlocks').delete().eq('document_id', id).eq('user_id', b.dataset.revoke), 'Accès révoqué.');
    unlocks.splice(unlocks.findIndex((u) => u.user_id === b.dataset.revoke), 1); drawUnlocks();
  };
  $('#grantBtn').onclick = async () => {
    const uid = $('#grantSel').value; if (!uid) return;
    const row = await q(sb.from('document_unlocks').upsert({ document_id: id, user_id: uid, source: 'gm' }).select().single(), 'Accès accordé.');
    if (!unlocks.find((u) => u.user_id === uid)) unlocks.push(row);
    drawUnlocks();
  };

  window.onbeforeunload = () => (dirty ? 'Modifications non enregistrées' : undefined);
}

// ---------- Envoi de fichiers ----------
function bindDrop(zone, input, onFiles) {
  zone.onclick = () => input.click();
  input.onchange = () => { if (input.files.length) onFiles([...input.files]); input.value = ''; };
  zone.ondragover = (e) => { e.preventDefault(); zone.classList.add('over'); };
  zone.ondragleave = () => zone.classList.remove('over');
  zone.ondrop = (e) => { e.preventDefault(); zone.classList.remove('over'); if (e.dataTransfer.files.length) onFiles([...e.dataTransfer.files]); };
}

async function uploadFiles(files, prefix, documentId, progEl) {
  const added = [];
  progEl?.classList.remove('hidden');
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if (progEl) progEl.firstElementChild.style.width = `${(i / files.length) * 100 + 5}%`;
    if (f.size > 50 * 1024 * 1024) { toast(`${f.name} dépasse 50 Mo.`, 'error'); continue; }
    const safe = f.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '_');
    const path = `${prefix}/${Date.now()}-${safe}`;
    const { error } = await sb.storage.from('fra').upload(path, f, { contentType: f.type || undefined, upsert: false });
    if (error) { toast(`${f.name} : ${error.message}`, 'error', 8000); continue; }
    const row = await q(sb.from('attachments').insert({
      document_id: documentId, name: f.name, kind: kindFromMime(f.type, f.name), mime: f.type, storage_path: path, size: f.size,
    }).select().single());
    added.push(row);
  }
  if (progEl) { progEl.firstElementChild.style.width = '100%'; setTimeout(() => progEl.classList.add('hidden'), 600); }
  if (added.length) toast(`${added.length} fichier(s) envoyé(s).`, 'ok');
  return added;
}

// =====================================================================
//  ÉVÉNEMENTS LIVE
// =====================================================================
const ALERT_PRESETS = {
  breche:   { title: 'BRÈCHE DE CONFINEMENT', message: 'Une entité a franchi le périmètre de confinement. Tout le personnel doit rejoindre les zones sécurisées.', color: 'red', sound: 'siren' },
  confin:   { title: 'CONFINEMENT DU SITE', message: 'Le site est placé en confinement. Les accès sont verrouillés jusqu\'à nouvel ordre.', color: 'amber', sound: 'klaxon' },
  evac:     { title: 'ÉVACUATION IMMÉDIATE', message: 'Évacuez immédiatement par les issues les plus proches. Ceci n\'est pas un exercice.', color: 'red', sound: 'klaxon' },
  bio:      { title: 'ALERTE BIOLOGIQUE', message: 'Contamination suspectée. Équipement de protection obligatoire.', color: 'amber', sound: 'pulse' },
  intrusion:{ title: 'INTRUSION DÉTECTÉE', message: 'Accès non autorisé au réseau ARCHIVUM. Contre-mesures en cours.', color: 'blue', sound: 'pulse' },
  realite:  { title: 'ANOMALIE DE RÉALITÉ', message: 'Fluctuation du niveau de réalité locale. Ne vous fiez pas à vos perceptions.', color: 'blue', sound: 'siren' },
};

async function renderEvents() {
  setNav('evenements');
  await Promise.all([loadDocs(), loadMedia()]);
  const docOpts = `<option value="">— aucune —</option>` + state.docs.map((d) => `<option value="${d.id}">${esc(d.code)} — ${esc(d.title)}</option>`).join('');
  const mediaOpts = `<option value="">— aucun —</option>` + state.media.map((m) => `<option value="${m.id}">[${m.kind}] ${esc(m.name)}</option>`).join('');
  const active = await q(sb.from('events').select('*').eq('active', true).neq('type', 'notice').order('created_at', { ascending: false }));

  view.innerHTML = `
    <div class="page-head"><div><div class="kicker">Temps réel</div><h1>Événements live</h1></div>
      <div class="actions">
        <label class="field" style="margin:0;min-width:260px"><span>Destinataire</span><select class="input" id="target" data-online-refresh></select></label>
      </div></div>
    <div class="panel"><h3>En cours</h3><div id="activeBox">${activeEventsTable(active)}</div>
      ${active.length ? '<div class="actions" style="margin-top:10px"><button class="btn danger sm" id="stopAll">Tout arrêter</button></div>' : ''}</div>

    <div class="grid2" style="margin-top:16px">
      <form class="ev-card" id="evAlert">
        <h3>⚠ Alerte plein écran</h3>
        <label class="field"><span>Modèle</span><select class="input" name="preset">
          ${Object.entries(ALERT_PRESETS).map(([k, v]) => `<option value="${k}">${esc(v.title)}</option>`).join('')}<option value="custom">Personnalisée…</option></select></label>
        <label class="field"><span>Titre</span><input class="input" name="title"></label>
        <label class="field"><span>Message</span><textarea class="input" name="message" style="min-height:70px;font-family:var(--sans)"></textarea></label>
        <div class="row">
          <label class="field"><span>Couleur</span><select class="input" name="color"><option value="red">Rouge</option><option value="amber">Ambre</option><option value="blue">Bleu</option></select></label>
          <label class="field"><span>Son</span><select class="input" name="sound"><option value="siren">Sirène</option><option value="klaxon">Klaxon</option><option value="pulse">Bips</option><option value="none">Aucun</option></select></label>
          <label class="field"><span>Durée (s, 0 = jusqu'à arrêt)</span><input class="input" type="number" name="duration" value="0" min="0"></label>
        </div>
        <label class="check"><input type="checkbox" name="dismissible"> Les joueurs peuvent fermer l'alerte</label>
        <div class="actions"><button type="button" class="btn" data-preview>Aperçu</button><button class="btn primary">Déclencher</button></div>
      </form>

      <form class="ev-card" id="evTx">
        <h3>◉ Transmission entrante</h3>
        <div class="row">
          <label class="field"><span>Expéditeur</span><input class="input" name="from" value="DIRECTION — SITE 04"></label>
          <label class="field"><span>Priorité</span><input class="input" name="priority" value="URGENT"></label>
        </div>
        <label class="field"><span>Objet</span><input class="input" name="subject" required></label>
        <label class="field"><span>Message</span><textarea class="input" name="message" style="min-height:110px"></textarea></label>
        <label class="field"><span>Média de la médiathèque</span><select class="input" name="media">${mediaOpts}</select></label>
        <div class="actions"><button type="button" class="btn" data-preview>Aperçu</button><button class="btn primary">Transmettre</button></div>
      </form>

      <form class="ev-card" id="evHack">
        <h3>▣ Minijeu de piratage</h3>
        <div class="row">
          <label class="field"><span>Titre</span><input class="input" name="title" value="Intrusion système"></label>
          <label class="field"><span>Système ciblé</span><input class="input" name="target_name" value="SERVEUR CENTRAL — SITE 19"></label>
        </div>
        <div class="row">
          <label class="field"><span>Difficulté</span><select class="input" name="difficulty">
            ${Object.entries(HACK_PRESETS).map(([k, v]) => `<option value="${k}" ${k === 'normal' ? 'selected' : ''}>${k} (${v.length} lettres, ${v.attempts} essais)</option>`).join('')}</select></label>
          <label class="field"><span>Temps limite (s, 0 = aucun)</span><input class="input" type="number" name="time_limit" value="0" min="0"></label>
        </div>
        <label class="field"><span>Message en cas de réussite</span><input class="input" name="success_message" value="Accès administrateur obtenu."></label>
        <label class="field"><span>Message en cas d'échec</span><input class="input" name="fail_message" value="Intrusion détectée. Le terminal est verrouillé."></label>
        <label class="field"><span>Récompense : débloquer le dossier</span><select class="input" name="reward_document">${docOpts}</select></label>
        <div class="actions"><button type="button" class="btn" data-preview>Tester</button><button class="btn primary">Lancer</button></div>
      </form>

      <form class="ev-card" id="evCoop">
        <h3>⧉ Piratage coopératif</h3>
        <p class="help" style="margin-top:0">L'<b>opérateur</b> voit les symboles et tape le code ; les <b>analystes</b> détiennent les tables de chiffrement. Ils doivent se parler pour réussir. Le champ « Destinataire » en haut est ignoré : choisis les participants ici.</p>
        <div class="field"><span>Participants</span><div id="coopParts" class="row" style="gap:4px 16px"></div></div>
        <div class="row">
          <label class="field"><span>Opérateur</span><select class="input" name="operator" id="coopOp"></select></label>
          <label class="field"><span>Titre</span><input class="input" name="title" value="Intrusion coordonnée"></label>
        </div>
        <label class="field"><span>Système ciblé</span><input class="input" name="target_name" value="PARE-FEU DU SERVEUR CENTRAL"></label>
        <div class="row">
          <label class="field"><span>Couches de sécurité</span><select class="input" name="layers">${[1, 2, 3, 4, 5].map((n) => `<option ${n === 3 ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
          <label class="field"><span>Symboles par couche</span><select class="input" name="symbols">${[3, 4, 5, 6].map((n) => `<option ${n === 4 ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        </div>
        <div class="row">
          <label class="field"><span>Temps total (s)</span><input class="input" type="number" name="time_limit" value="240" min="30"></label>
          <label class="field"><span>Pénalité par erreur (s)</span><input class="input" type="number" name="penalty" value="20" min="0"></label>
        </div>
        <label class="field"><span>Message en cas de réussite</span><input class="input" name="success_message" value="Pare-feu neutralisé. Accès complet au serveur."></label>
        <label class="field"><span>Message en cas d'échec</span><input class="input" name="fail_message" value="Intrusion détectée. La liaison a été coupée."></label>
        <label class="field"><span>Récompense : débloquer le dossier (pour tous les participants)</span><select class="input" name="reward_document">${docOpts}</select></label>
        <div class="actions">
          <button type="button" class="btn" data-preview-role="operator">Aperçu opérateur</button>
          <button type="button" class="btn" data-preview-role="analyst">Aperçu analyste</button>
          <button class="btn primary">Lancer</button>
        </div>
      </form>

      <form class="ev-card" id="evNotice">
        <h3>✉ Notification discrète</h3>
        <label class="field"><span>Message</span><input class="input" name="message" required placeholder="ex. : Réunion de débriefing en salle B."></label>
        <div class="actions"><button class="btn primary">Envoyer</button></div>
      </form>
    </div>`;

  // Destinataires (mis à jour quand la présence change)
  const tSel = $('#target');
  const drawTargets = () => {
    const cur = tSel.value;
    tSel.innerHTML = `<option value="">Tous les agents</option>` + state.agents.filter((a) => a.role !== 'gm' && a.active)
      .map((a) => `<option value="${a.id}">${state.online[a.id] ? '● ' : '○ '}${esc(a.display_name)}</option>`).join('');
    tSel.value = cur;
  };
  drawTargets();
  tSel.addEventListener('refresh', drawTargets);

  // Piratage coopératif : liste des participants
  const coopParts = $('#coopParts');
  const drawCoopParts = () => {
    const checked = new Set($$('#coopParts input:checked').map((i) => i.value));
    const first = !coopParts.children.length;
    coopParts.innerHTML = state.agents.filter((a) => a.role !== 'gm' && a.active).map((a) => `
      <label class="check" style="flex:0 0 auto;margin:0"><input type="checkbox" name="participants" value="${a.id}" ${(first ? state.online[a.id] : checked.has(a.id)) ? 'checked' : ''}>
        ${state.online[a.id] ? '● ' : '○ '}${esc(a.display_name)}</label>`).join('') || '<span class="dim">Aucun agent.</span>';
    drawCoopOp();
  };
  const drawCoopOp = () => {
    const sel = $('#coopOp'); const cur = sel.value;
    const ids = $$('#coopParts input:checked').map((i) => i.value);
    sel.innerHTML = ids.map((id) => `<option value="${id}" ${id === cur ? 'selected' : ''}>${esc(agentName(id))}</option>`).join('') || '<option value="">— cocher des participants —</option>';
  };
  drawCoopParts();
  coopParts.addEventListener('change', drawCoopOp);
  tSel.addEventListener('refresh', drawCoopParts);

  bindStopButtons();
  $('#stopAll')?.addEventListener('click', stopAll);

  // Alerte : modèles
  const fa = $('#evAlert');
  const applyPreset = () => {
    const p = ALERT_PRESETS[fa.preset.value]; if (!p) return;
    fa.title.value = p.title; fa.message.value = p.message; fa.color.value = p.color; fa.sound.value = p.sound;
  };
  fa.preset.onchange = applyPreset; applyPreset();

  const formData = (f) => Object.fromEntries(new FormData(f).entries());
  const builders = {
    evAlert: (f) => {
      const d = formData(f);
      return { type: 'alert', payload: { title: d.title, message: d.message, color: d.color, sound: d.sound, duration: +d.duration || 0, dismissible: !!d.dismissible } };
    },
    evTx: async (f) => {
      const d = formData(f);
      const payload = { from: d.from, priority: d.priority, subject: d.subject, message: d.message };
      if (d.media) {
        const m = state.media.find((x) => x.id === d.media);
        payload.media_url = await signedUrl(m.storage_path, 60 * 60 * 24);
        payload.media_kind = m.kind;
      }
      return { type: 'transmission', payload };
    },
    evHack: (f) => {
      const d = formData(f);
      return { type: 'hack', payload: { ...d, time_limit: +d.time_limit || 0, reward_document: d.reward_document || null } };
    },
    evCoop: (f, forPreview = false) => {
      const d = formData(f);
      const parts = $$('#coopParts input:checked').map((i) => i.value);
      if (!parts.length && !forPreview) { toast('Coche au moins un participant.', 'error'); return null; }
      const operator = parts.includes(d.operator) ? d.operator : parts[0];
      return { type: 'coop', payload: {
        title: d.title, target_name: d.target_name, participants: parts, operator,
        names: Object.fromEntries(parts.map((id) => [id, agentName(id)])),
        layers: +d.layers || 3, symbols: +d.symbols || 4, time_limit: +d.time_limit || 240, penalty: +d.penalty || 0,
        seed: Math.floor(Math.random() * 2 ** 31), success_message: d.success_message, fail_message: d.fail_message,
        reward_document: d.reward_document || null,
      } };
    },
    evNotice: (f) => ({ type: 'notice', payload: { message: formData(f).message } }),
  };

  Object.entries(builders).forEach(([formId, build]) => {
    const f = $('#' + formId);
    f.querySelector('[data-preview]')?.addEventListener('click', async () => {
      if (!f.reportValidity()) return;
      const ev = await build(f);
      playEvent({ id: 'preview-' + Date.now(), created_at: new Date().toISOString(), ...ev }, { preview: true });
    });
    f.querySelectorAll('[data-preview-role]').forEach((b) => b.addEventListener('click', async () => {
      const ev = await build(f, true);
      playEvent({ id: 'preview-' + Date.now(), created_at: new Date().toISOString(), ...ev }, { preview: true, role: b.dataset.previewRole });
    }));
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const ev = await build(f);
      if (!ev) return;
      const target = ev.type === 'coop' ? null : (tSel.value || null);
      if (ev.type === 'coop') {
        const row = await q(sb.from('events').insert({ ...ev, target }).select().single(),
          `Piratage coopératif lancé pour ${ev.payload.participants.length} agent(s).`);
        watchCoop(row);
        sfx.beep();
        return renderEvents();
      }
      await q(sb.from('events').insert({ ...ev, target }), `${typeLabel[ev.type]} envoyée à ${target ? agentName(target) : 'tous les agents'}.`);
      sfx.beep();
      if (ev.type !== 'notice') renderEvents();
    });
  });
}

// Suivi en direct d'un piratage coopératif
function watchCoop(ev) {
  const ch = sb.channel(`coop-${ev.id}`, { config: { broadcast: { self: false } } });
  const who = (m) => (m.from ? agentName(m.from) : 'Équipe');
  ch.on('broadcast', { event: 'act' }, ({ payload: m }) => {
    if (m.t === 'solve') toast(`Piratage coopératif : couche ${m.layer + 1} franchie (${who(m)}).`, 'ok');
    else if (m.t === 'err') toast(`Piratage coopératif : code rejeté (${who(m)}).`, 'error', 3500);
    else if (m.t === 'done') { toast('Piratage coopératif RÉUSSI.', 'ok', 8000); setTimeout(() => sb.removeChannel(ch), 3000); }
    else if (m.t === 'fail') { toast('Piratage coopératif ÉCHOUÉ (temps écoulé).', 'error', 8000); setTimeout(() => sb.removeChannel(ch), 3000); }
  }).subscribe();
  setTimeout(() => sb.removeChannel(ch), ((ev.payload?.time_limit || 240) + 120) * 1000);
}

// =====================================================================
//  MÉDIATHÈQUE
// =====================================================================
async function renderMedia() {
  setNav('mediatheque');
  await loadMedia();
  view.innerHTML = `
    <div class="page-head"><div><div class="kicker">Ressources</div><h1>Médiathèque</h1></div></div>
    <p class="help" style="margin-top:-8px">Images, vidéos, sons et PDF à diffuser pendant la partie via une <b>transmission</b>. Ces fichiers ne sont pas visibles par les joueurs tant que tu ne les diffuses pas.</p>
    <div class="panel">
      <div class="drop" id="drop">Glisser des fichiers ici ou cliquer pour choisir<input type="file" id="fileInput" multiple hidden></div>
      <div class="progress hidden" id="prog"><div></div></div>
    </div>
    <div class="panel" style="padding:0"><table class="list"><thead><tr><th>Type</th><th>Nom</th><th>Taille</th><th>Ajouté</th><th></th></tr></thead><tbody id="mList"></tbody></table></div>`;
  const draw = () => {
    $('#mList').innerHTML = state.media.map((m) => `<tr>
      <td><span class="tag">${m.kind}</span></td><td>${esc(m.name)}</td><td class="muted">${fmtSize(m.size)}</td><td class="muted mono" style="font-size:12px">${fmtDate(m.created_at, true)}</td>
      <td class="actions"><button class="btn sm" data-open="${m.id}">Voir</button><button class="btn sm primary" data-send="${m.id}">Diffuser</button><button class="btn sm danger" data-del="${m.id}">✕</button></td></tr>`).join('')
      || '<tr><td colspan="5" class="empty">Médiathèque vide.</td></tr>';
  };
  draw();
  bindDrop($('#drop'), $('#fileInput'), async (files) => {
    const added = await uploadFiles(files, 'media', null, $('#prog'));
    state.media.unshift(...added); draw();
  });
  $('#mList').onclick = async (e) => {
    const id = e.target.closest('[data-open],[data-send],[data-del]')?.closest('button')?.dataset;
    if (!id) return;
    const m = state.media.find((x) => x.id === (id.open || id.send || id.del));
    if (id.open) window.open(await signedUrl(m.storage_path), '_blank');
    if (id.del) {
      if (!confirm(`Supprimer ${m.name} ?`)) return;
      await sb.storage.from('fra').remove([m.storage_path]);
      await q(sb.from('attachments').delete().eq('id', m.id), 'Fichier supprimé.');
      state.media.splice(state.media.indexOf(m), 1); draw();
    }
    if (id.send) {
      const bg = modal(`<h3 style="font-family:var(--mono);color:var(--gold);letter-spacing:.2em;font-size:12px">DIFFUSER « ${esc(m.name)} »</h3>
        <form id="qs">
          <label class="field"><span>Destinataire</span><select class="input" name="target"><option value="">Tous les agents</option>${state.agents.filter((a) => a.role !== 'gm' && a.active).map((a) => `<option value="${a.id}">${esc(a.display_name)}</option>`).join('')}</select></label>
          <label class="field"><span>Objet</span><input class="input" name="subject" value="Pièce transmise"></label>
          <label class="field"><span>Message</span><textarea class="input" name="message" style="min-height:70px"></textarea></label>
          <div class="actions"><button type="button" class="btn ghost" data-x>Annuler</button><button class="btn primary">Diffuser</button></div>
        </form>`);
      bg.querySelector('[data-x]').onclick = () => bg.remove();
      bg.querySelector('#qs').onsubmit = async (ev) => {
        ev.preventDefault();
        const d = Object.fromEntries(new FormData(ev.target).entries());
        const url = await signedUrl(m.storage_path, 60 * 60 * 24);
        await q(sb.from('events').insert({ type: 'transmission', target: d.target || null,
          payload: { from: 'DIRECTION', subject: d.subject, message: d.message, media_url: url, media_kind: m.kind } }), 'Transmission envoyée.');
        bg.remove();
      };
    }
  };
}

// =====================================================================
//  UPLINKS (terminaux à pirater à deux)
// =====================================================================
const uplinkLive = {};      // id -> { text, cls }
const uplinkWatch = {};     // id -> abonnement
function watchUplinks(list) {
  list.filter((u) => u.active).forEach((u) => {
    if (uplinkWatch[u.id]) return;
    const nm = (id, fallback) => (id ? agentName(id) : '') || fallback || 'Agent';
    const set = (text, cls = '') => {
      uplinkLive[u.id] = { text, cls };
      const cell = document.querySelector(`[data-live="${u.id}"]`);
      if (cell) { cell.textContent = text; cell.className = `live ${cls}`; }
    };
    uplinkWatch[u.id] = joinUplinkTopic(u.id, (m) => {
      if (!m) return;
      if (m.t === 'hello') set(`${nm(m.from, m.name)} connecté · en attente`, 'wait');
      else if (m.t === 'accept') { set(`En cours · hôte ${nm(m.host, m.name)}`, 'run'); toast(`Uplink « ${u.name} » : liaison établie.`, 'ok'); }
      else if (m.t === 'progress') set(`En cours · séquence ${m.idx}/${u.sequences} · ${m.errors} erreur(s)`, 'run');
      else if (m.t === 'error') { set(`En cours · code rejeté (${m.errors} erreur(s))`, 'run'); toast(`Uplink « ${u.name} » : code rejeté.`, 'error', 3000); }
      else if (m.t === 'done') { set('RÉUSSI', 'ok'); toast(`Uplink « ${u.name} » : RÉUSSI.`, 'ok', 8000); }
      else if (m.t === 'fail') { set('ÉCHEC · terminaux suspendus', 'fail'); toast(`Uplink « ${u.name} » : ÉCHEC, terminaux suspendus.`, 'error', 8000); }
      else if (m.t === 'busy') set('Liaison occupée (3e terminal refusé)', 'run');
    });
  });
}

const actLogItem = (a, upname) => `<div class="u-log"><span class="mono">${esc(a.cmd)}</span> · ${esc(agentName(a.user_id) || 'Agent')} · ${esc(upname)}<span class="dim mono" style="float:right;font-size:11.5px">${fmtDate(a.created_at, true)}</span></div>`;

const randomIp = () => `${[10, 172, 192][Math.floor(Math.random() * 3)]}.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}.${1 + Math.floor(Math.random() * 253)}`;

async function renderUplinks() {
  setNav('uplinks');
  await Promise.all([loadDocs(), loadAgents()]);
  const [ups, runs, acts] = await Promise.all([
    q(sb.from('uplinks').select('*').order('created_at', { ascending: false })),
    q(sb.from('uplink_runs').select('*').order('created_at', { ascending: false }).limit(40)),
    q(sb.from('uplink_action_log').select('*').order('created_at', { ascending: false }).limit(30)),
  ]);
  watchUplinks(ups);
  const now = new Date();
  const locked = state.agents.filter((a) => a.console_locked_until && new Date(a.console_locked_until) > now);
  const docOpts = (sel) => `<option value="">— aucune —</option>` + state.docs.map((d) => `<option value="${d.id}" ${d.id === sel ? 'selected' : ''}>${esc(d.code)} — ${esc(d.title)}</option>`).join('');
  const upName = (id) => ups.find((u) => u.id === id)?.name || '—';

  view.innerHTML = `
    <div class="page-head"><div><div class="kicker">Direction › Uplinks</div><h1>Uplinks</h1></div>
      <div class="actions"><button class="btn" id="uNew">+ Nouvel uplink</button></div></div>
    <p class="help" style="margin-top:-6px">Le terminal est caché aux joueurs : ils l'ouvrent en tapant le mot secret <b>FRA-NET</b> dans la barre de recherche (ou n'importe où sur la page), ou en cliquant trois fois sur le sceau. Une fois découvert, le bouton <b>TERMINAL</b> et la touche <b>F2</b> apparaissent sur leur navigateur. Ils tapent ensuite tous les deux <code>UPLINK_CONNECT &lt;IP&gt;</code>. Le premier connecté devient l'<b>hôte</b> (il reçoit les demandes de code et tape <code>UPLINK_VERIFY</code>), le second l'<b>opérateur</b> (il tape <code>LIST UPLINK_VERIFICATION_CODES</code> puis <code>READ &lt;fichier&gt;</code>). Donne-leur l'adresse IP en jeu.</p>
    <div class="map-grid">
      <div>
        <div class="panel"><h3>Uplinks configurés</h3>
          <table class="list"><thead><tr><th>Nom</th><th>Adresse IP</th><th>Séq.</th><th>Délai</th><th>État en direct</th><th></th></tr></thead><tbody id="uRows">
          ${ups.map((u) => `<tr class="click" data-id="${u.id}">
            <td>${esc(u.name)}${u.active ? '' : ' <span class="tag">inactif</span>'}${u.allow_solo ? ' <span class="tag">solo</span>' : ''}</td>
            <td class="mono">${esc(u.ip)}</td><td>${u.sequences}</td><td class="mono">${Math.floor(u.time_limit / 60)}:${String(u.time_limit % 60).padStart(2, '0')}</td>
            <td><span data-live="${u.id}" class="live ${uplinkLive[u.id]?.cls || ''}">${esc(uplinkLive[u.id]?.text || (u.active ? 'Aucun terminal connecté' : '—'))}</span></td>
            <td class="actions"><button class="btn sm" data-edit="${u.id}">Modifier</button></td></tr>`).join('') || '<tr><td colspan="6" class="dim">Aucun uplink. Crée le premier avec le formulaire.</td></tr>'}
          </tbody></table></div>

        <div class="panel"><h3>Terminaux suspendus (${locked.length})</h3>
          ${locked.length ? `<table class="list"><tbody>${locked.map((a) => `<tr><td>${esc(a.display_name)}</td>
            <td class="muted mono" style="font-size:12px">jusqu'au ${fmtDate(a.console_locked_until, true)}</td>
            <td class="actions"><button class="btn sm" data-unlock="${a.id}">Lever</button></td></tr>`).join('')}</tbody></table>
            <div class="actions" style="margin-top:8px"><button class="btn sm" id="unlockAll">Tout lever</button></div>`
            : '<div class="dim">Aucun terminal suspendu.</div>'}
        </div>

        <div class="panel"><h3>Opérations distantes exécutées</h3>
          <div id="uActLog">${(acts || []).length ? (acts || []).map((a) => actLogItem(a, upName(a.uplink_id))).join('') : '<div class="dim" id="uActEmpty">Aucune opération exécutée pour l\'instant.</div>'}</div>
          ${(acts || []).length ? '<div class="actions" style="margin-top:8px"><button class="btn sm" id="uActClear">Réinitialiser</button></div>' : ''}
          <p class="help" style="margin-bottom:0">Réinitialiser rend à nouveau disponibles les opérations « usage unique ».</p>
        </div>

        <div class="panel"><h3>Historique</h3>
          ${runs.length ? `<table class="list"><thead><tr><th>Date</th><th>Uplink</th><th>Agent</th><th>Rôle</th><th>Résultat</th><th>Erreurs</th><th>Durée</th><th></th></tr></thead><tbody>${runs.map((r) => `<tr>
            <td class="mono" style="font-size:12px">${fmtDate(r.created_at, true)}</td><td>${esc(upName(r.uplink_id))}</td><td>${esc(agentName(r.user_id))}</td>
            <td>${r.role === 'host' ? 'Hôte' : r.role === 'operator' ? 'Opérateur' : 'Solo'}</td>
            <td>${r.success ? '<span class="tag green">Réussi</span>' : '<span class="tag red">Échec</span>'}</td>
            <td>${r.errors}</td><td class="mono">${Math.floor(r.seconds / 60)}:${String(r.seconds % 60).padStart(2, '0')}</td>
            <td class="actions"><button class="btn sm ghost" data-delrun="${r.id}" title="Supprimer : si c'était la seule réussite de l'agent, il perd l'accès à la session distante">✕</button></td></tr>`).join('')}</tbody></table>`
            : '<div class="dim">Aucune tentative pour l\'instant.</div>'}
        </div>
      </div>

      <form class="panel" id="uForm">
        <h3 id="uFormTitle">Nouvel uplink</h3>
        <label class="field"><span>Nom (visible par les joueurs après connexion)</span><input class="input" name="name" required placeholder="ex. : Serveur du Complexe 7"></label>
        <div class="row" style="align-items:flex-end">
          <label class="field"><span>Adresse IP (à donner en jeu)</span><input class="input mono" name="ip" required></label>
          <button type="button" class="btn" id="uRandIp" style="flex:0 0 auto;margin-bottom:1em">IP aléatoire</button>
        </div>
        <div class="row">
          <label class="field"><span>Séquences (7 à 20)</span><input class="input" type="number" name="sequences" min="7" max="20" value="7"></label>
          <label class="field"><span>Temps total (s)</span><input class="input" type="number" name="time_limit" min="60" max="3600" value="420"></label>
        </div>
        <div class="row">
          <label class="field"><span>Gel après erreur (s)</span><input class="input" type="number" name="error_delay" min="0" max="300" value="20"></label>
          <label class="field"><span>Suspension si échec (h)</span><input class="input" type="number" name="lock_hours" min="0" max="720" value="24"></label>
        </div>
        <label class="field"><span>Récompense : débloquer le dossier (pour les deux joueurs)</span><select class="input" name="reward_document">${docOpts('')}</select></label>
        <label class="field"><span>Erreurs tolérées pour une récupération intacte</span><input class="input" type="number" name="clean_errors" min="0" max="20" value="1"></label>
        <p class="help" style="margin-top:-6px">Au-delà, le dossier et les fichiers arrivent en partie corrompus : 15 % de pertes à la première erreur en trop, puis +10 % par erreur, 60 % au maximum. Une nouvelle tentative plus propre remplace la version abîmée.</p>

        <h3 style="margin-top:18px">Serveur distant : fichiers</h3>
        <p class="help" style="margin-top:-4px">Après la réussite, les joueurs tapent <code>LIST</code> puis <code>READ &lt;fichier&gt;</code>. Écris en anglais pour l'ambiance.</p>
        <div id="uFiles"></div>
        <button type="button" class="btn sm" id="uAddFile">+ Ajouter un fichier</button>

        <h3 style="margin-top:18px">Opérations distantes</h3>
        <p class="help" style="margin-top:-4px">Les joueurs tapent <code>ACTIONS</code> puis <code>EXEC &lt;commande&gt;</code>. Tu es prévenu en direct à chaque exécution.</p>
        <div id="uActs"></div>
        <button type="button" class="btn sm" id="uAddAct">+ Ajouter une opération</button>
        <datalist id="uCmdList">${['DOOR_UNLOCK', 'DOOR_LOCK', 'CAMERAS_OFF', 'ALARM_SILENCE', 'LIGHTS_OFF', 'ELEVATOR_OVERRIDE', 'POWER_CUT', 'CONTAINMENT_RELEASE', 'LOCKDOWN', 'DOWNLOAD_ARCHIVE'].map((c) => `<option value="${c}">`).join('')}</datalist>
        <div style="height:14px"></div>
        <label class="check"><input type="checkbox" name="allow_solo"> Autoriser un joueur seul (il reçoit aussi les fichiers) — pratique pour tester</label>
        <label class="check"><input type="checkbox" name="active" checked> Actif (les joueurs peuvent s'y connecter)</label>
        <div class="actions">
          <button type="button" class="btn danger hidden" id="uDel">Supprimer</button>
          <button class="btn primary">Enregistrer</button>
        </div>
        <p class="help" style="margin-bottom:0">Pour tester seul : coche « Autoriser un joueur seul », ouvre ton terminal (F2) et tape <code>UPLINK_CONNECT</code> suivi de l'adresse. Le MJ n'est jamais suspendu.</p>
      </form>
    </div>`;

  const f = $('#uForm');
  let editing = null;
  const fill = (u) => {
    editing = u || null;
    $('#uFormTitle').textContent = u ? `Modifier « ${u.name} »` : 'Nouvel uplink';
    f.name.value = u?.name || ''; f.ip.value = u?.ip || randomIp();
    f.sequences.value = u?.sequences ?? 7; f.time_limit.value = u?.time_limit ?? 420;
    f.error_delay.value = u?.error_delay ?? 20; f.lock_hours.value = u?.lock_hours ?? 24;
    f.reward_document.value = u?.reward_document || '';
    f.clean_errors.value = u?.clean_errors ?? 1;
    $('#uFiles').innerHTML = ''; (u?.files || []).forEach(addFile);
    $('#uActs').innerHTML = ''; (u?.actions || []).forEach(addAct);
    f.allow_solo.checked = !!u?.allow_solo; f.active.checked = u ? !!u.active : true;
    $('#uDel').classList.toggle('hidden', !u);
  };
  const addFile = (x = {}) => {
    const el = h(`<div class="u-item">
      <div class="u-item-head"><input class="input mono" data-f="name" placeholder="ACCESS_LOG.TXT" value="${esc(x.name || '')}"><button type="button" class="btn sm ghost" data-rm title="Retirer">✕</button></div>
      <textarea class="input mono" data-f="body" rows="5" placeholder="Contenu du fichier">${esc(x.body || '')}</textarea></div>`);
    $('#uFiles').append(el);
  };
  const addAct = (x = {}) => {
    const el = h(`<div class="u-item">
      <div class="u-item-head"><input class="input mono" data-f="cmd" list="uCmdList" placeholder="DOOR_UNLOCK" value="${esc(x.cmd || '')}"><button type="button" class="btn sm ghost" data-rm title="Retirer">✕</button></div>
      <input class="input" data-f="description" placeholder="Description affichée (ex. : Unlock security doors, level B)" value="${esc(x.description || '')}">
      <textarea class="input mono" data-f="response" rows="2" placeholder="Réponse du terminal (ex. : Security doors released on level B.)">${esc(x.response || '')}</textarea>
      <label class="check"><input type="checkbox" data-f="once" ${x.once ? 'checked' : ''}> Usage unique</label></div>`);
    $('#uActs').append(el);
  };
  f.addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b) b.closest('.u-item').remove(); });
  $('#uAddFile').onclick = () => addFile();
  $('#uAddAct').onclick = () => addAct();
  fill(null);
  $('#uNew').onclick = () => fill(null);
  $('#uRandIp').onclick = () => { f.ip.value = randomIp(); };
  $('#uRows').onclick = (e) => {
    const tr = e.target.closest('tr[data-id]'); if (!tr) return;
    fill(ups.find((u) => u.id === tr.dataset.id));
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const row = {
      name: f.name.value.trim(), ip: f.ip.value.trim(),
      sequences: Math.max(7, Math.min(20, +f.sequences.value || 7)),
      time_limit: Math.max(60, Math.min(3600, +f.time_limit.value || 420)),
      error_delay: Math.max(0, Math.min(300, +f.error_delay.value || 0)),
      lock_hours: Math.max(0, Math.min(720, +f.lock_hours.value || 0)),
      reward_document: f.reward_document.value || null, allow_solo: f.allow_solo.checked, active: f.active.checked,
      clean_errors: Math.max(0, Math.min(20, +f.clean_errors.value || 0)),
      files: [...$('#uFiles').children].map((el) => ({
        name: el.querySelector('[data-f=name]').value.trim().toUpperCase().replace(/\s+/g, '_'),
        body: el.querySelector('[data-f=body]').value,
      })).filter((x) => x.name),
      actions: [...$('#uActs').children].map((el) => ({
        cmd: el.querySelector('[data-f=cmd]').value.trim().toUpperCase().replace(/[^A-Z0-9_]+/g, '_'),
        description: el.querySelector('[data-f=description]').value.trim(),
        response: el.querySelector('[data-f=response]').value,
        once: el.querySelector('[data-f=once]').checked,
      })).filter((x) => x.cmd),
    };
    if (ups.some((u) => u.ip.trim() === row.ip && u.id !== editing?.id && u.active)) return toast('Un autre uplink actif utilise déjà cette adresse.', 'error');
    if (editing) await q(sb.from('uplinks').update(row).eq('id', editing.id), 'Uplink mis à jour.');
    else await q(sb.from('uplinks').insert(row), 'Uplink créé.');
    renderUplinks();
  };
  $('#uDel').onclick = async () => {
    if (!editing || !confirm(`Supprimer l'uplink « ${editing.name} » et son historique ?`)) return;
    await q(sb.from('uplinks').delete().eq('id', editing.id), 'Uplink supprimé.');
    renderUplinks();
  };
  view.querySelectorAll('[data-delrun]').forEach((b) => b.onclick = async () => {
    if (!confirm('Supprimer cette tentative ? Si c\'était la seule réussite de cet agent, il perd l\'accès à la session distante.')) return;
    await q(sb.from('uplink_runs').delete().eq('id', b.dataset.delrun), 'Tentative supprimée.');
    renderUplinks();
  });
  $('#uActClear')?.addEventListener('click', async () => {
    if (!confirm('Effacer le journal des opérations ? Les opérations « usage unique » redeviennent disponibles.')) return;
    await q(sb.from('uplink_action_log').delete().not('id', 'is', null), 'Journal des opérations effacé.');
    renderUplinks();
  });
  view.querySelectorAll('[data-unlock]').forEach((b) => b.onclick = async () => {
    await q(sb.from('profiles').update({ console_locked_until: null }).eq('id', b.dataset.unlock), 'Terminal réactivé.');
    renderUplinks();
  });
  $('#unlockAll')?.addEventListener('click', async () => {
    await q(sb.from('profiles').update({ console_locked_until: null }).in('id', locked.map((a) => a.id)), 'Tous les terminaux sont réactivés.');
    renderUplinks();
  });
}

// =====================================================================
//  CARTOGRAPHIE (incidents sur le globe)
// =====================================================================
async function renderMapGM() {
  setNav('carte');
  await loadDocs();
  const markers = await q(sb.from('map_markers').select('*').order('event_date', { ascending: false, nullsFirst: false }));
  const docOpts = (sel) => `<option value="">— aucun —</option>` + state.docs.map((d) => `<option value="${d.id}" ${d.id === sel ? 'selected' : ''}>${esc(d.code)} — ${esc(d.title)}</option>`).join('');
  view.innerHTML = `
    <div class="page-head"><div><div class="kicker">Direction › Cartographie</div><h1>Incidents sur le globe</h1></div>
      <div class="actions"><button class="btn" id="mNew">+ Nouvel incident</button></div></div>
    <div class="map-grid">
      <div>
        <div class="panel" style="padding:0"><div id="globe" class="globe"></div></div>
        <p class="help">Clique sur le globe pour placer (ou déplacer) l'incident en cours d'édition. Clique sur un point existant pour le modifier. Les points pâles sont des brouillons non publiés.</p>
        <div class="panel"><h3>Tous les incidents (${markers.length})</h3>
          <table class="list"><thead><tr><th>Code</th><th>Intitulé</th><th>Statut</th><th>Niveau</th><th>Date</th><th>État</th></tr></thead><tbody id="mRows">
          ${markers.map((m) => `<tr class="click" data-id="${m.id}"><td class="mono">${esc(m.code || '—')}</td><td>${esc(m.title)}</td>
            <td>${(STATUS[m.status] || STATUS.actif).label}</td><td>${levelBadge(m.clearance)}</td>
            <td class="mono" style="font-size:12px">${m.event_date ? fmtDate(m.event_date + 'T12:00:00') : '—'}</td>
            <td>${m.published ? '<span class="tag green">Publié</span>' : '<span class="tag">Brouillon</span>'}</td></tr>`).join('') || '<tr><td colspan="6" class="dim">Aucun incident. Clique sur le globe pour en placer un.</td></tr>'}
          </tbody></table></div>
      </div>
      <form class="panel" id="mForm">
        <h3 id="mFormTitle">Nouvel incident</h3>
        <div class="row">
          <label class="field"><span>Code</span><input class="input mono" name="code" placeholder="INC-0001"></label>
          <label class="field"><span>Date de l'incident</span><input class="input" type="date" name="event_date"></label>
        </div>
        <label class="field"><span>Intitulé</span><input class="input" name="title" required placeholder="ex. : Disparitions de Point Pleasant"></label>
        <div class="row">
          <label class="field"><span>Latitude</span><input class="input mono" name="lat" type="number" step="0.0001" min="-90" max="90" required></label>
          <label class="field"><span>Longitude</span><input class="input mono" name="lon" type="number" step="0.0001" min="-180" max="180" required></label>
        </div>
        <p class="help" id="mCountry" style="margin:-6px 0 10px"></p>
        <div class="row">
          <label class="field"><span>Statut</span><select class="input" name="status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></label>
          <label class="field"><span>Visible à partir du niveau</span><select class="input" name="clearance">${levelOptions(0, true)}</select></label>
        </div>
        <label class="field"><span>Rapport associé</span><select class="input" name="document_id">${docOpts('')}</select></label>
        <label class="field"><span>Description courte</span><textarea class="input" name="description" style="min-height:80px;font-family:var(--sans)"></textarea></label>
        <label class="check"><input type="checkbox" name="published"> Publié (visible par les agents)</label>
        <label class="check"><input type="checkbox" name="notify" checked> Notifier les agents à la publication</label>
        <div class="actions">
          <button type="button" class="btn danger hidden" id="mDel">Supprimer</button>
          <button class="btn primary">Enregistrer</button>
        </div>
        <p class="help" style="margin-bottom:0">L'accès au rapport reste soumis aux règles du dossier : un agent peut voir le point sans pouvoir lire le rapport.</p>
      </form>
    </div>`;

  const f = $('#mForm');
  let editing = null;
  const fill = (m) => {
    editing = m || null;
    $('#mFormTitle').textContent = m ? `Modifier ${m.code || 'l\'incident'}` : 'Nouvel incident';
    f.code.value = m?.code || ''; f.title.value = m?.title || ''; f.event_date.value = m?.event_date || '';
    f.lat.value = m ? m.lat : ''; f.lon.value = m ? m.lon : '';
    f.status.value = m?.status || 'actif'; f.clearance.value = m?.clearance ?? 0;
    f.document_id.value = m?.document_id || ''; f.description.value = m?.description || '';
    f.published.checked = !!m?.published;
    $('#mCountry').textContent = m ? `Lieu : ${globe?.countryAt(+m.lat, +m.lon) || 'eaux internationales'}` : '';
    $('#mDel').classList.toggle('hidden', !m);
    $$('#mRows tr').forEach((tr) => tr.classList.toggle('on', tr.dataset.id === m?.id));
    globe?.select(m?.id || null);
    globe?.setTemp(m ? null : (f.lat.value !== '' ? { lat: +f.lat.value, lon: +f.lon.value } : null));
  };

  const globe = await createGlobe($('#globe'), {
    onMarkerClick: (m) => fill(markers.find((x) => x.id === m.id)),
    onGlobeClick: ({ lat, lon }) => {
      f.lat.value = lat; f.lon.value = lon;
      $('#mCountry').textContent = `Lieu : ${globe?.countryAt(lat, lon) || 'eaux internationales'}`;
      globe?.setTemp({ lat, lon });
      if (!f.title.value) f.title.focus();
    },
  });
  globe?.setMarkers(markers);
  fill(null);

  $('#mNew').onclick = () => fill(null);
  $('#mRows').onclick = (e) => {
    const tr = e.target.closest('tr[data-id]'); if (!tr) return;
    const m = markers.find((x) => x.id === tr.dataset.id);
    fill(m); globe?.focus(+m.lat, +m.lon);
  };
  ['lat', 'lon'].forEach((k) => f[k].addEventListener('change', () => {
    if (f.lat.value !== '' && f.lon.value !== '') { globe?.setTemp({ lat: +f.lat.value, lon: +f.lon.value }); globe?.focus(+f.lat.value, +f.lon.value); }
  }));

  f.onsubmit = async (e) => {
    e.preventDefault();
    const row = {
      code: f.code.value.trim(), title: f.title.value.trim(), event_date: f.event_date.value || null,
      lat: +f.lat.value, lon: +f.lon.value, status: f.status.value, clearance: +f.clearance.value,
      document_id: f.document_id.value || null, description: f.description.value.trim(), published: f.published.checked,
    };
    const wasPublished = !!editing?.published;
    if (editing) await q(sb.from('map_markers').update(row).eq('id', editing.id), 'Incident mis à jour.');
    else await q(sb.from('map_markers').insert(row), 'Incident ajouté.');
    if (row.published && !wasPublished && f.notify.checked) {
      await q(sb.from('events').insert({ type: 'notice', payload: { message: `Nouvel incident répertorié en cartographie : ${row.code || row.title}` } }));
    }
    renderMapGM();
  };
  $('#mDel').onclick = async () => {
    if (!editing || !confirm(`Supprimer l'incident « ${editing.title} » ?`)) return;
    await q(sb.from('map_markers').delete().eq('id', editing.id), 'Incident supprimé.');
    renderMapGM();
  };
}

// =====================================================================
//  AGENTS
// =====================================================================
// Client secondaire pour créer des comptes sans déconnecter le MJ
const signupClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'fra-signup-tmp' },
});

/** Fiche personnelle d'un agent : état civil et parcours, chaque ligne avec un niveau minimum de lecture */
async function editAgentFile(a) {
  const { data: row, error } = await sb.from('agent_dossiers').select('data').eq('user_id', a.id).maybeSingle();
  if (error) { toast("Fiches personnelles non installées : exécute supabase/dossier_install.sql dans Supabase (voir README).", 'error', 9000); return; }
  const data = row?.data || {};
  const lvlSel = (k) => `<select class="input file-lvl-sel" data-lvl="${k}" title="Habilitation minimum pour lire cette ligne">${LEVELS.map((l, i) => `<option value="${i}" ${(data[k]?.lvl || 0) === i ? 'selected' : ''}>N${i}</option>`).join('')}</select>`;
  const bg = modal(`
    <h3 class="file-ed-title">FICHE PERSONNELLE — ${esc(a.display_name.toUpperCase())}</h3>
    <form id="fileForm">
      ${DOSSIER_SECTIONS.map((sec) => `<div class="file-ed-sec"><h4>${esc(sec.title)}</h4>
        ${sec.fields.map(([k, label, long]) => `<label class="file-ed-row"><span>${esc(label)}</span>
          ${long ? `<textarea class="input" rows="2" data-k="${k}">${esc(data[k]?.v || '')}</textarea>` : `<input class="input" data-k="${k}" value="${esc(data[k]?.v || '')}">`}
          ${lvlSel(k)}</label>`).join('')}</div>`).join('')}
      <p class="help">Le niveau à droite de chaque ligne est l'habilitation minimum pour la lire. En dessous, l'agent voit la ligne caviardée (le texte ne lui est jamais envoyé). Une ligne vide n'apparaît pas.</p>
      <div class="file-ed-actions"><button type="button" class="btn" data-cancel>Annuler</button><button class="btn primary">Enregistrer</button></div>
    </form>`);
  bg.querySelector('.modal').classList.add('modal-wide');
  bg.querySelector('[data-cancel]').onclick = () => bg.remove();
  bg.querySelector('#fileForm').onsubmit = async (e) => {
    e.preventDefault();
    const out = {};
    bg.querySelectorAll('[data-k]').forEach((el) => {
      const v = el.value.trim(); if (!v) return;
      out[el.dataset.k] = { v, lvl: +bg.querySelector(`[data-lvl="${el.dataset.k}"]`).value };
    });
    await q(sb.from('agent_dossiers').upsert({ user_id: a.id, data: out, updated_at: new Date().toISOString() }), 'Fiche enregistrée.');
    bg.remove();
  };
}

async function renderAgents() {
  setNav('agents');
  await loadAgents();
  const nAgents = state.agents.filter((a) => a.role === 'agent').length;
  const full = nAgents >= MAX_AGENTS;
  view.innerHTML = `
    <div class="page-head"><div><div class="kicker">Division Administrative › Ressources humaines</div><h1>Registre du personnel</h1></div>
      <div class="mono" style="font-size:13px">Comptes joueurs : <b>${nAgents} / ${MAX_AGENTS}</b></div></div>
    <div class="panel" style="padding:0">
      <table class="list"><thead><tr><th></th><th>Photo</th><th>Nom</th><th>Identifiant</th><th>Habilitation</th><th>Affectation</th><th>Statut</th><th>Rôle</th><th>Actif</th><th></th></tr></thead>
      <tbody id="agList">${state.agents.map((a) => `<tr data-id="${a.id}">
        <td>${state.online[a.id] ? '<span class="status-dot"></span>' : '<span class="status-dot off"></span>'}</td>
        <td><img class="agent-thumb" data-photo="${esc(a.photo_path || '')}" alt="" title="Cliquer pour changer la photo" style="cursor:pointer"></td>
        <td><input class="input" data-f="display_name" value="${esc(a.display_name)}" style="min-width:140px"></td>
        <td class="mono">${esc(a.username)}</td>
        <td><select class="input" data-f="clearance" title="Habilitation">${levelOptions(a.clearance, true)}</select></td>
        <td><select class="input" data-f="division" style="min-width:150px">${divisionOptions(a.division)}</select></td>
        <td><input class="input" data-f="affiliation" list="affils" value="${esc(a.affiliation || '')}" style="min-width:160px"></td>
        <td>${a.role === 'gm' ? '<span class="tag gold">MJ</span>' : '<span class="tag">Agent</span>'}</td>
        <td><input type="checkbox" data-f="active" ${a.active ? 'checked' : ''} ${a.id === profile.id ? 'disabled' : ''} style="accent-color:var(--gold);width:16px;height:16px"></td>
        <td class="actions"><button class="btn sm" data-file>Fiche</button><button class="btn sm" data-pw>Mot de passe</button>${a.id === profile.id ? '' : '<button class="btn sm danger" data-del>Supprimer</button>'}</td>
      </tr>`).join('')}</tbody></table>
      <input type="file" id="photoInput" accept="image/*" hidden>
      <datalist id="affils">${AFFILIATIONS.map((x) => `<option>${esc(x)}</option>`).join('')}</datalist>
    </div>
    <div class="panel">
      <h3>Recruter un agent — ${nAgents} / ${MAX_AGENTS} comptes joueurs utilisés</h3>
      ${full ? `<p class="help" style="margin-top:0;color:var(--red)"><b>Limite atteinte.</b> Supprime un compte joueur pour en créer un nouveau (seul un compte MJ peut encore être créé).</p>` : ''}
      <form id="newAgent">
        <div class="row">
          <label class="field"><span>Identifiant de connexion</span><input class="input mono" name="username" required pattern="[a-zA-Z0-9._\\-]{2,30}" placeholder="ex. : mulder"></label>
          <label class="field"><span>Nom affiché</span><input class="input" name="display_name" required placeholder="ex. : Agent Fox Mulder"></label>
        </div>
        <div class="row">
          <label class="field"><span>Mot de passe (6 car. min.)</span><input class="input mono" name="password" required minlength="6" autocomplete="off"></label>
          <label class="field"><span>Habilitation</span><select class="input" name="clearance">${levelOptions(1)}</select></label>
          <label class="field"><span>Rôle</span><select class="input" name="role"><option value="agent" ${full ? 'disabled' : ''}>Agent (joueur)</option><option value="gm" ${full ? 'selected' : ''}>MJ (co-meneur)</option></select></label>
        </div>
        <div class="row">
          <label class="field"><span>Affectation</span><select class="input" name="division">${divisionOptions('OPS')}</select></label>
          <label class="field"><span>Statut</span><input class="input" name="affiliation" list="affils" value="Contractuel externe — ex-FBI"></label>
        </div>
        <button class="btn primary">Créer le compte</button>
      </form>
      <p class="help" style="margin-top:12px">Les modifications d'habilitation s'appliquent <b>immédiatement</b> chez le joueur. Décocher « Actif » déconnecte l'agent et bloque son accès.</p>
    </div>`;

  $('#agList').addEventListener('change', async (e) => {
    const f = e.target.dataset.f; if (!f) return;
    const id = e.target.closest('tr').dataset.id;
    const value = f === 'active' ? e.target.checked : f === 'clearance' ? +e.target.value : e.target.value.trim();
    await q(sb.from('profiles').update({ [f]: value }).eq('id', id), 'Agent mis à jour.');
    await loadAgents();
  });
  // Miniatures des photos
  $$('#agList img[data-photo]').forEach((img) => {
    if (img.dataset.photo) signedUrl(img.dataset.photo).then((u) => { img.src = u; }).catch(() => {});
  });
  let photoTarget = null;
  $('#photoInput').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f || !photoTarget) return;
    if (f.size > 10 * 1024 * 1024) return toast('Photo trop lourde (10 Mo max.).', 'error');
    const ext = (f.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
    const path = `portraits/${photoTarget.id}-${Date.now()}.${ext}`;
    const { error } = await sb.storage.from('fra').upload(path, f, { contentType: f.type || undefined });
    if (error) return toast(error.message, 'error');
    if (photoTarget.photo_path) await sb.storage.from('fra').remove([photoTarget.photo_path]);
    await q(sb.from('profiles').update({ photo_path: path }).eq('id', photoTarget.id), 'Photo mise à jour.');
    renderAgents();
  };

  $('#agList').addEventListener('click', async (e) => {
    const tr = e.target.closest('tr'); if (!tr) return;
    const a = state.agents.find((x) => x.id === tr.dataset.id);
    if (e.target.closest('img[data-photo]')) { photoTarget = a; $('#photoInput').click(); return; }
    if (e.target.closest('[data-file]')) { editAgentFile(a); return; }
    if (e.target.closest('[data-pw]')) {
      const pw = prompt(`Nouveau mot de passe pour ${a.display_name} (6 caractères min.) :`);
      if (!pw) return;
      await q(sb.rpc('gm_set_password', { p_user: a.id, p_password: pw }), 'Mot de passe modifié.');
    }
    if (e.target.closest('[data-del]')) {
      if (!confirm(`Supprimer définitivement le compte de ${a.display_name} ?`)) return;
      await q(sb.rpc('gm_delete_agent', { p_user: a.id }), 'Agent supprimé.');
      renderAgents();
    }
  });

  $('#newAgent').onsubmit = async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target).entries());
    const username = d.username.trim().toLowerCase();
    if (state.agents.some((a) => a.username === username)) return toast('Cet identifiant existe déjà.', 'error');
    if (d.role === 'agent' && state.agents.filter((a) => a.role === 'agent').length >= MAX_AGENTS) {
      return toast(`Limite de ${MAX_AGENTS} comptes joueurs atteinte.`, 'error');
    }
    await q(sb.from('agent_invites').upsert({ username, display_name: d.display_name.trim(), clearance: +d.clearance, role: d.role, division: d.division, affiliation: d.affiliation.trim() }));
    const { error } = await signupClient.auth.signUp({ email: toEmail(username), password: d.password });
    if (error) {
      await sb.from('agent_invites').delete().eq('username', username);
      return toast(`Création impossible : ${error.message}`, 'error', 9000);
    }
    await signupClient.auth.signOut().catch(() => {});
    toast(`Compte « ${username} » créé.`, 'ok');
    renderAgents();
  };
}

// =====================================================================
//  JOURNAL
// =====================================================================
async function renderJournal() {
  setNav('journal');
  const [events, resps] = await Promise.all([
    q(sb.from('events').select('*').order('created_at', { ascending: false }).limit(100)),
    q(sb.from('event_responses').select('*, events(type,payload)').order('created_at', { ascending: false }).limit(100)),
  ]);
  view.innerHTML = `
    <div class="page-head"><div><div class="kicker">Traçabilité</div><h1>Journal</h1></div>
      <div class="actions"><button class="btn danger" id="purge">Purger l'historique terminé</button></div></div>
    <div class="grid2">
      <div class="panel"><h3>Réponses des agents</h3><div class="feed" style="max-height:none">${resps.map(feedItem).join('') || '<div class="dim">Aucune réponse.</div>'}</div></div>
      <div class="panel"><h3>Événements envoyés</h3>
        <table class="list"><tbody>${events.map((e) => `<tr>
          <td class="muted mono" style="font-size:12px;white-space:nowrap">${fmtDate(e.created_at, true)}</td>
          <td><span class="tag">${typeLabel[e.type] || e.type}</span></td>
          <td>${esc(e.payload?.title || e.payload?.subject || e.payload?.message || '')}</td>
          <td class="muted">${e.target ? esc(agentName(e.target)) : 'Tous'}</td>
          <td>${e.active && e.type !== 'notice' ? '<span class="tag green">actif</span>' : ''}</td></tr>`).join('')}</tbody></table></div>
    </div>`;
  $('#purge').onclick = async () => {
    if (!confirm('Supprimer tous les événements terminés et leurs réponses ?')) return;
    await q(sb.from('events').delete().or('active.eq.false,type.eq.notice'), 'Historique purgé.');
    renderJournal();
  };
}

// =====================================================================
//  Routeur + temps réel
// =====================================================================
async function route() {
  window.onbeforeunload = null;
  const hash = location.hash || '#/tableau';
  try {
    const m = hash.match(/^#\/dossier\/([0-9a-f-]+)/i);
    if (m) return await renderEditor(m[1]);
    if (hash.startsWith('#/dossiers')) return await renderDocs();
    if (hash.startsWith('#/evenements')) return await renderEvents();
    if (hash.startsWith('#/mediatheque')) return await renderMedia();
    if (hash.startsWith('#/agents')) return await renderAgents();
    if (hash.startsWith('#/carte')) return await renderMapGM();
    if (hash.startsWith('#/uplinks')) return await renderUplinks();
    if (hash.startsWith('#/journal')) return await renderJournal();
    return await renderDashboard();
  } catch (err) { console.error(err); }
}
window.addEventListener('hashchange', route);

await Promise.all([loadAgents(), loadDocs()]);
await route();
sb.from('uplinks').select('*').eq('active', true).then(({ data }) => watchUplinks(data || []));

sb.channel('fra-gm')
  .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'event_responses' }, async ({ new: r }) => {
    const { data: ev } = await sb.from('events').select('type,payload').eq('id', r.event_id).maybeSingle();
    const who = agentName(r.user_id);
    const what = ev?.type === 'transmission' ? 'a accusé réception'
      : `${typeLabel[ev?.type] || 'Réponse'} : ${r.success ? 'RÉUSSI' : 'ÉCHEC'}`;
    sfx.chime();
    toast(`${who} — ${what}`, r.success === false ? 'error' : 'ok', 8000);
    const feed = $('#feed');
    if (feed) feed.insertAdjacentHTML('afterbegin', feedItem({ ...r, events: ev }));
  })
  .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'uplink_action_log' }, async ({ new: a }) => {
    const { data: u } = await sb.from('uplinks').select('name').eq('id', a.uplink_id).maybeSingle();
    sfx.chime();
    toast(`${agentName(a.user_id) || 'Un agent'} a exécuté ${a.cmd} sur « ${u?.name || 'uplink'} »`, 'ok', 12000);
    const box = $('#uActLog');
    if (box) { $('#uActEmpty')?.remove(); box.insertAdjacentHTML('afterbegin', actLogItem(a, u?.name || '—')); }
  })
  .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => loadAgents())
  .subscribe();
