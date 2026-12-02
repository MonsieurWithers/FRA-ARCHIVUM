// Globe rotatif des incidents (d3, projection orthographique) — partagé joueur / MJ
import { esc } from './core.js';

const D3_URL = 'https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js';
const WORLD_URL = 'https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json';   // carte légère (pendant la rotation)
const WORLD_HD_URL = 'https://cdn.jsdelivr.net/npm/world-atlas@2/countries-50m.json'; // carte détaillée (globe immobile)

// Codes ISO numériques -> codes à 2 lettres (noms affichés en français par le navigateur)
const ISO = Object.fromEntries('4:AF,8:AL,10:AQ,12:DZ,16:AS,20:AD,24:AO,28:AG,31:AZ,32:AR,36:AU,40:AT,44:BS,48:BH,50:BD,51:AM,52:BB,56:BE,60:BM,64:BT,68:BO,70:BA,72:BW,74:BV,76:BR,84:BZ,86:IO,90:SB,92:VG,96:BN,100:BG,104:MM,108:BI,112:BY,116:KH,120:CM,124:CA,132:CV,136:KY,140:CF,144:LK,148:TD,152:CL,156:CN,158:TW,162:CX,166:CC,170:CO,174:KM,175:YT,178:CG,180:CD,184:CK,188:CR,191:HR,192:CU,196:CY,203:CZ,204:BJ,208:DK,212:DM,214:DO,218:EC,222:SV,226:GQ,231:ET,232:ER,233:EE,234:FO,238:FK,239:GS,242:FJ,246:FI,248:AX,250:FR,254:GF,258:PF,260:TF,262:DJ,266:GA,268:GE,270:GM,275:PS,276:DE,288:GH,292:GI,296:KI,300:GR,304:GL,308:GD,312:GP,316:GU,320:GT,324:GN,328:GY,332:HT,334:HM,336:VA,340:HN,344:HK,348:HU,352:IS,356:IN,360:ID,364:IR,368:IQ,372:IE,376:IL,380:IT,384:CI,388:JM,392:JP,398:KZ,400:JO,404:KE,408:KP,410:KR,414:KW,417:KG,418:LA,422:LB,426:LS,428:LV,430:LR,434:LY,438:LI,440:LT,442:LU,446:MO,450:MG,454:MW,458:MY,462:MV,466:ML,470:MT,474:MQ,478:MR,480:MU,484:MX,492:MC,496:MN,498:MD,499:ME,500:MS,504:MA,508:MZ,512:OM,516:NA,520:NR,524:NP,528:NL,531:CW,533:AW,534:SX,535:BQ,540:NC,548:VU,554:NZ,558:NI,562:NE,566:NG,570:NU,574:NF,578:NO,580:MP,581:UM,583:FM,584:MH,585:PW,586:PK,591:PA,598:PG,600:PY,604:PE,608:PH,612:PN,616:PL,620:PT,624:GW,626:TL,630:PR,634:QA,638:RE,642:RO,643:RU,646:RW,652:BL,654:SH,659:KN,660:AI,662:LC,663:MF,666:PM,670:VC,674:SM,678:ST,682:SA,686:SN,688:RS,690:SC,694:SL,702:SG,703:SK,704:VN,705:SI,706:SO,710:ZA,716:ZW,724:ES,728:SS,729:SD,732:EH,740:SR,744:SJ,748:SZ,752:SE,756:CH,760:SY,762:TJ,764:TH,768:TG,772:TK,776:TO,780:TT,784:AE,788:TN,792:TR,795:TM,796:TC,798:TV,800:UG,804:UA,807:MK,818:EG,826:GB,831:GG,832:JE,833:IM,834:TZ,840:US,850:VI,854:BF,858:UY,860:UZ,862:VE,876:WF,882:WS,887:YE,894:ZM'.split(',').map((p) => p.split(':')).map(([n, a]) => [Number(n), a]));
const EXTRA_NAMES = { 'N. Cyprus': 'Chypre du Nord', Somaliland: 'Somaliland', Kosovo: 'Kosovo' };
let regionNames = null;
try { regionNames = new Intl.DisplayNames(['fr'], { type: 'region' }); } catch { /* navigateur ancien */ }

/** Nom d'un pays en français */
export function countryName(f) {
  if (!f) return '';
  const a2 = ISO[Number(f.id)];
  if (a2 && regionNames) { try { return regionNames.of(a2); } catch { /* code inconnu */ } }
  const n = f.properties?.name || '';
  return EXTRA_NAMES[n] || n;
}

export const STATUS = {
  actif:   { label: 'Actif',    cls: 'st-actif' },
  confine: { label: 'Confiné',  cls: 'st-confine' },
  clos:    { label: 'Clos',     cls: 'st-clos' },
};

export const fmtCoord = (lat, lon) =>
  `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'} · ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? 'E' : 'O'}`;

let d3Promise = null;
let worldPromise = null;
let worldHdPromise = null;

function loadD3() {
  if (window.d3) return Promise.resolve(window.d3);
  if (!d3Promise) {
    d3Promise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = D3_URL;
      s.onload = () => resolve(window.d3);
      s.onerror = () => { d3Promise = null; reject(new Error('d3')); };
      document.head.append(s);
    });
  }
  return d3Promise;
}

function loadWorld() {
  if (!worldPromise) {
    worldPromise = fetch(WORLD_URL).then((r) => { if (!r.ok) throw new Error('world'); return r.json(); })
      .then(topoToGeo).catch((e) => { worldPromise = null; throw e; });
  }
  return worldPromise;
}

function loadWorldHD() {
  if (!worldHdPromise) {
    worldHdPromise = fetch(WORLD_HD_URL).then((r) => { if (!r.ok) throw new Error('world'); return r.json(); })
      .then(topoToGeo).catch((e) => { worldHdPromise = null; throw e; });
  }
  return worldHdPromise;
}

/** Conversion TopoJSON -> GeoJSON (pays) sans dépendance */
function topoToGeo(topo) {
  const t = topo.transform;
  const arcs = topo.arcs.map((arc) => {
    let x = 0, y = 0;
    return arc.map((p) => {
      if (!t) return p;
      x += p[0]; y += p[1];
      return [x * t.scale[0] + t.translate[0], y * t.scale[1] + t.translate[1]];
    });
  });
  const arcPts = (i) => (i < 0 ? arcs[~i].slice().reverse() : arcs[i]);
  const ring = (ids) => {
    const pts = [];
    ids.forEach((i, k) => { const a = arcPts(i); pts.push(...(k ? a.slice(1) : a)); });
    return pts;
  };
  const geom = (g) => {
    if (g.type === 'Polygon') return { type: 'Polygon', coordinates: g.arcs.map(ring) };
    if (g.type === 'MultiPolygon') return { type: 'MultiPolygon', coordinates: g.arcs.map((p) => p.map(ring)) };
    return null;
  };
  const obj = topo.objects.countries || topo.objects.land || Object.values(topo.objects)[0];
  const list = obj.type === 'GeometryCollection' ? obj.geometries : [obj];
  return list.map((g) => ({ type: 'Feature', id: g.id, properties: g.properties || {}, geometry: geom(g) })).filter((f) => f.geometry);
}

/**
 * Crée un globe dans `container`.
 * opts : onMarkerClick(marker), onGlobeClick({lat, lon}), start: [lon, lat]
 * Retourne { setMarkers, focus, setTemp, select } ou null si indisponible.
 */
export async function createGlobe(container, opts = {}) {
  container.innerHTML = '<div class="globe-msg cursor">Chargement de la cartographie </div>';
  let d3, countries;
  try { [d3, countries] = await Promise.all([loadD3(), loadWorld()]); }
  catch {
    container.innerHTML = '<div class="globe-msg">Cartographie indisponible : le serveur de cartes ne répond pas. Rechargez la page.</div>';
    return null;
  }
  container.innerHTML = '';

  const W = 600, R = 280;
  const svg = d3.select(container).append('svg').attr('viewBox', `0 0 ${W} ${W}`).attr('class', 'globe-svg');
  const defs = svg.append('defs');
  const grad = defs.append('radialGradient').attr('id', 'globeShade').attr('cx', '40%').attr('cy', '35%').attr('r', '70%');
  grad.append('stop').attr('offset', '0%').attr('stop-color', '#ffffff');
  grad.append('stop').attr('offset', '100%').attr('stop-color', '#dcdcd8');

  const proj = d3.geoOrthographic().scale(R).translate([W / 2, W / 2]).clipAngle(90).precision(0.5)
    .rotate(opts.start ? [-opts.start[0], -opts.start[1]] : [98, -38]);
  const path = d3.geoPath(proj);
  const graticule = d3.geoGraticule10();

  const ocean = svg.append('path').attr('class', 'g-ocean').attr('fill', 'url(#globeShade)');
  const grat = svg.append('path').attr('class', 'g-grat');
  const landG = svg.append('g').attr('class', 'g-land');
  let land = landG.selectAll('path').data(countries).join('path');
  let hdCountries = null;
  let hiDetail = false;
  const edge = svg.append('path').attr('class', 'g-edge');
  const tempG = svg.append('g').attr('class', 'g-temp');
  const markG = svg.append('g').attr('class', 'g-markers');

  const tip = d3.select(container).append('div').attr('class', 'globe-tip').style('display', 'none');
  const showTip = (e, html) => {
    const r = container.getBoundingClientRect();
    tip.html(html).style('display', null)
      .style('left', `${Math.min(e.clientX - r.left + 14, r.width - 220)}px`)
      .style('top', `${e.clientY - r.top + 14}px`);
  };
  const hideTip = () => tip.style('display', 'none');
  let dragging = false;
  function bindHover() {
    land.on('mousemove', function (e, f) {
      if (dragging) return;
      land.classed('hov', false); d3.select(this).classed('hov', true);
      showTip(e, `<b>${esc(countryName(f))}</b>`);
    }).on('mouseleave', function () { d3.select(this).classed('hov', false); hideTip(); });
  }
  bindHover();

  let markers = [];
  let temp = null;
  let selected = null;
  let rotating = opts.autoRotate !== false;
  let animating = false;

  function setDetail(hi) {
    const want = hi && hdCountries;
    if (!!want === hiDetail) return;
    hiDetail = !!want;
    land = landG.selectAll('path').data(hiDetail ? hdCountries : countries).join('path');
    bindHover();
  }
  let idleTimer = null;
  function moving() {
    setDetail(false);
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (!animating && !dragging) { setDetail(true); render(); } }, 200);
  }

  function render() {
    ocean.attr('d', path({ type: 'Sphere' }));
    edge.attr('d', path({ type: 'Sphere' }));
    grat.attr('d', path(graticule));
    land.attr('d', path);
    const center = proj.invert([W / 2, W / 2]);
    markG.selectAll('g.mk').each(function (m) {
      const visible = d3.geoDistance([m.lon, m.lat], center) < Math.PI / 2 - 0.03;
      const g = d3.select(this).style('display', visible ? null : 'none');
      if (visible) { const [x, y] = proj([m.lon, m.lat]); g.attr('transform', `translate(${x},${y})`); }
    });
    tempG.selectAll('*').remove();
    if (temp && d3.geoDistance([temp.lon, temp.lat], center) < Math.PI / 2) {
      const [x, y] = proj([temp.lon, temp.lat]);
      tempG.append('path').attr('d', `M${x - 9},${y}H${x + 9}M${x},${y - 9}V${y + 9}`).attr('class', 'g-cross');
      tempG.append('circle').attr('cx', x).attr('cy', y).attr('r', 6).attr('class', 'g-cross');
    }
  }

  function drawMarkers() {
    const sel = markG.selectAll('g.mk').data(markers, (m) => m.id);
    sel.exit().remove();
    const enter = sel.enter().append('g').attr('class', 'mk');
    enter.append('circle').attr('class', 'pulse').attr('r', 6);
    enter.append('circle').attr('class', 'dot').attr('r', 5);
    enter.append('text').attr('class', 'lbl').attr('x', 9).attr('y', 4);
    const all = enter.merge(sel);
    all.attr('class', (m) => `mk ${(STATUS[m.status] || STATUS.actif).cls}${m.id === selected ? ' sel' : ''}${m.published === false ? ' draft' : ''}`);
    all.select('text').text((m) => m.code || '');
    all.on('mousemove', (e, m) => {
      if (dragging) return;
      showTip(e, `<b>${esc(m.code || 'Incident')}</b><br>${esc(m.title)}<br><span>${esc(countryAt(m.lat, m.lon) || 'Eaux internationales')}</span>`);
    }).on('mouseleave', hideTip);
    render();
  }

  // Rotation à la souris / au doigt
  // degrés par pixel écran : suit la souris quelle que soit la taille d'affichage
  const sens = () => (57.3 / proj.scale()) * (W / Math.max(1, container.clientWidth));
  let start = null;
  svg.call(d3.drag()
    .on('start', (e) => { rotating = false; dragging = true; start = { x: e.x, y: e.y, r: proj.rotate(), moved: false }; })
    .on('drag', (e) => {
      const k = sens();
      const r = start.r;
      if (!start.moved && Math.hypot(e.x - start.x, e.y - start.y) < 3) return; // simple clic : rien ne bouge
      if (!start.moved) { start.moved = true; hideTip(); }
      proj.rotate([r[0] + (e.x - start.x) * k, Math.max(-90, Math.min(90, r[1] - (e.y - start.y) * k)), r[2]]);
      moving(); render();
    })
    .on('end', () => { dragging = false; if (start?.moved) moving(); }));

  // Zoom molette
  svg.on('wheel', (e) => {
    e.preventDefault();
    const s = Math.max(200, Math.min(1400, proj.scale() * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
    proj.scale(s); moving(); render();
  }, { passive: false });

  // Clics
  svg.on('click', (e) => {
    const mk = e.target.closest && e.target.closest('g.mk');
    if (mk) { const m = d3.select(mk).datum(); opts.onMarkerClick?.(m); return; }
    if (!opts.onGlobeClick) return;
    const [x, y] = d3.pointer(e, svg.node());
    const p = proj.invert([x, y]);
    const center = proj.invert([W / 2, W / 2]);
    if (p && d3.geoDistance(p, center) < Math.PI / 2) opts.onGlobeClick({ lon: +p[0].toFixed(4), lat: +p[1].toFixed(4) });
  });

  // Rotation automatique lente
  let frame = 0;
  const timer = d3.timer(() => {
    if (!document.body.contains(container)) { timer.stop(); return; }
    if (rotating && !animating && !dragging && (frame++ % 2 === 0)) {
      const r = proj.rotate(); proj.rotate([r[0] + 0.16, r[1], r[2]]); setDetail(true); render();
    }
  });

  function focus(lat, lon, scale) {
    rotating = false; animating = true;
    const from = proj.rotate(), to = [-lon, -lat, 0];
    const s0 = proj.scale(), s1 = scale || Math.max(s0, 380);
    const ir = d3.interpolate(from, to), is = d3.interpolate(s0, s1);
    const t0 = performance.now();
    const step = d3.timer(() => {
      const t = Math.min(1, (performance.now() - t0) / 900);
      const e = d3.easeCubicInOut(t);
      proj.rotate(ir(e)).scale(is(e)); setDetail(false); render();
      if (t >= 1) { step.stop(); animating = false; moving(); }
    });
  }

  // Boutons
  const tools = d3.select(container).append('div').attr('class', 'globe-tools');
  const btn = (label, title, fn) => tools.append('button').attr('class', 'btn sm').attr('type', 'button').attr('title', title).text(label).on('click', fn);
  btn('+', 'Zoomer', () => { proj.scale(Math.min(1400, proj.scale() * 1.25)); render(); });
  btn('−', 'Dézoomer', () => { proj.scale(Math.max(200, proj.scale() / 1.25)); render(); });
  btn('Vue d\'ensemble', 'Revenir à la vue d\'ensemble', () => { proj.scale(R); render(); });
  btn('⟳', 'Rotation automatique', () => { rotating = !rotating; });

  function countryAt(lat, lon) {
    const f = (hdCountries || countries).find((c) => d3.geoContains(c, [lon, lat]));
    return f ? countryName(f) : '';
  }

  // Carte détaillée chargée en arrière-plan
  loadWorldHD().then((hd) => { hdCountries = hd; moving(); }).catch(() => {});

  render();
  return {
    countryAt,
    setMarkers(list) { markers = (list || []).filter((m) => Number.isFinite(+m.lat) && Number.isFinite(+m.lon)).map((m) => ({ ...m, lat: +m.lat, lon: +m.lon })); drawMarkers(); },
    setTemp(p) { temp = p; render(); },
    select(id) { selected = id; drawMarkers(); },
    focus,
    stopRotation() { rotating = false; },
  };
}

/** Fiche d'un incident (HTML) */
export function markerCard(m, { reportLink = true, country = '' } = {}) {
  const st = STATUS[m.status] || STATUS.actif;
  return `
    <div class="inc-head"><span class="inc-code">${esc(m.code || '—')}</span><span class="inc-status ${st.cls}">${st.label}</span></div>
    <div class="inc-title">${esc(m.title)}</div>
    <dl class="inc-kv">
      <dt>Date</dt><dd>${m.event_date ? new Date(m.event_date + 'T12:00:00').toLocaleDateString('fr-FR') : 'Non renseignée'}</dd>
      <dt>Lieu</dt><dd>${esc(country || 'Eaux internationales')}</dd>
      <dt>Position</dt><dd class="mono">${fmtCoord(+m.lat, +m.lon)}</dd>
    </dl>
    ${m.description ? `<div class="inc-desc">${esc(m.description)}</div>` : ''}
    ${reportLink && m.document_id ? `<a class="btn primary sm" href="#/doc/${m.document_id}">Consulter le rapport</a>` : ''}
    ${reportLink && !m.document_id ? '<div class="dim" style="font-size:12px">Aucun rapport associé.</div>' : ''}`;
}
