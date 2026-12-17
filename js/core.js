// Noyau partagé : client Supabase, session, utilitaires d'affichage
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY, EMAIL_DOMAIN, LEVELS, DIVISIONS } from './config.js';

export const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'fra-archivum' },
});

export const isConfigured = !SUPABASE_URL.includes('VOTRE-PROJET');

export const toEmail = (username) => {
  const u = username.trim().toLowerCase();
  return u.includes('@') ? u : `${u}@${EMAIL_DOMAIN}`;
};

/** Récupère session + profil. Redirige vers la connexion si absent. */
export async function requireProfile({ gm = false } = {}) {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { location.href = 'index.html'; return null; }
  const { data: profile } = await sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
  if (!profile || !profile.active) {
    await sb.auth.signOut();
    location.href = 'index.html?refus=1';
    return null;
  }
  if (gm && profile.role !== 'gm') { location.href = 'app.html'; return null; }
  return profile;
}

export async function logout() {
  await sb.auth.signOut();
  location.href = 'index.html';
}

// ---------- DOM ----------
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export function division(code) { return DIVISIONS.find((d) => d.code === code) || null; }
export const divisionName = (code) => division(code)?.name || '';

export function level(n) { return LEVELS[Math.max(0, Math.min(LEVELS.length - 1, n | 0))]; }

export function levelBadge(n) {
  const l = level(n);
  return `<span class="lvl" style="--c:${l.color};--f:${l.fg || '#fff'}">${esc(l.short)} · ${esc(l.name)}</span>`;
}

/** Bandeaux de classification de l'écran (haut + bas), selon un niveau */
export function setClassBanners(n, extra = '') {
  const l = level(n);
  const txt = `${l.marking || l.name}${extra ? ' — ' + extra : ''}`;
  document.querySelectorAll('.class-banner').forEach((b) => {
    b.textContent = txt;
    b.style.background = l.color;
    b.style.color = l.fg || '#fff';
  });
}

export function fmtDate(d, withTime = false) {
  const date = new Date(d);
  const opts = { year: 'numeric', month: '2-digit', day: '2-digit' };
  if (withTime) Object.assign(opts, { hour: '2-digit', minute: '2-digit' });
  return date.toLocaleString('fr-FR', opts);
}

export function toast(msg, kind = 'info', ms = 4500) {
  let box = $('#toasts');
  if (!box) { box = h('<div id="toasts"></div>'); document.body.append(box); }
  const el = h(`<div class="toast ${kind}"><span class="toast-k">${kind === 'error' ? 'ERREUR' : kind === 'ok' ? 'OK' : 'SYSTÈME'}</span>${esc(msg)}</div>`);
  box.append(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 400); }, ms);
}

export function kindFromMime(mime = '', name = '') {
  const n = name.toLowerCase();
  if (mime === 'application/pdf' || n.endsWith('.pdf')) return 'pdf';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'file';
}

export function fmtSize(b) {
  if (!b) return '';
  const u = ['o', 'Ko', 'Mo', 'Go']; let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b.toFixed(i ? 1 : 0)} ${u[i]}`;
}

const urlCache = new Map();
export async function signedUrl(path, seconds = 3600) {
  const hit = urlCache.get(path);
  if (hit && seconds <= 3600 && hit.exp > Date.now()) return hit.url;
  const { data, error } = await sb.storage.from('fra').createSignedUrl(path, seconds);
  if (error) throw error;
  if (seconds <= 3600) urlCache.set(path, { url: data.signedUrl, exp: Date.now() + (seconds - 300) * 1000 });
  return data.signedUrl;
}

/** Date d'un dossier : date choisie par le MJ, sinon date de mise à jour */
export function docDate(doc) {
  if (doc?.doc_date) {
    const [y, m, d] = String(doc.doc_date).split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  return new Date(doc?.updated_at || Date.now());
}

export function tagChips(tags = [], clickable = false) {
  return (tags || []).filter(Boolean).map((t) =>
    `<span class="tagchip${clickable ? ' click' : ''}" data-tag="${esc(t)}">${esc(t)}</span>`).join('');
}

export function parseTags(str = '') {
  return [...new Set(String(str).split(/[,;]/).map((t) => t.trim().toUpperCase()).filter(Boolean))];
}

/** Rendu d'une pièce jointe (PDF, image, vidéo, son, fichier) */
export async function renderAttachment(att) {
  let url;
  try { url = await signedUrl(att.storage_path); }
  catch { return h(`<div class="att att-err">Fichier inaccessible : ${esc(att.name)}</div>`); }
  const head = `<div class="att-head"><span class="att-kind">${att.kind.toUpperCase()}</span><span class="att-name">${esc(att.name)}</span><a href="${url}" target="_blank" rel="noopener" class="att-open">Ouvrir ↗</a></div>`;
  switch (att.kind) {
    case 'pdf':   return h(`<div class="att">${head}<iframe src="${url}" class="att-pdf" title="${esc(att.name)}"></iframe></div>`);
    case 'image': return h(`<div class="att">${head}<img src="${url}" alt="${esc(att.name)}" class="att-img"></div>`);
    case 'video': return h(`<div class="att">${head}<video src="${url}" controls preload="metadata" class="att-video"></video></div>`);
    case 'audio': return h(`<div class="att">${head}<audio src="${url}" controls preload="metadata" class="att-audio"></audio></div>`);
    default:      return h(`<div class="att">${head}</div>`);
  }
}

/**
 * Mise en forme du texte des dossiers (Markdown simplifié) :
 *   # Titre   ## Sous-titre   **gras**   *italique*   - liste   > citation   ---
 *   [[texte]]  -> passage caviardé (barre noire, le texte n'est pas affiché)
 *   {{texte}}  -> passage surligné "note manuscrite"
 */
export function renderBody(src = '') {
  const inline = (s) => esc(s)
    .replace(/\[\[(.+?)\]\]/g, (_, t) => `<span class="redact" title="[DONNÉES EXPURGÉES]">${'█'.repeat(Math.max(3, Math.min(40, t.length)))}</span>`)
    .replace(/\{\{(.+?)\}\}/g, '<span class="handnote">$1</span>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*(?!\s)(.+?)\*/g, '$1<em>$2</em>');
  const lines = src.replace(/\r/g, '').split('\n');
  let out = '', list = null, para = [], quote = [], table = [], code = null;
  const flushQuote = () => { if (quote.length) { out += `<blockquote>${quote.map(inline).join('<br>')}</blockquote>`; quote = []; } };
  const flushTable = () => {
    if (!table.length) return;
    const rows = table.map((l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
    const head = rows.length > 1 && rows[1].every((c) => /^:?-{2,}:?$/.test(c)) ? rows.shift() && rows.shift() && null : null;
    const hdr = table.length > 1 && /^\s*\|?\s*:?-{2,}/.test(table[1]) ? table[0].trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()) : null;
    out += `<div class="doc-table-wrap"><table class="doc-table">${hdr ? `<thead><tr>${hdr.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead>` : ''}<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    void head; table = [];
  };
  const flushPara = () => { flushQuote(); flushTable(); if (para.length) { out += `<p>${para.map(inline).join('<br>')}</p>`; para = []; } };
  const closeList = () => { if (list) { out += `</${list}>`; list = null; } };
  const openList = (kind) => { if (list !== kind) { closeList(); out += `<${kind}>`; list = kind; } };
  for (const raw of lines) {
    // bloc tapé à la machine : ``` ... ```
    if (/^\s*```/.test(raw)) {
      if (code === null) { flushPara(); closeList(); code = []; }
      else { out += `<pre class="typed">${code.map((l) => inline(l).replace(/<\/?(strong|em)>/g, '')).join('\n')}</pre>`; code = null; }
      continue;
    }
    if (code !== null) { code.push(raw.replace(/\s+$/, '')); continue; }
    const line = raw.trimEnd().replace(/\\$/, '');
    if (!line.trim()) { flushPara(); closeList(); continue; }
    let m;
    if (/^\s*\|.*\|\s*$/.test(line)) { flushQuote(); if (para.length) flushPara(); closeList(); table.push(line); continue; }
    flushTable();
    if ((m = line.match(/^(#{1,3})\s+(.*)$/))) { flushPara(); closeList(); out += `<h${m[1].length + 1}>${inline(m[2])}</h${m[1].length + 1}>`; continue; }
    if (/^---+$/.test(line.trim())) { flushPara(); closeList(); out += '<hr>'; continue; }
    if ((m = line.match(/^\s{2,}[-•]\s+(.*)$/)) && list) { out += `<li class="sub">${inline(m[1])}</li>`; continue; }
    if ((m = line.match(/^\s*[-•]\s+(.*)$/))) { flushPara(); if (list !== 'ol') openList('ul'); out += `<li${list === 'ol' ? ' class="sub"' : ''}>${inline(m[1])}</li>`; continue; }
    if ((m = line.match(/^\s*(\d+)\.\s+(.*)$/))) { flushPara(); openList('ol'); out += `<li value="${m[1]}">${inline(m[2])}</li>`; continue; }
    if ((m = line.match(/^>\s?(.*)$/))) { if (para.length) flushPara(); closeList(); quote.push(m[1].replace(/\\$/, '')); continue; }
    flushQuote(); closeList(); para.push(line);
  }
  if (code !== null) out += `<pre class="typed">${code.map(inline).join('\n')}</pre>`;
  flushPara(); closeList();
  return out;
}

// =====================================================================
//  Classement : aberrations, groupes d'intérêt, divisions
// =====================================================================
/** Types de fiches d'aberration (onglets) et catégories de dossier correspondantes */
export const FICHE_KINDS = [
  { key: 'evenements', label: 'Événements', one: 'Événement', cats: ['Événement'] },
  { key: 'entites', label: 'Entités', one: 'Entité', cats: ['Entité'] },
  { key: 'objets', label: 'Objets', one: 'Objet', cats: ['Objet', 'Artefact'] },
];
export const GROUP_CATS = ["Groupe d'intérêt"];
export const DIVISION_CATS = ['Division'];
export const FICHE_CATS = [...FICHE_KINDS.flatMap((k) => k.cats), ...GROUP_CATS, ...DIVISION_CATS];
/** catégories ajoutées à celles de config.js (sans toucher à config.js) */
export const EXTRA_CATEGORIES = ['Événement', 'Objet', "Groupe d'intérêt", 'Division'];
export const ficheKind = (cat) => FICHE_KINDS.find((k) => k.cats.includes(cat)) || null;
export const isGroup = (cat) => GROUP_CATS.includes(cat);
export const isFiche = (cat) => FICHE_CATS.includes(cat);
export const isDivisionFile = (cat) => DIVISION_CATS.includes(cat);
/** lien de retour logique vers la rubrique d'un dossier */
export function sectionOf(doc) {
  const k = ficheKind(doc.category);
  if (k) return { href: `#/aberrations/${k.key}`, label: `Aberrations › ${k.label}` };
  if (isGroup(doc.category)) return { href: '#/groupes', label: "Groupes d'intérêt" };
  if (isDivisionFile(doc.category) && doc.division) return { href: `#/division/${doc.division}`, label: `Divisions › ${doc.division}` };
  if (doc.division) return { href: `#/division/${doc.division}`, label: `Divisions › ${doc.division}` };
  return { href: '#/divisions', label: 'Divisions' };
}
/** présentation des divisions (texte affiché aux agents) */
export const DIV_INFO = {
  DIR: "Direction générale de l'Agence. Fixe les priorités, arbitre entre les divisions et rend compte au seul comité de supervision prévu par le Warden Act.",
  RES: "Étude, classification et confinement des aberrations. Laboratoires, sites d'observation et protocoles d'expérimentation.",
  OPS: "Interventions sur le terrain : confinement, neutralisation, évacuation. Agents armés et équipes d'appui.",
  DIA: "Enquêtes sur les signalements, collecte de témoignages et acquisition des objets et des entités.",
  DNP: "Gestion de la perception publique : récits de couverture, relations avec la presse, effacement des traces.",
  SAI: "Sécurité interne, contre-espionnage et enquêtes sur le personnel de l'Agence.",
  ADM: "Budget, logistique, archives et gestion du personnel.",
};

/** présentation détaillée des divisions (page de chaque division) */
export const DIV_DESC = {
  DIR: {
    text: "Le Bureau du Directeur réunit le Directeur de l'Agence, son cabinet et le secrétariat général. Il fixe les priorités de l'Agence, arbitre entre les divisions et répartit les moyens. Il est le seul interlocuteur du comité de supervision prévu par le Warden Act et la seule autorité habilitée à classer un dossier au niveau OBSCURUM.",
    points: ['Nomination des sous-directeurs', 'Classification OBSCURUM et déclassification', 'Relations avec le comité de supervision', 'Accords avec les autres agences fédérales'],
  },
  RES: {
    text: "La Division de Recherche étudie les aberrations une fois qu'elles sont identifiées : elle les décrit, les classe, définit les protocoles de confinement et conduit les expériences autorisées. Elle administre les laboratoires et les sites d'observation de l'Agence, et rédige l'essentiel des fiches d'entités et d'objets.",
    points: ['Classification des aberrations', 'Protocoles de confinement et d\'expérimentation', 'Laboratoires et sites d\'observation', 'Conseil scientifique auprès des autres divisions'],
  },
  OPS: {
    text: "La Division Opérationnelle intervient sur le terrain lorsqu'une aberration menace des civils ou doit être confinée. Elle regroupe les agents armés, les équipes d'intervention et les moyens logistiques de terrain : transport, sécurisation de périmètre, évacuation.",
    points: ['Interventions de confinement et de neutralisation', 'Sécurisation de périmètre et évacuation', 'Escorte des transferts d\'entités et d\'objets', 'Formation tactique des agents'],
  },
  DIA: {
    text: "La Division des Investigations et Acquisitions examine les signalements, enquête sur place et recueille les témoignages. Lorsqu'une aberration est confirmée, elle organise son acquisition : saisie d'un objet, capture ou localisation d'une entité, récupération de documents.",
    points: ['Traitement des signalements', 'Enquêtes de terrain et auditions de témoins', 'Acquisition d\'objets et d\'entités', 'Liaison avec les polices locales'],
  },
  DNP: {
    text: "La Division de Désinformation et Narration Publique veille à ce qu'aucune aberration n'entre dans la connaissance publique. Elle prépare les récits de couverture, entretient des contacts dans la presse et l'édition, discrédite les témoins trop insistants et fait disparaître les traces matérielles.",
    points: ['Récits de couverture', 'Relations avec la presse et l\'édition', 'Suivi des témoins civils', 'Effacement des traces'],
  },
  SAI: {
    text: "La Division de la Sécurité et des Affaires Internes protège l'Agence contre les fuites, les infiltrations et ses propres agents. Elle délivre et retire les habilitations, enquête sur le personnel, surveille les communications et conduit le contre-espionnage. Les autres divisions la consultent rarement de leur plein gré.",
    points: ['Habilitations et enquêtes de moralité', 'Contre-espionnage', 'Surveillance des communications internes', 'Enquêtes sur le personnel'],
  },
  ADM: {
    text: "La Division Administrative fait fonctionner l'Agence au quotidien : budget, achats, logistique, gestion du personnel, archives. Elle tient le registre ARCHIVUM et assure la conservation des dossiers papier. Son budget n'apparaît dans aucun document public.",
    points: ['Budget et achats', 'Gestion du personnel', 'Archives et registre ARCHIVUM', 'Logistique et bâtiments'],
  },
};

// ---------------------------------------------------------------------
//  Fiche personnelle des agents (« Mon dossier »), remplie par le MJ
//  [clé, libellé, texte long ?]
// ---------------------------------------------------------------------
export const DOSSIER_SECTIONS = [
  { title: 'État civil', fields: [
    ['naissance', 'Date de naissance'], ['lieu', 'Lieu de naissance'], ['nationalite', 'Nationalité'],
    ['situation', 'Situation familiale'], ['taille', 'Taille'], ['poids', 'Poids'],
    ['yeux', 'Yeux'], ['cheveux', 'Cheveux'], ['signes', 'Signes distinctifs', true],
  ] },
  { title: 'Parcours', fields: [
    ['carriere', 'Carrière antérieure', true], ['formation', 'Formation', true], ['specialites', 'Spécialités', true],
    ['langues', 'Langues parlées'], ['recrutement', "Recrutement par l'Agence", true],
  ] },
];
