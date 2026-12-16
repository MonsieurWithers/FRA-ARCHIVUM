// Événements en direct affichés chez les joueurs (et en aperçu chez le MJ)
import { sb, h, esc, toast, fmtDate } from './core.js';
import { sfx, siren } from './sound.js';

const queue = [];          // événements interactifs en attente
let current = null;        // { ev, el, close }
let alertState = null;     // { ev, el, stop }
const shown = new Set();   // ids déjà affichés pendant cette session
const DISMISSED_KEY = 'fra-dismissed';
const dismissed = new Set(JSON.parse(sessionStorage.getItem(DISMISSED_KEY) || '[]'));
const remember = (id) => { dismissed.add(id); sessionStorage.setItem(DISMISSED_KEY, JSON.stringify([...dismissed])); };

let respondFn = async () => {};
let me = null;

// ---------------------------------------------------------------------
//  Abonnement côté joueur
// ---------------------------------------------------------------------
export async function setupPlayerEvents(profile) {
  me = profile;
  respondFn = async (ev, success, data = {}) => {
    const { error } = await sb.rpc('respond_event', { p_event: ev.id, p_success: success, p_data: data });
    if (error) console.warn(error);
  };

  // Événements en cours au moment de la connexion
  const since = new Date(Date.now() - 12 * 3600 * 1000).toISOString();
  const [{ data: evs }, { data: resps }] = await Promise.all([
    sb.from('events').select('*').eq('active', true).gte('created_at', since).order('created_at'),
    sb.from('event_responses').select('event_id').eq('user_id', profile.id),
  ]);
  const answered = new Set((resps || []).map((r) => r.event_id));
  const pending = (evs || []).filter((e) => !answered.has(e.id) && !dismissed.has(e.id));
  const lastAlert = [...pending].reverse().find((e) => e.type === 'alert' && !alertExpired(e));
  if (lastAlert) playEvent(lastAlert);
  pending.filter((e) => ['transmission', 'hack', 'coop'].includes(e.type)).forEach((e) => playEvent(e));

  sb.channel('fra-events-' + profile.id)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'events' }, ({ eventType, new: n, old: o }) => {
      if (eventType === 'INSERT' && n.active) playEvent(n);
      if (eventType === 'UPDATE' && !n.active) closeEvent(n.id);
      if (eventType === 'DELETE') closeEvent(o.id);
    })
    .subscribe();
}

function alertExpired(ev) {
  const d = Number(ev.payload?.duration || 0);
  return d > 0 && Date.now() - new Date(ev.created_at).getTime() > d * 1000;
}

// ---------------------------------------------------------------------
//  Affichage
// ---------------------------------------------------------------------
/** Joue un événement. opts.preview = aperçu MJ (aucune réponse envoyée). */
export function playEvent(ev, opts = {}) {
  if (!opts.preview) {
    if (shown.has(ev.id)) return;
    shown.add(ev.id);
  }
  ev = { ...ev, _preview: !!opts.preview, _role: opts.role };
  // piratage coopératif : seuls les participants désignés le reçoivent
  if (ev.type === 'coop' && !ev._preview && me && !(ev.payload?.participants || []).includes(me.id)) return;
  switch (ev.type) {
    case 'notice': sfx.chime(); toast(ev.payload?.message || 'Notification', 'info', 7000); break;
    case 'alert': showAlert(ev); break;
    default: queue.push(ev); next();
  }
}

export function closeEvent(id) {
  if (alertState?.ev.id === id) hideAlert();
  if (current?.ev.id === id) { current.close(true); }
  const i = queue.findIndex((e) => e.id === id);
  if (i >= 0) queue.splice(i, 1);
}

function next() {
  if (current || !queue.length) return;
  const ev = queue.shift();
  const builders = { transmission: buildTransmission, hack: buildHack, coop: buildCoop };
  const build = builders[ev.type];
  if (!build) return next();
  const overlay = h('<div class="ev-overlay"></div>');
  document.body.append(overlay);
  let cleanup = () => {};
  const close = (silent = false) => {
    cleanup();
    overlay.remove();
    if (!silent) remember(ev.id);
    current = null;
    setTimeout(next, 300);
  };
  current = { ev, el: overlay, close };
  cleanup = build(ev, overlay, {
    respond: async (success, data) => { if (!ev._preview) await respondFn(ev, success, data); },
    close,
  }) || (() => {});
}

// ---------------------------------------------------------------------
//  ALERTE PLEIN ÉCRAN
// ---------------------------------------------------------------------
const COLORS = { red: '#e0453a', amber: '#f0a020', blue: '#3d8bff' };

function showAlert(ev) {
  hideAlert();
  const p = ev.payload || {};
  const color = COLORS[p.color] ? p.color : 'red';
  const el = h(`
    <div class="ev-overlay alert-overlay ${color}" style="--ac:${COLORS[color]}">
      <div class="alert-frame"></div>
      <div class="alert-stripes top"></div><div class="alert-stripes bottom"></div>
      <div class="alert-core">
        <div class="a-kicker">${esc(p.kicker || 'ALERTE · FEDERAL RESEARCH AGENCY')}</div>
        <div class="a-title">${esc(p.title || 'ALERTE')}</div>
        ${p.message ? `<div class="a-msg">${esc(p.message)}</div>` : ''}
        <div class="a-time">${fmtDate(ev.created_at || Date.now(), true)} · PROTOCOLE EN COURS</div>
        ${p.dismissible || ev._preview ? '<button class="btn ghost">Accuser réception</button>' : ''}
      </div>
    </div>`);
  document.body.append(el);
  const stop = siren(p.sound || 'siren');
  alertState = { ev, el, stop };
  el.querySelector('button')?.addEventListener('click', () => { remember(ev.id); hideAlert(); });
  const d = Number(p.duration || 0);
  if (d > 0) {
    const remaining = d * 1000 - (Date.now() - new Date(ev.created_at || Date.now()).getTime());
    setTimeout(() => { if (alertState?.ev.id === ev.id) hideAlert(); }, Math.max(1000, remaining));
  }
}

function hideAlert() {
  if (!alertState) return;
  alertState.stop();
  alertState.el.remove();
  alertState = null;
}

// ---------------------------------------------------------------------
//  TRANSMISSION ENTRANTE
// ---------------------------------------------------------------------
function buildTransmission(ev, overlay, { respond, close }) {
  const p = ev.payload || {};
  const media = p.media_url ? ({
    image: `<img src="${esc(p.media_url)}" alt="">`,
    video: `<video src="${esc(p.media_url)}" controls autoplay playsinline></video>`,
    audio: `<audio src="${esc(p.media_url)}" controls autoplay></audio>`,
    pdf: `<iframe src="${esc(p.media_url)}" style="width:100%;height:60vh;border:0;background:#ddd"></iframe>`,
  }[p.media_kind] || `<a href="${esc(p.media_url)}" target="_blank" rel="noopener">Ouvrir la pièce jointe ↗</a>`) : '';
  const box = h(`
    <div class="ev-box">
      <div class="tx-signal"></div>
      <div class="ev-head">◉ Transmission entrante ${p.priority ? `<span class="tag red">${esc(p.priority)}</span>` : ''}</div>
      <div class="ev-content">
        <div class="tx-from">DE : ${esc(p.from || 'INCONNU')} · ${fmtDate(ev.created_at || Date.now(), true)}</div>
        <h2 class="tx-subject">${esc(p.subject || '')}</h2>
        <div class="tx-text"></div>
        <div class="tx-media hidden">${media}</div>
      </div>
      <div class="ev-foot"><button class="btn primary" disabled>Accuser réception</button></div>
    </div>`);
  overlay.append(box);
  sfx.incoming();
  const txt = box.querySelector('.tx-text');
  const btn = box.querySelector('button');
  const full = String(p.message || '');
  let i = 0, timer;
  const finish = () => {
    clearInterval(timer);
    txt.textContent = full;
    if (media) box.querySelector('.tx-media').classList.remove('hidden');
    btn.disabled = false;
  };
  setTimeout(() => {
    timer = setInterval(() => {
      i += Math.max(1, Math.round(full.length / 400));
      txt.textContent = full.slice(0, i);
      if (i % 3 === 0) sfx.tick();
      if (i >= full.length) finish();
    }, 28);
  }, 500);
  box.querySelector('.ev-content').addEventListener('click', () => { if (btn.disabled) finish(); });
  btn.addEventListener('click', async () => { btn.disabled = true; await respond(true, { ack: true }); close(); });
  return () => clearInterval(timer);
}

// ---------------------------------------------------------------------
//  PIRATAGE (terminal façon Fallout)
// ---------------------------------------------------------------------
const WORD_POOL = (`AGENT BRUME CRANE DOGME ECHOS FORME GIVRE MYTHE NOYAU OMBRE PIEGE RUNES SABLE TERRE USINE VOILE ZONES ARCHE CABLE DEMON FIOLE GARDE HERSE INDEX LUEUR MASSE NUAGE ORDRE PORTE SIGNE TRACE VERRE CODES SONDE VIRUS
ABYSSE BUNKER CENDRE CODAGE DELIRE ENTITE FAILLE GLYPHE LAMBDA MIROIR OBJETS PRISME QUARTZ RITUEL SCEAUX SECRET SIGNAL SONDES TUNNEL VOILES ZENITH ALERTE ARCANE CRYPTE GARDES HORDES MORGUE ORACLE SILICE TOXINE VORTEX ISOLER SOMMET
ANOMALE ARCHIVE CAVERNE CONTENU DOSSIER ECLIPSE FRAGILE HABITAT INCONNU MEMOIRE OBSCURE PROJETS RELIQUE SPECTRE SURFACE VECTEUR VESTIGE CRYPTES CHIMERE DEMENCE ENIGMES FANTOME HYBRIDE LUMIERE MESSAGE PORTAIL RESEAUX SILENCE TENEBRE VISIONS
ANOMALIE ARTEFACT CERCUEIL CHIFFRES GRIMOIRE INCENDIE MALEFICE MUTATION NOCTURNE TERMINAL PARANOIA SYMBOLES CONFINER BRISURES ETRANGER INFERNAL PROPHETE ROTATION SECTEURS SPECIMEN SURVIVRE TENEBRES VIGILANT ESCOUADE DOCUMENT INSTABLE MURMURES SPECTRES`).split(/\s+/);

export const HACK_PRESETS = {
  facile:    { length: 5, words: 8,  attempts: 5 },
  normal:    { length: 6, words: 11, attempts: 4 },
  difficile: { length: 7, words: 13, attempts: 4 },
  expert:    { length: 8, words: 15, attempts: 3 },
};

const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const likeness = (a, b) => [...a].reduce((n, c, i) => n + (c === b[i] ? 1 : 0), 0);

function buildHack(ev, overlay, { respond, close }) {
  const p = ev.payload || {};
  const preset = HACK_PRESETS[p.difficulty] || HACK_PRESETS.normal;
  const L = Number(p.length || preset.length);
  const nWords = Number(p.words || preset.words);
  let tries = Number(p.attempts || preset.attempts);
  const maxTries = tries;
  const timeLimit = Number(p.time_limit || 0);

  // Choix des mots : la réponse + des leurres, si possible avec des lettres communes
  const pool = shuffle(WORD_POOL.filter((w) => w.length === L));
  const answer = pool[0];
  const others = pool.slice(1).sort((a, b) => likeness(b, answer) - likeness(a, answer) + (Math.random() - 0.5) * 2);
  const words = shuffle([answer, ...others.slice(0, nWords - 1)]);

  // Mémoire : 2 colonnes × 16 lignes × 12 caractères, mots placés dans une ligne
  const COLS = 2, ROWS = 16, W = 12;
  const JUNK = '!@#$%^&*-_=+|;:\'",.?/\\`~';
  const lines = Array.from({ length: COLS * ROWS }, () => Array.from({ length: W }, () => JUNK[Math.floor(Math.random() * JUNK.length)]));
  const lineSlots = shuffle([...lines.keys()]).slice(0, words.length);
  const placed = []; // {line, start, word}
  words.forEach((w, i) => {
    const li = lineSlots[i];
    const start = Math.floor(Math.random() * (W - L + 1));
    placed.push({ line: li, start, word: w, dud: false });
  });
  // Paires de crochets (bonus) sur les lignes sans mot
  const pairs = ['()', '[]', '{}', '<>'];
  const bonusLines = shuffle([...lines.keys()].filter((l) => !lineSlots.includes(l))).slice(0, 4);
  const bonuses = bonusLines.map((li) => {
    const pr = pairs[Math.floor(Math.random() * pairs.length)];
    const len = 2 + Math.floor(Math.random() * 5);
    const start = Math.floor(Math.random() * (W - len));
    lines[li][start] = pr[0]; lines[li][start + len - 1] = pr[1];
    return { line: li, start, len, used: false };
  });

  const baseAddr = 0xF000 + Math.floor(Math.random() * 0x800) * 16;
  const renderLine = (li) => {
    const pw = placed.find((x) => x.line === li);
    const bn = bonuses.find((x) => x.line === li && !x.used);
    let out = '';
    for (let c = 0; c < W; c++) {
      if (pw && c === pw.start) {
        const idx = placed.indexOf(pw);
        out += pw.dud
          ? `<span class="w dud">${'.'.repeat(L)}</span>`
          : `<span class="w" data-w="${idx}">${pw.word}</span>`;
        c += L - 1; continue;
      }
      if (bn && c === bn.start) {
        const s = lines[li].slice(c, c + bn.len).join('');
        out += `<span class="br" data-b="${bonuses.indexOf(bn)}">${esc(s)}</span>`;
        c += bn.len - 1; continue;
      }
      out += esc(lines[li][c]);
    }
    return `<span class="addr">0x${(baseAddr + li * W).toString(16).toUpperCase()}</span>${out}`;
  };

  const box = h(`
    <div class="ev-box hack" style="max-width:920px">
      <div class="ev-head">▣ ${esc(p.title || 'Intrusion système')} <span class="hack-timer"></span></div>
      <div class="ev-content">
        <div class="hack-info">
          PROTOCOLE D'INTRUSION ARCHIVUM v4.2 — CIBLE : ${esc(p.target_name || 'SERVEUR NON IDENTIFIÉ')}<br>
          SAISIR LE MOT DE PASSE<br>
          <span class="hack-tries-l">TENTATIVES RESTANTES : </span><span class="hack-tries"></span>
        </div>
        <div class="hack-grid">
          <div class="hack-col" data-col="0"></div>
          <div class="hack-col" data-col="1"></div>
          <div class="hack-log"></div>
        </div>
      </div>
      <div class="ev-foot"><button class="btn sm ghost" data-abort style="border-color:#0f3a1b;color:#3dff7a">Déconnexion</button></div>
    </div>`);
  overlay.append(box);

  const log = box.querySelector('.hack-log');
  const addLog = (t) => { log.append(h(`<div>&gt;${esc(t)}</div>`)); while (log.children.length > 18) log.firstChild.remove(); };
  const drawTries = () => { box.querySelector('.hack-tries').textContent = '■ '.repeat(tries) + '□ '.repeat(Math.max(0, maxTries - tries)); };
  const draw = () => {
    [0, 1].forEach((col) => {
      box.querySelector(`[data-col="${col}"]`).innerHTML =
        Array.from({ length: ROWS }, (_, r) => renderLine(col * ROWS + r)).join('\n');
    });
    drawTries();
  };
  draw();

  let over = false, timer = null;
  const started = Date.now();
  const end = async (success) => {
    over = true; clearInterval(timer);
    success ? sfx.success() : sfx.error();
    const content = box.querySelector('.ev-content');
    content.innerHTML = `
      <div class="hack-result">${success ? 'ACCÈS AUTORISÉ' : 'TERMINAL VERROUILLÉ'}</div>
      <div style="text-align:center;white-space:pre-wrap">${esc(success ? (p.success_message || 'Connexion établie.') : (p.fail_message || 'Contactez un administrateur.'))}</div>
      ${success && p.reward_document && !ev._preview ? '<div style="text-align:center;margin-top:14px">&gt; Accès dérogatoire accordé. Consultez l\'index des archives.</div>' : ''}`;
    const btn = box.querySelector('[data-abort]');
    btn.textContent = 'Fermer';
    await respond(success, { word: answer, attempts_used: maxTries - tries, seconds: Math.round((Date.now() - started) / 1000) });
    btn.onclick = () => close();
  };

  box.addEventListener('click', (e) => {
    if (over) return;
    const w = e.target.closest('.w:not(.dud)');
    const b = e.target.closest('.br');
    if (w) {
      const pw = placed[+w.dataset.w];
      addLog(pw.word);
      if (pw.word === answer) { addLog('Mot de passe accepté.'); return end(true); }
      tries--; sfx.error();
      addLog('Entrée refusée.');
      addLog(`Correspondance=${likeness(pw.word, answer)}`);
      pw.dud = true; draw();
      if (tries <= 0) { addLog('Verrouillage en cours…'); setTimeout(() => end(false), 900); }
    } else if (b) {
      const bn = bonuses[+b.dataset.b];
      bn.used = true; sfx.beep();
      addLog(lines[bn.line].slice(bn.start, bn.start + bn.len).join(''));
      const duds = placed.filter((x) => !x.dud && x.word !== answer);
      if (Math.random() < 0.3 && tries < maxTries) { tries = maxTries; addLog('Tentatives réinitialisées.'); }
      else if (duds.length) { duds[Math.floor(Math.random() * duds.length)].dud = true; addLog('Leurre supprimé.'); }
      else addLog('Aucun effet.');
      draw();
    }
  });
  box.addEventListener('mouseover', (e) => { if (e.target.closest('.w:not(.dud)')) sfx.key(); });

  if (timeLimit > 0) {
    const tEl = box.querySelector('.hack-timer');
    const tick = () => {
      const left = Math.max(0, timeLimit - Math.floor((Date.now() - started) / 1000));
      tEl.textContent = `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;
      tEl.classList.toggle('low', left <= 15);
      if (left <= 0 && !over) { addLog('Délai dépassé.'); end(false); }
    };
    tick(); timer = setInterval(tick, 500);
  }

  box.querySelector('[data-abort]').onclick = () => {
    if (over) return close();
    if (ev._preview) return close();
    end(false);
  };
  return () => clearInterval(timer);
}

// ---------------------------------------------------------------------
//  PIRATAGE COOPÉRATIF (opérateur + analystes, informations partagées)
// ---------------------------------------------------------------------
// Tous les joueurs génèrent la même énigme à partir de la graine envoyée par le MJ.
// La progression est synchronisée par un canal de diffusion temps réel.

/** Générateur pseudo-aléatoire reproductible */
function seeded(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const shuffleR = (arr, r) => { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; };

// 16 symboles faciles à décrire à l'oral : 4 formes x 4 marques
const SHAPES = ['cercle', 'triangle', 'carré', 'losange'];
const MARKS = ['vide', 'point', 'croix', 'deux traits'];
export const GLYPH_COUNT = 16;
export function glyphName(i) { return `${SHAPES[i % 4]} ${MARKS[Math.floor(i / 4) % 4]}`; }
export function glyphSvg(i, size = 48) {
  const shape = i % 4, mark = Math.floor(i / 4) % 4;
  const shp = [
    '<circle cx="24" cy="24" r="17"/>',
    '<path d="M24 6 L42 38 L6 38 Z"/>',
    '<rect x="8" y="8" width="32" height="32"/>',
    '<path d="M24 4 L44 24 L24 44 L4 24 Z"/>',
  ][shape];
  const cy = shape === 1 ? 28 : 24;
  const mk = [
    '',
    `<circle cx="24" cy="${cy}" r="3.6" fill="currentColor" stroke="none"/>`,
    `<path d="M24 ${cy - 7}V${cy + 7}M17 ${cy}H31"/>`,
    `<path d="M16 ${cy - 3.5}H32M16 ${cy + 3.5}H32"/>`,
  ][mark];
  return `<svg class="glyph" viewBox="0 0 48 48" width="${size}" height="${size}" aria-label="${glyphName(i)}"><g fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round">${shp}${mk}</g></svg>`;
}

const KEYS = ['K-2', 'K-7', 'M-4', 'R-9', 'S-1', 'T-5', 'V-3', 'X-8', 'Z-6', 'B-1'];

/** Énigme complète, identique sur tous les écrans */
export function coopPuzzle(p) {
  const r = seeded(Number(p.seed) || 1);
  const L = Math.max(3, Math.min(6, Number(p.symbols) || 4));
  const nLayers = Math.max(1, Math.min(5, Number(p.layers) || 3));
  const keys = shuffleR(KEYS.slice(), r).slice(0, Math.max(6, nLayers + 3));
  const tables = keys.map((key) => ({ key, map: Array.from({ length: GLYPH_COUNT }, () => Math.floor(r() * 10)) }));
  const used = shuffleR(tables.slice(), r).slice(0, nLayers);
  const layers = used.map((t) => {
    const seq = Array.from({ length: L }, () => Math.floor(r() * GLYPH_COUNT));
    return { key: t.key, seq, answer: seq.map((g) => t.map[g]).join('') };
  });
  return { tables, layers, L };
}

function buildCoop(ev, overlay, { respond, close }) {
  const p = ev.payload || {};
  const puz = coopPuzzle(p);
  const parts = (p.participants && p.participants.length) ? p.participants : ['apercu'];
  const names = p.names || {};
  const nm = (id) => names[id] || 'Agent';
  const operator = p.operator || parts[0];
  const role = ev._role || (me && me.id === operator ? 'operator' : 'analyst');
  const analysts = parts.filter((id) => id !== operator);
  const solo = !ev._preview && analysts.length === 0; // un seul participant : il a tout
  const myIdx = Math.max(0, analysts.indexOf(me?.id));
  const myTables = (role === 'analyst' || solo)
    ? puz.tables.filter((_, i) => solo || analysts.length <= 1 || i % analysts.length === myIdx)
    : [];
  const limit = Math.max(30, Number(p.time_limit) || 180);
  const pen = Math.max(0, Number(p.penalty) || 15);
  const t0 = ev._preview ? Date.now() : new Date(ev.created_at).getTime();
  const st = { layer: 0, penalty: 0, errors: 0, over: false, buf: '' };

  // ---------- Canal temps réel ----------
  let ch = null;
  const send = (m) => { if (ch) ch.send({ type: 'broadcast', event: 'act', payload: { ...m, from: me?.id } }); };
  if (!ev._preview) {
    ch = sb.channel(`coop-${ev.id}`, { config: { broadcast: { self: false } } });
    ch.on('broadcast', { event: 'act' }, ({ payload: m }) => onMsg(m))
      .subscribe((s) => { if (s === 'SUBSCRIBED') send({ t: 'sync?' }); });
  }

  // ---------- Interface ----------
  const box = h(`
    <div class="ev-box coop" style="max-width:${role === 'operator' && !solo ? 760 : 980}px">
      <div class="ev-head">▣ ${esc(p.title || 'Intrusion coordonnée')} · ${role === 'operator' ? 'TERMINAL OPÉRATEUR' : 'TERMINAL ANALYSTE'}<span class="hack-timer" data-timer></span></div>
      <div class="ev-content">
        <div class="coop-top">
          <div>CIBLE : ${esc(p.target_name || 'SERVEUR NON IDENTIFIÉ')}</div>
          <div class="coop-progress" data-progress></div>
        </div>
        <div data-main></div>
        <div class="coop-log" data-log></div>
      </div>
      <div class="ev-foot"><span class="coop-team">${role === 'operator'
        ? (analysts.length ? `Analystes : ${analysts.map((id) => esc(nm(id))).join(', ')}` : (ev._preview ? 'Aperçu MJ' : 'Mode solo'))
        : `Opérateur : ${esc(nm(operator))}`}</span><button class="btn sm ghost" data-quit>Quitter</button></div>
    </div>`);
  overlay.append(box);
  const $m = box.querySelector('[data-main]');
  const logEl = box.querySelector('[data-log]');
  const addLog = (t) => { logEl.prepend(h(`<div>&gt; ${esc(t)}</div>`)); while (logEl.children.length > 6) logEl.lastChild.remove(); };

  const drawProgress = () => {
    box.querySelector('[data-progress]').innerHTML = puz.layers.map((_, i) =>
      `<span class="${i < st.layer ? 'ok' : i === st.layer ? 'cur' : ''}">COUCHE ${i + 1}</span>`).join('');
  };

  const tablesHtml = (list) => `<div class="coop-tables">${list.map((t) => `
    <div class="coop-table"><div class="k">TABLE ${esc(t.key)}</div>
      <div class="rows">${t.map.map((d, g) => `<div class="r">${glyphSvg(g, 26)}<b>${d}</b></div>`).join('')}</div>
    </div>`).join('')}</div>`;

  function drawOperator() {
    const L = puz.layers[st.layer];
    if (!L) return;
    $m.innerHTML = `
      <div class="coop-layer">COUCHE ${st.layer + 1}/${puz.layers.length} · CLÉ DE SESSION : <b>${esc(L.key)}</b></div>
      <div class="coop-glyphs">${L.seq.map((g, i) => `<div class="g">${glyphSvg(g, 58)}<span>${i + 1}</span></div>`).join('')}</div>
      <div class="coop-slots">${Array.from({ length: puz.L }, (_, i) => `<span>${st.buf[i] ?? ''}</span>`).join('')}</div>
      <div class="coop-pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9, '⌫', 0, '⏎'].map((k) =>
        `<button type="button" data-k="${k}" class="${k === '⏎' ? 'go' : ''}">${k === '⏎' ? 'TRANSMETTRE' : k}</button>`).join('')}</div>
      <p class="coop-hint">${solo ? 'Mode solo : les tables sont ci-dessous.' : 'Les analystes détiennent les tables de chiffrement. Donnez-leur la clé de session et décrivez les symboles dans l\'ordre.'}</p>
      ${solo || ev._preview ? `<details class="coop-peek" ${solo ? 'open' : ''}><summary>${solo ? 'Tables de chiffrement' : 'Tables (visible en aperçu MJ uniquement)'}</summary>${tablesHtml(puz.tables)}</details>` : ''}`;
  }
  function drawAnalyst() {
    $m.innerHTML = `
      <p class="coop-hint" style="margin-top:0">L'opérateur <b>${esc(nm(operator))}</b> voit les symboles et la clé de session. Vous détenez ${myTables.length} table(s) de chiffrement : trouvez la bonne, puis dictez-lui les chiffres.</p>
      ${tablesHtml(ev._preview && !myTables.length ? puz.tables.slice(0, 3) : myTables)}`;
  }
  const draw = () => { drawProgress(); if (role === 'operator') drawOperator(); else if (!$m.children.length) drawAnalyst(); };

  // ---------- Règles ----------
  function solveLayer() {
    const n = st.layer;
    st.layer++; st.buf = '';
    addLog(`Couche ${n + 1} franchie.`); sfx.success();
    send({ t: 'solve', layer: n });
    if (st.layer >= puz.layers.length) { send({ t: 'done' }); return finish(true); }
    draw();
  }
  function reject() {
    st.penalty += pen; st.errors++; st.buf = '';
    addLog(`Code rejeté — pénalité de ${pen} s.`); sfx.error();
    box.classList.add('shake'); setTimeout(() => box.classList.remove('shake'), 400);
    send({ t: 'err', layer: st.layer, penalty: st.penalty, errors: st.errors });
    draw();
  }
  function onMsg(m) {
    if (st.over || !m) return;
    if (m.t === 'solve' && m.layer >= st.layer) {
      st.layer = m.layer + 1; addLog(`Couche ${m.layer + 1} franchie.`); sfx.success();
      if (st.layer >= puz.layers.length) return finish(true);
      draw();
    } else if (m.t === 'err') {
      st.penalty = Math.max(st.penalty + pen, m.penalty || 0); st.errors = Math.max(st.errors + 1, m.errors || 0);
      addLog(`Code rejeté par le serveur — pénalité de ${pen} s.`); sfx.error();
      box.classList.add('shake'); setTimeout(() => box.classList.remove('shake'), 400);
    } else if (m.t === 'sync?' && role === 'operator') {
      send({ t: 'state', layer: st.layer, penalty: st.penalty, errors: st.errors });
    } else if (m.t === 'state') {
      if (m.layer > st.layer) st.layer = m.layer;
      if (m.penalty > st.penalty) { st.penalty = m.penalty; st.errors = m.errors; }
      draw();
    } else if (m.t === 'done') finish(true);
    else if (m.t === 'fail') finish(false);
  }

  box.addEventListener('click', (e) => {
    const k = e.target.closest('[data-k]'); if (!k || st.over || role !== 'operator') return;
    press(k.dataset.k);
  });
  const press = (k) => {
    if (k === '⌫') st.buf = st.buf.slice(0, -1);
    else if (k === '⏎') {
      if (st.buf.length < puz.L) { addLog('Code incomplet.'); return; }
      return st.buf === puz.layers[st.layer].answer ? solveLayer() : reject();
    } else if (st.buf.length < puz.L) { st.buf += k; sfx.key(); }
    drawOperator();
  };
  const onKey = (e) => {
    if (st.over || role !== 'operator') return;
    if (/^[0-9]$/.test(e.key)) press(e.key);
    else if (e.key === 'Backspace') press('⌫');
    else if (e.key === 'Enter') press('⏎');
  };
  window.addEventListener('keydown', onKey);

  // ---------- Chrono ----------
  const tEl = box.querySelector('[data-timer]');
  const tick = () => {
    if (st.over) return;
    const left = Math.max(0, Math.ceil(limit - (Date.now() - t0) / 1000 - st.penalty));
    tEl.textContent = `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;
    tEl.classList.toggle('low', left <= 20);
    if (left <= 0) { send({ t: 'fail' }); finish(false); }
  };
  const timer = setInterval(tick, 250);

  async function finish(success) {
    if (st.over) return;
    st.over = true; clearInterval(timer); tick();
    window.removeEventListener('keydown', onKey);
    if (success) { st.layer = puz.layers.length; drawProgress(); }
    success ? sfx.success() : sfx.error();
    $m.innerHTML = `
      <div class="hack-result" style="color:${success ? '#7fe0a6' : '#ff7a6e'}">${success ? 'ACCÈS AUTORISÉ' : 'INTRUSION DÉTECTÉE'}</div>
      <div style="text-align:center;white-space:pre-wrap">${esc(success ? (p.success_message || 'Toutes les couches de sécurité ont été franchies.') : (p.fail_message || 'Le serveur a coupé la liaison.'))}</div>
      ${success && p.reward_document && !ev._preview ? '<div style="text-align:center;margin-top:12px">&gt; Accès dérogatoire accordé. Consultez les archives.</div>' : ''}`;
    const q = box.querySelector('[data-quit]'); q.textContent = 'Fermer'; q.onclick = () => close();
    await respond(success, { role, errors: st.errors, layers: st.layer, seconds: Math.round((Date.now() - t0) / 1000) });
    setTimeout(() => { if (ch) sb.removeChannel(ch); }, 4000);
  }

  box.querySelector('[data-quit]').onclick = () => {
    if (st.over || ev._preview) return close();
    if (confirm('Quitter le terminal ? L\'équipe continuera sans vous.')) close();
  };

  draw(); tick();
  if (role === 'analyst') addLog('En attente des instructions de l\'opérateur.');
  return () => { clearInterval(timer); window.removeEventListener('keydown', onKey); if (ch && !st.over) sb.removeChannel(ch); };
}
