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

// ---------------------------------------------------------------------
//  Abonnement côté joueur
// ---------------------------------------------------------------------
export async function setupPlayerEvents(profile) {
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
  pending.filter((e) => ['transmission', 'hack', 'decrypt'].includes(e.type)).forEach((e) => playEvent(e));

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
  ev = { ...ev, _preview: !!opts.preview };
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
  const builders = { transmission: buildTransmission, hack: buildHack, decrypt: buildDecrypt };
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
//  DÉCRYPTAGE
// ---------------------------------------------------------------------
const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const strip = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
const shiftText = (s, k) => strip(s).replace(/[a-z]/gi, (c) => {
  const up = c === c.toUpperCase();
  const i = (ALPHA.indexOf(c.toUpperCase()) + k + 26 * 10) % 26;
  return up ? ALPHA[i] : ALPHA[i].toLowerCase();
});

function buildDecrypt(ev, overlay, { respond, close }) {
  const p = ev.payload || {};
  const text = String(p.text || '');
  const mode = p.mode === 'puzzle' ? 'puzzle' : 'cinematic';
  const box = h(`
    <div class="ev-box">
      <div class="ev-head">⌬ ${esc(p.title || 'Décryptage en cours')}</div>
      <div class="ev-content"><div class="dec-text"></div><div class="dec-extra"></div></div>
      <div class="ev-foot"></div>
    </div>`);
  overlay.append(box);
  const out = box.querySelector('.dec-text');
  const extra = box.querySelector('.dec-extra');
  const foot = box.querySelector('.ev-foot');
  let timer = null;

  if (mode === 'cinematic') {
    const dur = Math.max(3, Number(p.duration || 12)) * 1000;
    const NOISE = '█▓▒░#%&@$*/\\<>01';
    const t0 = Date.now();
    const order = shuffle([...text.keys()].filter((i) => !/\s/.test(text[i])));
    const revealAt = new Map(order.map((idx, n) => [idx, (n / order.length) * dur]));
    const btn = h('<button class="btn primary" disabled>Fermer</button>');
    foot.append(btn);
    timer = setInterval(() => {
      const el = Date.now() - t0;
      out.innerHTML = [...text].map((c, i) => {
        if (/\s/.test(c)) return c;
        return el >= revealAt.get(i) ? esc(c) : `<span class="s">${esc(NOISE[Math.floor(Math.random() * NOISE.length)])}</span>`;
      }).join('');
      if (Math.random() < 0.3) sfx.tick();
      if (el >= dur) {
        clearInterval(timer); out.textContent = text; sfx.success();
        btn.disabled = false;
      }
    }, 60);
    btn.onclick = async () => { btn.disabled = true; await respond(true, { mode }); close(); };
    return () => clearInterval(timer);
  }

  // Mode puzzle : chiffre de César, trouver le bon décalage
  const key = Number(p.shift) > 0 ? Number(p.shift) % 26 : 1 + Math.floor(Math.random() * 25);
  const cipher = shiftText(text, key);
  let offset = 0;
  let attempts = Number(p.attempts || 3);
  extra.innerHTML = `
    <div class="dec-dial">
      <button class="btn" data-d="-1">◄</button>
      <div><div class="label" style="text-align:center">Clé</div><div class="val">00</div></div>
      <button class="btn" data-d="1">►</button>
    </div>
    <div class="dec-alpha"></div>
    ${p.hint ? `<div class="dec-hint">Indice : ${esc(p.hint)}</div>` : ''}
    <div class="dec-hint" data-att></div>`;
  const val = extra.querySelector('.val');
  const alpha = extra.querySelector('.dec-alpha');
  const att = extra.querySelector('[data-att]');
  const draw = () => {
    out.textContent = shiftText(cipher, -offset);
    val.textContent = String(offset).padStart(2, '0');
    alpha.innerHTML = [...ALPHA].map((c, i) => `${c}→<b>${ALPHA[(i - offset + 26) % 26]}</b>`).join(' ');
    att.textContent = `Validations restantes : ${attempts}`;
  };
  draw();
  const move = (d) => { offset = (offset + d + 26) % 26; sfx.key(); draw(); };
  extra.querySelectorAll('[data-d]').forEach((b) => b.addEventListener('click', () => move(+b.dataset.d)));
  const onKey = (e) => { if (e.key === 'ArrowLeft') move(-1); if (e.key === 'ArrowRight') move(1); };
  window.addEventListener('keydown', onKey);

  const validate = h('<button class="btn primary">Valider la clé</button>');
  const quit = h('<button class="btn ghost">Abandonner</button>');
  foot.append(quit, validate);
  const finish = async (success) => {
    window.removeEventListener('keydown', onKey);
    extra.innerHTML = `<div class="hack-result" style="color:${success ? 'var(--green)' : 'var(--red2)'}">${success ? 'DÉCRYPTAGE RÉUSSI' : 'SÉQUENCE CORROMPUE'}</div>
      ${success && p.success_message ? `<div style="text-align:center">${esc(p.success_message)}</div>` : ''}`;
    if (success) out.textContent = text; else out.textContent = cipher;
    success ? sfx.success() : sfx.error();
    foot.innerHTML = '';
    const c = h('<button class="btn primary">Fermer</button>');
    foot.append(c);
    await respond(success, { mode, key, attempts_left: attempts });
    c.onclick = () => close();
  };
  validate.onclick = () => {
    if (offset === key) return finish(true);
    attempts--; sfx.error();
    toast('Clé incorrecte.', 'error', 2000);
    if (attempts <= 0) return finish(false);
    draw();
  };
  quit.onclick = () => (ev._preview ? close() : finish(false));
  return () => window.removeEventListener('keydown', onKey);
}
