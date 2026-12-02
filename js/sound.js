// Sons générés par le navigateur (aucun fichier nécessaire)
let ctx = null;
let enabled = localStorage.getItem('fra-audio') !== 'off';

export function audioEnabled() { return enabled && ctx && ctx.state === 'running'; }

export function unlockAudio() {
  try {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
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

function tone({ freq = 440, type = 'sine', dur = 0.15, vol = 0.15, at = 0, slideTo = null }) {
  if (!enabled || !ctx) return;
  const t0 = ctx.currentTime + at;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (slideTo) o.frequency.linearRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t0); o.stop(t0 + dur + 0.02);
}

export const sfx = {
  tick() { tone({ freq: 1800 + Math.random() * 400, type: 'square', dur: 0.02, vol: 0.025 }); },
  key() { tone({ freq: 900 + Math.random() * 300, type: 'square', dur: 0.03, vol: 0.04 }); },
  beep() { tone({ freq: 880, type: 'sine', dur: 0.12, vol: 0.12 }); },
  error() { tone({ freq: 180, type: 'sawtooth', dur: 0.25, vol: 0.12 }); tone({ freq: 140, type: 'sawtooth', dur: 0.3, vol: 0.1, at: 0.12 }); },
  success() { [523, 659, 784, 1046].forEach((f, i) => tone({ freq: f, type: 'triangle', dur: 0.18, vol: 0.12, at: i * 0.09 })); },
  chime() { tone({ freq: 660, type: 'sine', dur: 0.25, vol: 0.12 }); tone({ freq: 990, type: 'sine', dur: 0.35, vol: 0.1, at: 0.12 }); },
  incoming() { [0, 0.18, 0.36].forEach((a) => tone({ freq: 1200, type: 'square', dur: 0.08, vol: 0.06, at: a })); },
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
      tone({ freq: 220, type: 'sawtooth', dur: 0.55, vol: 0.12 });
      tone({ freq: 277, type: 'sawtooth', dur: 0.55, vol: 0.08 });
      setTimeout(loop, 1100);
    } else if (kind === 'pulse') {
      tone({ freq: 740, type: 'square', dur: 0.12, vol: 0.06 });
      tone({ freq: 740, type: 'square', dur: 0.12, vol: 0.06, at: 0.2 });
      setTimeout(loop, 1400);
    } else {
      tone({ freq: 520, slideTo: 980, type: 'sawtooth', dur: 0.9, vol: 0.08 });
      tone({ freq: 980, slideTo: 520, type: 'sawtooth', dur: 0.9, vol: 0.08, at: 0.9 });
      setTimeout(loop, 1800);
    }
  };
  loop();
  return () => { stopped = true; };
}
