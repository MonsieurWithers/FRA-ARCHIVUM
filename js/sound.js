// Sons du site : enregistrements (assets/sfx) avec, à défaut, des sons générés par le navigateur
let ctx = null;
let enabled = localStorage.getItem('fra-audio') !== 'off';

export function audioEnabled() { return enabled && ctx && ctx.state === 'running'; }

export function unlockAudio() {
  try {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    loadSamples();
  } catch { /* pas d'audio */ }
}

export function setAudio(on) {
  enabled = on;
  localStorage.setItem('fra-audio', on ? 'on' : 'off');
  if (on) unlockAudio();
}
export function isAudioOn() { return enabled; }

// Déverrouille l'audio au premier geste de l'utilisateur (exigence des navigateurs)
['pointerdown', 'keydown', 'touchstart'].forEach((ev) =>
  window.addEventListener(ev, () => { if (enabled) unlockAudio(); }, { once: false, passive: true }));

// ---------------------------------------------------------------------
//  Chaîne audio : filtre passe-bas + légère acoustique de pièce + compresseur,
//  pour un rendu « matériel » plutôt que synthétique.
// ---------------------------------------------------------------------
let bus = null;
let noiseBuf = null;
function out() {
  if (bus) return bus;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 5200; lp.Q.value = 0.4;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -20; comp.ratio.value = 4;
  // petite pièce : réponse impulsionnelle générée (0,25 s de bruit décroissant)
  const len = Math.floor(ctx.sampleRate * 0.25);
  const ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3); }
  const room = ctx.createConvolver(); room.buffer = ir;
  const wet = ctx.createGain(); wet.gain.value = 0.18;
  lp.connect(comp); lp.connect(room).connect(wet).connect(comp);
  comp.connect(ctx.destination);
  bus = lp;
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const nd = noiseBuf.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  return bus;
}

function tone({ freq = 440, type = 'sine', dur = 0.15, vol = 0.15, at = 0, slideTo = null, attack = 0.006, filter = null }) {
  if (!enabled || !ctx) return;
  const dest = out();
  const t0 = ctx.currentTime + at;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (slideTo) o.frequency.linearRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  let node = o.connect(g);
  if (filter) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = filter; node = node.connect(f); }
  node.connect(dest);
  o.start(t0); o.stop(t0 + dur + 0.02);
}

/** Bruit filtré bref : clics de clavier, relais, souffle radio */
function noise({ dur = 0.02, vol = 0.1, at = 0, type = 'bandpass', freq = 3000, q = 1 }) {
  if (!enabled || !ctx) return;
  const dest = out();
  const t0 = ctx.currentTime + at;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  src.playbackRate.value = 0.8 + Math.random() * 0.4;
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(f).connect(g).connect(dest);
  src.start(t0, Math.random() * 0.5); src.stop(t0 + dur + 0.02);
}

const rnd = (a, b) => a + Math.random() * (b - a);

// ---------------------------------------------------------------------
//  Échantillons (terminal : clavier mécanique, bip interne, écran cathodique…)
// ---------------------------------------------------------------------
const SAMPLE_NAMES = ['key1', 'key2', 'key3', 'key4', 'key5', 'key6', 'key_enter', 'beep', 'error', 'ok', 'incoming'];
const samples = {};
let loading = null;
function loadSamples() {
  if (loading || !ctx) return loading;
  loading = Promise.all(SAMPLE_NAMES.map(async (n) => {
    try {
      const r = await fetch(`assets/sfx/${n}.mp3`);
      if (r.ok) samples[n] = await ctx.decodeAudioData(await r.arrayBuffer());
    } catch { /* on garde le son généré */ }
  }));
  return loading;
}
const MP3_PAD = 0.026;   // silence ajouté en tête par l'encodeur mp3
function play(name, { vol = 1, rate = 1, loop = false, fadeIn = 0 } = {}) {
  if (!audioEnabled() || !samples[name]) return null;
  const src = ctx.createBufferSource(); src.buffer = samples[name]; src.playbackRate.value = rate;
  const g = ctx.createGain();
  if (fadeIn) { g.gain.setValueAtTime(0, ctx.currentTime); g.gain.linearRampToValueAtTime(vol, ctx.currentTime + fadeIn); } else g.gain.value = vol;
  if (loop) { src.loop = true; src.loopStart = MP3_PAD; src.loopEnd = src.buffer.duration - 0.03; }
  src.connect(g).connect(ctx.destination);
  src.start(0, MP3_PAD);
  return { src, g };
}

export const sfx = {
  // relais / balayage d'écran : à peine audible
  tick() { noise({ dur: 0.006, vol: 0.05, type: 'highpass', freq: 4000 }); },
  // frappe sur un clavier mécanique (enregistrement, une variante au hasard)
  key() {
    if (play(`key${1 + Math.floor(Math.random() * 6)}`, { vol: rnd(0.45, 0.65), rate: rnd(0.96, 1.05) })) return;
    noise({ dur: rnd(0.012, 0.02), vol: rnd(0.16, 0.24), freq: rnd(2200, 3600), q: 1.2 });
    tone({ freq: rnd(120, 170), dur: 0.03, vol: 0.05, attack: 0.002 });
  },
  keyEnter() { if (!play('key_enter', { vol: 0.7, rate: rnd(0.97, 1.02) })) this.key(); },
  // bip système discret
  beep() { if (!play('beep', { vol: 0.5 })) tone({ freq: 1000, dur: 0.07, vol: 0.06, filter: 2500 }); },
  // refus : bourdonnement grave et sec, comme un lecteur de badge
  error() {
    if (play('error', { vol: 0.55 })) return;
    tone({ freq: 110, type: 'square', dur: 0.32, vol: 0.07, filter: 700 });
    tone({ freq: 113, type: 'square', dur: 0.32, vol: 0.05, filter: 700 });
  },
  // validation : deux brèves impulsions de terminal
  success() {
    if (play('ok', { vol: 0.5 })) return;
    tone({ freq: 1320, dur: 0.06, vol: 0.06, filter: 3000 });
    tone({ freq: 1760, dur: 0.09, vol: 0.05, filter: 3000, at: 0.09 });
  },
  // notification (message, transmission)
  chime() {
    tone({ freq: 784, dur: 0.5, vol: 0.06 }); tone({ freq: 1568, dur: 0.3, vol: 0.015 });
    tone({ freq: 1175, dur: 0.7, vol: 0.05, at: 0.16 }); tone({ freq: 2350, dur: 0.35, vol: 0.012, at: 0.16 });
  },
  // transmission entrante : souffle radio puis tonalité de liaison
  incoming() {
    if (play('incoming', { vol: 0.55 })) return;
    noise({ dur: 0.18, vol: 0.06, freq: 1600, q: 0.7 });
    [0.22, 0.42].forEach((a) => tone({ freq: 1400, dur: 0.1, vol: 0.04, filter: 2200, at: a }));
  },
};

/** Bouton SON : ON/OFF dans la barre du haut */
export function bindAudioButton(btn) {
  const draw = () => { btn.textContent = `SON : ${enabled ? 'ON' : 'OFF'}`; btn.classList.toggle('on', enabled); };
  btn.addEventListener('click', () => { setAudio(!enabled); draw(); if (enabled) sfx.beep(); });
  draw();
}

/** Sirène en boucle. Retourne une fonction pour l'arrêter. */
export function siren(kind = 'siren') {
  if (!enabled || !ctx || kind === 'none') return () => {};
  let stopped = false;
  const loop = () => {
    if (stopped) return;
    if (kind === 'klaxon') {
      // avertisseur d'évacuation : deux tons graves filtrés
      tone({ freq: 196, type: 'square', dur: 0.7, vol: 0.06, filter: 900 });
      tone({ freq: 247, type: 'square', dur: 0.7, vol: 0.04, filter: 900 });
      setTimeout(loop, 1300);
    } else if (kind === 'pulse') {
      // alarme de sécurité : impulsions sèches
      [0, 0.25, 0.5].forEach((a) => tone({ freq: 880, type: 'triangle', dur: 0.14, vol: 0.05, filter: 2000, at: a }));
      setTimeout(loop, 1600);
    } else {
      // sirène d'installation : montée-descente lente
      tone({ freq: 440, slideTo: 760, type: 'triangle', dur: 1.4, vol: 0.07, attack: 0.15, filter: 1600 });
      tone({ freq: 760, slideTo: 440, type: 'triangle', dur: 1.4, vol: 0.07, attack: 0.05, filter: 1600, at: 1.4 });
      setTimeout(loop, 2800);
    }
  };
  loop();
  return () => { stopped = true; };
}
