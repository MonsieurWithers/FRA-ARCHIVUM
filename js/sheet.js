import { esc, h, level, fmtDate, renderBody, renderAttachment, division, docDate, signedUrl } from './core.js';
import { AGENCY_NAME, SYSTEM_NAME, CHARTER } from './config.js';

// ---------------------------------------------------------------------
//  Signatures manuscrites de personnages fictifs
// ---------------------------------------------------------------------
export const SIG_FONTS = [
  { key: 'delafield',   label: 'Plume élégante',      font: "'Mrs Saint Delafield'", size: 46 },
  { key: 'muellerhoff', label: 'Rapide, penchée',     font: "'Herr Von Muellerhoff'", size: 46 },
  { key: 'doulaise',    label: 'Calligraphiée',       font: "'Monsieur La Doulaise'", size: 40 },
  { key: 'haviland',    label: 'Administrative',      font: "'Mr De Haviland'", size: 42 },
  { key: 'kristi',      label: 'Nerveuse',            font: "'Kristi'", size: 44 },
  { key: 'cedarville',  label: 'Arrondie',            font: "'Cedarville Cursive'", size: 30 },
  { key: 'homemade',    label: 'Stylo bille',         font: "'Homemade Apple'", size: 26 },
  { key: 'aurore',      label: 'Griffonnée',          font: "'La Belle Aurore'", size: 32 },
];
// filtre « encre » : léger tremblement du trait
if (!document.getElementById('inkfx-defs')) {
  document.body.insertAdjacentHTML('beforeend', `<svg id="inkfx-defs" width="0" height="0" style="position:absolute" aria-hidden="true"><filter id="inkfx" x="-5%" y="-20%" width="110%" height="140%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="1.4"/></filter></svg>`);
}
const hashStr = (str) => { let x = 2166136261; for (const ch of String(str)) { x ^= ch.codePointAt(0); x = Math.imul(x, 16777619); } return x >>> 0; };

/** Signature réaliste d'après un nom : même personne = même signature dans tous les dossiers */
export function signatureHtml(name, style = '') {
  const n = String(name || '').trim();
  if (!n) return '';
  const hsh = hashStr(n.toLowerCase());
  const r = (k) => ((hsh >>> (k * 3)) % 1000) / 1000;
  const f = SIG_FONTS.find((x) => x.key === style) || SIG_FONTS[hsh % SIG_FONTS.length];
  const parts = n.split(/\s+/);
  const last = parts.length > 1 ? parts.slice(1).join(' ') : parts[0];
  const forms = [`${parts[0][0]}. ${last}`, n, `${parts[0][0]} ${last}`, last];
  const text = parts.length > 1 ? forms[hsh % 4] : n;
  // paraphe : trait de soulignement ou boucle, propre à chaque nom
  const w = Math.min(320, 40 + text.length * f.size * 0.36);
  const y = f.size * 0.95;
  const kind = (hsh >>> 5) % 3;
  const path = kind === 0
    ? `M ${4 + r(1) * 20} ${y + 4} C ${w * 0.35} ${y + 10 + r(2) * 8}, ${w * 0.7} ${y - 2}, ${w + 8} ${y - 10 - r(3) * 10}`
    : kind === 1
      ? `M ${w * 0.15} ${y + 2} C ${w * 0.05} ${y + 14}, ${w * 0.5} ${y + 12}, ${w * 0.95} ${y - 2} S ${w * 0.6} ${y - 4 - r(4) * 6}, ${w * 0.45} ${y + 6}`
      : '';
  const rot = (-2 - r(5) * 6).toFixed(1);
  return `<span class="signature" style="transform:rotate(${rot}deg)">
    <span class="sig-text" style="font-family:${f.font},cursive;font-size:${f.size}px">${esc(text)}</span>
    ${path ? `<svg class="sig-flourish" viewBox="0 0 ${w + 12} ${y + 20}" width="${w + 12}" height="${y + 20}"><path d="${path}"/></svg>` : ''}
  </span>`;
}

const longDate = (d) => d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }).toUpperCase();

/**
 * Construit un dossier au format mémorandum officiel.
 * @param doc       ligne de documents
 * @param content   { summary, body }
 * @param opts      { viewer: profile, attachments: [], derog: bool, watermark: bool }
 */
export function buildSheet(doc, content, opts = {}) {
  const lv = level(doc.clearance);
  const viewer = opts.viewer;
  const wm = opts.watermark !== false && viewer
    ? `<div class="watermark"><span>${Array.from({ length: 14 }, () =>
        `COPIE ${esc(viewer.username.toUpperCase())} · ${fmtDate(Date.now())} · CONSULTATION CONSIGNÉE PAR LA SAI`).join('<br>')}</span></div>`
    : '';
  const banner = esc(lv.marking || lv.name);
  const allAtts = opts.attachments || [];
  const cover = allAtts.find((a) => a.id === doc.cover_attachment && a.kind === 'image');
  const sigImg = allAtts.find((a) => a.id === doc.sign_image && a.kind === 'image');
  const atts = opts.noAnnexes ? [] : allAtts.filter((a) => a !== cover && a !== sigImg);
  const tags = (doc.tags || []).filter(Boolean);
  const div = division(doc.division);
  const office = div ? div.name.toUpperCase() : 'DIRECTION DES ARCHIVES';
  const chief = div ? (div.code === 'DIR' ? 'LE DIRECTEUR' : `LE SOUS-DIRECTEUR, ${div.name.toUpperCase()}`) : 'LE CONSERVATEUR DES ARCHIVES';
  const el = h(`
    <article class="sheet" style="--bc:${lv.color};--bf:${lv.fg || '#fff'}">
      ${wm}
      <div class="banner top">${banner}</div>
      <div class="memo-top">
        <span>N° DE CONTRÔLE : ${esc(doc.code || '—')}</span>
        <span>COPIE N° 1 SUR 1</span>
      </div>
      <header class="memo-head">
        <img src="assets/logo-noir.png" alt="">
        <div class="agency">${esc(AGENCY_NAME)}</div>
        <div class="dept">${esc(office)}</div>
      </header>
      <div class="memo-kind">MÉMORANDUM</div>
      ${opts.recovered != null ? `<div class="stamp" style="text-align:center">FICHIER RÉCUPÉRÉ<br>INTÉGRITÉ ${opts.recovered} %</div>` : opts.derog ? '<div class="stamp">ACCÈS DÉROGATOIRE</div>' : ''}
      ${opts.recovered != null ? `<div class="recovered-note">DONNÉES RÉCUPÉRÉES PAR LIAISON UPLINK · ERREURS DE TRANSFERT DÉTECTÉES · ${100 - opts.recovered} % DU CONTENU EST IRRÉCUPÉRABLE · ANNEXES NON TRANSFÉRÉES</div>` : ''}
      <div class="memo-fieldwrap">
      <table class="memo-fields">
        <tr><th>DATE :</th><td>${longDate(docDate(doc))}</td></tr>
        <tr><th>DESTINATAIRE :</th><td>${viewer ? `${esc(viewer.display_name.toUpperCase())} (${esc(viewer.username.toUpperCase())})` : 'PERSONNEL HABILITÉ'}</td></tr>
        <tr><th>ÉMETTEUR :</th><td>${esc(office)}</td></tr>
        <tr><th>RÉFÉRENCE :</th><td>${esc(doc.code || '—')} — ${esc((doc.category || '').toUpperCase())}</td></tr>
        <tr><th>OBJET :</th><td class="subject">${esc(doc.title)}</td></tr>
        ${tags.length ? `<tr><th>MOTS-CLÉS :</th><td>${tags.map(esc).join(' · ')}</td></tr>` : ''}
        ${atts.length ? `<tr><th>PIÈCES JOINTES :</th><td>${atts.length} (voir annexes)</td></tr>` : ''}
      </table>
      ${cover ? `<figure class="memo-photo"><span class="clip"></span><img alt=""><figcaption>${esc(doc.code || '')}</figcaption></figure>` : ''}
      </div>
      <h1 class="doc-title">${esc(doc.title)}</h1>
      ${content?.summary ? `<div class="doc-summary"><b>RÉSUMÉ</b>${esc(content.summary)}</div>` : ''}
      <div class="doc-body">${renderBody(content?.body || '')}</div>
      <div class="memo-sign">
        <div>${div?.code === 'DIR' && doc.sign_name ? 'Le Directeur de la Federal Research Agency,' : 'Pour le Directeur de la Federal Research Agency,'}</div>
        ${sigImg ? '<div class="sig-wrap"><img class="sig-img" alt=""></div>'
          : doc.sign_name ? `<div class="sig-wrap">${signatureHtml(doc.sign_name, doc.sign_style)}</div>`
          : `<div class="sig">${esc(div && div.code !== 'DIR' ? 'S.-D.' : 'Dir.')}</div>`}
        ${doc.sign_name ? `<div class="sig-name">${esc(doc.sign_name.toUpperCase())}</div><div>${esc((doc.sign_title || chief).toUpperCase())}</div>` : `<div>${esc(chief)}</div>`}
      </div>
      <div class="attachments hidden"><span class="label">Annexes</span></div>
      <div class="class-block">
        <div>
          Classifié par : ${esc(div ? (div.code === 'DIR' ? 'Directeur, FRA' : `Sous-Directeur, ${div.name}`) : 'Conservateur des Archives, FRA')}<br>
          Fondement : ${esc(CHARTER)}, section 3(b)<br>
          Déclassifier le : JAMAIS — décision de l'autorité d'origine requise (OADR)
        </div>
        <div class="pg">${esc(doc.code || '')}<br>Page 1 sur 1</div>
      </div>
      <div class="banner bottom">${banner}</div>
    </article>`);
  if (sigImg) signedUrl(sigImg.storage_path).then((u) => { el.querySelector('.sig-img').src = u; }).catch(() => {});
  if (cover) signedUrl(cover.storage_path).then((u) => { el.querySelector('.memo-photo img').src = u; }).catch(() => {});
  if (atts.length) {
    const box = el.querySelector('.attachments');
    box.classList.remove('hidden');
    (async () => { for (const [i, a] of atts.entries()) {
      const node = await renderAttachment(a);
      node.querySelector('.att-kind')?.insertAdjacentText('beforebegin', `ANNEXE ${String.fromCharCode(65 + i)} `);
      box.append(node);
    } })();
  }
  return el;
}
