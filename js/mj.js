import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { sb, requireProfile, logout, $, $$, h, esc, level, levelBadge, fmtDate, fmtSize, toast, kindFromMime, toEmail, signedUrl, setClassBanners, divisionName, parseTags, tagChips, docDate } from './core.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY, LEVELS, CATEGORIES, DIVISIONS, AFFILIATIONS, MAX_AGENTS } from './config.js';
import { buildSheet } from './sheet.js';
import { playEvent, HACK_PRESETS } from './events.js';
import { bindAudioButton, sfx } from './sound.js';
import { startShell } from './shell.js';
import { createGlobe, markerCard, STATUS, fmtCoord } from './globe.js';

const profile = await requireProfile({ gm: true });
if (!profile) throw new Error('no profile');

const view = $('#view');
const state = { agents: [], docs: [], online: {}, media: [] };

startShell(profile);
setClassBanners(5);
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
const typeLabel = { alert: 'Alerte', transmission: 'Transmission', hack: 'Piratage', decrypt: 'Décryptage', notice: 'Notification' };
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
          <label class="field"><span>Mots-clés (séparés par des virgules)</span><input class="input mono" id="f_tags" list="tagList" value="${esc((doc.tags || []).join(', '))}" placeholder="ex. : ENTITÉ, CLASSE-K, CRYPTIDE, ARTEFACT"></label>
          <datalist id="tagList">${[...new Set(state.docs.flatMap((x) => x.tags || []))].map((t) => `<option>${esc(t)}</option>`).join('')}</datalist>
          <p class="help" style="margin-top:-6px">Date vide = date de dernière modification. La photo principale se choisit parmi les images jointes au dossier (voir « Pièces jointes » plus bas).</p>
          <label class="field"><span>Code d'accès dérogatoire (optionnel)</span><input class="input mono" id="f_password" value="${esc(secret?.password || '')}" placeholder="Laisser vide = pas de code" autocomplete="off"></label>
          <p class="help">Un code donne accès au dossier <b>quel que soit le niveau</b> de l'agent. Un dossier avec code est verrouillé pour tous tant que le code n'est pas saisi (ou qu'un accès n'est pas accordé ci-dessous).</p>
          <label class="check"><input type="checkbox" id="f_listed" ${doc.listed ? 'checked' : ''}> Visible dans l'index même sans accès (titre affiché, contenu refusé)</label>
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
    listed: $('#f_listed').checked,
  });
  const drawPreview = () => {
    const d = { ...doc, ...get() };
    const p = $('#preview'); p.innerHTML = '';
    p.append(buildSheet(d, { summary: $('#f_summary').value, body: $('#f_body').value }, { watermark: false, attachments: atts, noAnnexes: true }));
  };
  let t; const debounced = () => { clearTimeout(t); t = setTimeout(drawPreview, 250); };
  $$('#view input, #view textarea, #view select').forEach((el) => el.addEventListener('input', debounced));
  drawPreview();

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
  };
  const drawAtts = (list) => {
    drawCover();
    $('#attList').innerHTML = list.map((a) => `<tr>
      <td><span class="tag">${a.kind}</span></td><td>${esc(a.name)}</td><td class="muted">${fmtSize(a.size)}</td>
      <td class="actions"><button class="btn sm" data-open="${a.id}">Voir</button><button class="btn sm danger" data-del="${a.id}">✕</button></td></tr>`).join('')
      || '<tr><td class="dim">Aucune pièce jointe.</td></tr>';
  };
  drawAtts(atts);
  drawPreview();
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

      <form class="ev-card" id="evDec">
        <h3>⌬ Décryptage</h3>
        <div class="row">
          <label class="field"><span>Titre</span><input class="input" name="title" value="Message intercepté"></label>
          <label class="field"><span>Mode</span><select class="input" name="mode"><option value="cinematic">Cinématique (se révèle seul)</option><option value="puzzle">Énigme (trouver la clé)</option></select></label>
        </div>
        <label class="field"><span>Texte en clair</span><textarea class="input" name="text" style="min-height:100px" required></textarea></label>
        <div class="row">
          <label class="field"><span>Durée cinématique (s)</span><input class="input" type="number" name="duration" value="12" min="3"></label>
          <label class="field"><span>Essais (énigme)</span><input class="input" type="number" name="attempts" value="3" min="1"></label>
          <label class="field"><span>Clé 1–25 (vide = aléatoire)</span><input class="input" type="number" name="shift" min="1" max="25"></label>
        </div>
        <label class="field"><span>Indice (énigme)</span><input class="input" name="hint" placeholder="ex. : le nombre de victimes du Site 19"></label>
        <label class="field"><span>Récompense : débloquer le dossier</span><select class="input" name="reward_document">${docOpts}</select></label>
        <div class="actions"><button type="button" class="btn" data-preview>Tester</button><button class="btn primary">Lancer</button></div>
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
    evDec: (f) => {
      const d = formData(f);
      return { type: 'decrypt', payload: { ...d, duration: +d.duration || 12, attempts: +d.attempts || 3, shift: d.shift ? +d.shift : null, reward_document: d.reward_document || null } };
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
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const ev = await build(f);
      const target = tSel.value || null;
      await q(sb.from('events').insert({ ...ev, target }), `${typeLabel[ev.type]} envoyée à ${target ? agentName(target) : 'tous les agents'}.`);
      sfx.beep();
      if (ev.type !== 'notice') renderEvents();
    });
  });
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
        <td class="actions"><button class="btn sm" data-pw>Mot de passe</button>${a.id === profile.id ? '' : '<button class="btn sm danger" data-del>Supprimer</button>'}</td>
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
    if (hash.startsWith('#/journal')) return await renderJournal();
    return await renderDashboard();
  } catch (err) { console.error(err); }
}
window.addEventListener('hashchange', route);

await Promise.all([loadAgents(), loadDocs()]);
await route();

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
  .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => loadAgents())
  .subscribe();
