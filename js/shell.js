// Barre système (haut) et barre d'état (bas) de l'intranet
import { $, esc, level } from './core.js';

export function startShell(profile) {
  let hsh = 0;
  for (const c of profile.id) hsh = (hsh * 31 + c.charCodeAt(0)) >>> 0;
  const ws = `WS-${hsh % 9000 + 1000}`;
  const session = Math.random().toString(16).slice(2, 10).toUpperCase();
  const start = new Date();

  drawWho(profile);
  $('#sbLeft').innerHTML = '<span class="led"></span>FRA-NET · liaison chiffrée';
  $('#sbMid').textContent = `Poste ${ws} · Session ${session} · ouverte à ${start.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
  const tick = () => {
    const d = new Date();
    $('#sbClock').textContent = `${d.toLocaleDateString('fr-FR')}  ${d.toLocaleTimeString('fr-FR')}`;
  };
  tick(); setInterval(tick, 1000);

  // Recherche rapide de la barre système
  const search = $('#quickSearch');
  if (search) search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      window.dispatchEvent(new CustomEvent('fra-search', { detail: search.value.trim() }));
      search.value = '';
    }
  });
  return { ws, session, start };
}

export function drawWho(profile) {
  $('#who').innerHTML = `<b>${esc(profile.display_name)}</b><span>${esc(profile.username.toUpperCase())} · ${esc(level(profile.clearance).short)}</span>`;
}
