import { esc, h, level, fmtDate, renderBody, renderAttachment, division, docDate, signedUrl } from './core.js';
import { AGENCY_NAME, SYSTEM_NAME, CHARTER } from './config.js';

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
  const atts = opts.noAnnexes ? [] : allAtts.filter((a) => a !== cover);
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
      ${opts.derog ? '<div class="stamp">ACCÈS DÉROGATOIRE</div>' : ''}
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
        <div>Pour le Directeur de la Federal Research Agency,</div>
        <div class="sig">${esc(div && div.code !== 'DIR' ? 'S.-D.' : 'Dir.')}</div>
        <div>${esc(chief)}</div>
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
