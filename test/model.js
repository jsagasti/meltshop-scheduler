#!/usr/bin/env node
/* Model test: runs the scheduler with its auto-fill helper over several plant configurations and checks
   that the plan obeys the meltshop rules. Exits with code 1 when a rule is broken.
   Usage: node test/model.js */
const path = require('path');
const M = require(path.join(__dirname, '..', 'model.js'));
const { Model, sanitize, defaults, encodeConfig, decodeConfig, ORDER } = M;
const EPS = 1e-6;
let failures = 0;
const fail = (where, msg) => { failures++; console.log(`  FAIL ${where}: ${msg}`); };

const line = (prefix, n) => Array.from({ length:n }, (_, i) => ({ name:`${prefix} ${i + 1}` }));
const PLANTS = {
  default: {},
  small: { plant:{ scrap:line('SCRAP', 1), eaf:line('EAF', 1), lf:line('LF', 1), cc:[{ name:'CC 1', molds:['130', '150'], initialMold:'130' }] },
    orders:[{ id:'A', grade:'B500', mold:'130', length:12, heats:12 }, { id:'B', grade:'SAE 1045', mold:'150', length:6, heats:6, buckets:3 }], sim:{ downtime:[] } },
  large: { plant:{ scrap:line('SCRAP', 3), eaf:line('EAF', 3), lf:line('LF', 3),
      cc:[{ name:'CC 1', molds:['100', '130'], initialMold:'130' }, { name:'CC 2', molds:['130', '150'], initialMold:'150' }, { name:'CC 3', molds:['150', '160'], initialMold:'160' }] },
    orders:[{ id:'A', grade:'B500', mold:'130', length:12, heats:20 }, { id:'B', grade:'SAE 1045', mold:'150', length:6, heats:12, buckets:3 }, { id:'C', grade:'42CrMo4', mold:'160', length:6, heats:12 }, { id:'D', grade:'A615 Gr60', mold:'100', length:12, heats:12 }],
    sim:{ downtime:[{ line:'CC 2', at:'14:00', dur:60 }] } },
  disrupted: { sim:{ variationPct:10, breakdowns:4, seed:11 } },
  noScrap: { plant:{ scrap:[] } },
};

function checkRun(name, raw){
  const m = new Model(raw), c = m.cfg;
  while (!m.finished){ m.autoFill(); m.tick(5); }
  // 1. nothing overlaps inside a row
  for (let r = 0; r < m.rows.length; r++){
    const ps = m.rowPieces(r);
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++){
      const a = ps[i], b = ps[j];
      if (a.start < m.stEnd(b) - EPS && b.start < m.stEnd(a) - EPS) fail(name, `${m.rows[r].id}: ${label(a)} overlaps ${label(b)}`); } }
  for (const h of m.heats){ if (!h.placed) continue;
    const E = h.stages.EAF, L = h.stages.LF, C = h.stages.CC;
    // 2. stage order with transfers
    if (L.start < m.stEnd(E) + c.times.gapEL - EPS) fail(name, `${h.name}: LF starts before the ladle arrives`);
    if (C.start < m.stEnd(L) + c.times.gapLC - EPS) fail(name, `${h.name}: caster starts before the LF ends`);
    if (L.state === 'planned' && L.dur < L.minDur - EPS) fail(name, `${h.name}: LF shorter than its minimum`);
    // 3. caster has the mold
    if (!m.ccAllows(C.row, h.mold)) fail(name, `${h.name}: cast on ${m.rows[C.row].id} without mold ${h.mold}`);
    // 4. scrap: every started EAF had its first bucket ready, later buckets due at their recharge
    if (m.rowsOfType('SCR').length && E.state !== 'planned'){
      const bs = m.bucketsOf(h);
      if (bs.length !== m.bucketsNeeded(h)) fail(name, `${h.name}: ${bs.length} buckets prepared, ${m.bucketsNeeded(h)} needed`);
      const b0 = bs.find(b => b.k === 0); if (b0 && b0.start + b0.dur > E.start + EPS) fail(name, `${h.name}: EAF started before bucket 1 was ready`);
      for (const b of bs) if (b.start + b.dur > E.start + b.k * c.buckets.rechargeEvery + EPS && b.k > 0) fail(name, `${h.name}: bucket ${b.k + 1} late for its charge`);
      for (const b of bs) if (m.rows[b.row].type !== 'SCR') fail(name, `${h.name}: bucket on ${m.rows[b.row].id}`); }
  }
  // 5. first heat on every caster is a cold start
  for (const r of m.rowsOfType('CC')){ const first = m.rowPieces(r).find(p => !p.isBlock); if (first && !first.startup) fail(name, `${m.rows[r].id}: first heat ${first.heat.name} without cold start`); }
  // 6. an EAF heat right after a furnace drain or a forced repair starts cold, and gets the extra time
  for (const r of m.rowsOfType('EAF')){ let empty = false;
    for (const p of m.rowPieces(r)){ if (p.isBlock){ if (p.kind === 'EDRAIN' || (p.kind === 'REPAIR' && p.forced)) empty = true; continue; }
      if (empty && !p.startup) fail(name, `${m.rows[r].id}: ${p.heat.name} after an empty furnace without cold start`);
      if (p.startup && p.state !== 'running' && p.dur < p.nomDur + m.startupPart(p) - EPS) fail(name, `${p.heat.name}: EAF cold start without its extra time`);
      empty = false; } }
  const k = m.kpis();
  if (!(k.heats > 0) || !Number.isFinite(k.tph) || k.ccUtil < 0 || k.ccUtil > 1 + EPS) fail(name, `odd KPIs ${JSON.stringify(k)}`);
  return { name, k, s:m.stats, rows:m.rows.length };
}
function label(p){ return p.isBlock ? (p.heat ? `${p.kind} ${p.heat.name}#${p.k}` : p.kind) : `${p.heat.name} ${p.type}`; }

console.log('Rules over a full horizon:');
const results = [];
for (const [name, raw] of Object.entries(PLANTS)) results.push(checkRun(name, raw));
const pad = (s, n) => String(s).padEnd(n);
console.log('  ' + pad('plant', 11) + pad('rows', 6) + pad('heats', 7) + pad('tons', 8) + pad('t/h', 6) + pad('CC util', 9) + pad('cold', 6) + pad('EAF cold', 10) + pad('breaks', 8) + pad('wait', 6) + 'buckets');
for (const r of results) console.log('  ' + pad(r.name, 11) + pad(r.rows, 6) + pad(r.k.heats, 7) + pad(r.k.tons, 8) + pad(Math.round(r.k.tph), 6) + pad(Math.round(r.k.ccUtil * 100) + '%', 9) + pad(r.k.coldStarts, 6) + pad(r.k.eafColdStarts, 10) + pad(r.k.breaks, 8) + pad(Math.round(r.k.waitMin), 6) + r.s.buckets);

console.log('Minute by minute, with variation and breakdowns:');
for (const sim of [{ variationPct:10, breakdowns:4, seed:11 }, { variationPct:15, breakdowns:6, seed:3 }]){
  const m = new Model({ sim }), name = `±${sim.variationPct}% seed ${sim.seed}`; let bad = 0;
  while (!m.finished){ m.autoFill(); m.tick(1);
    for (let r = 0; r < m.rows.length; r++){ const ps = m.rowPieces(r);
      for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++){ const a = ps[i], b = ps[j];
        if (a.start < m.stEnd(b) - EPS && b.start < m.stEnd(a) - EPS && bad++ < 3) fail(name, `t=${m.now} ${m.rows[r].id}: ${label(a)} (${a.state}) overlaps ${label(b)} (${b.state})`); } } }
  console.log(`  ${name}: ${bad ? bad + ' overlaps' : 'no overlap at any minute'} · ${m.stats.cast} heats · ${m.stats.breakdowns} breakdowns`);
}

console.log('Configuration:');
{ const d = defaults();
  if (JSON.stringify(sanitize(d)) !== JSON.stringify(d)) fail('config', 'sanitize is not stable on the defaults');
  if (JSON.stringify(sanitize(decodeConfig(encodeConfig(d)))) !== JSON.stringify(d)) fail('config', 'link encoding does not round-trip');
  const junk = sanitize({ plant:{ eaf:[], cc:[{ name:'X', molds:['nope'] }] }, molds:'x', orders:[{ grade:'??', heats:-3 }], tph:{ 'a|b|c':5 } });
  if (junk.plant.eaf.length !== 1 || junk.plant.cc[0].molds.length !== 1 || junk.orders[0].heats !== 0 || Object.keys(junk.tph).length) fail('config', 'sanitize does not repair bad input');
  const dup = sanitize({ plant:{ eaf:[{ name:'A' }], lf:[{ name:'A' }] } });
  if (dup.plant.eaf[0].name === dup.plant.lf[0].name) fail('config', 'duplicate line names survive');
  console.log('  sanitize, defaults and link encoding checked'); }

console.log('Planner actions:');
{ const m = new Model({ sim:{ downtime:[] } });
  const h = m.backlog[0], before = h.stages.EAF.nomDur;
  m.setBuckets(h, h.buckets + 2);
  if (h.stages.EAF.nomDur !== before + 2 * m.cfg.buckets.eafPerExtraBucket) fail('buckets', 'EAF time does not follow the number of buckets');
  m.autoPlaceNext(h); m.autoPlaceNext(); m.replan();
  if (m.bucketsOf(h).length !== h.buckets) fail('buckets', `heat with ${h.buckets} buckets got ${m.bucketsOf(h).length}`);
  // voluntary drain between two heats on the same caster forces a cold start on the second
  const [a, b] = m.heats; const r = a.stages.CC.row;
  if (b.stages.CC.row === r){ const drain = m.placeTool('DRAIN', r, a.stages.CC.start + a.stages.CC.dur);
    if (!drain) fail('drain', 'could not place a voluntary drain');
    else if (!b.stages.CC.startup || b.stages.CC.coldCause !== 'drain') fail('drain', `heat after a drain: startup=${b.stages.CC.startup} cause=${b.stages.CC.coldCause}`); }
  else fail('drain', 'test heats landed on different casters');
  // a furnace drain between two heats on the same EAF: the second starts cold, longer and with more buckets
  { const m3 = new Model({ sim:{ downtime:[] } }); const e1 = m3.rows.findIndex(x => x.id === 'EAF 1');
    const x = m3.backlog[0], y = m3.backlog[1];
    m3.placeHeat(x, m3.computeTriple(x, 'EAF', e1, 30)); m3.placeHeat(y, m3.computeTriple(y, 'EAF', e1, 30 + x.stages.EAF.dur));
    const E = y.stages.EAF, dur0 = E.dur, nb0 = m3.bucketsOf(y).length;
    const dr = m3.placeTool('EDRAIN', e1, x.stages.EAF.start + x.stages.EAF.dur);
    const extra = m3.cfg.times.eafColdExtraMin + m3.cfg.buckets.eafColdExtraBuckets * m3.cfg.buckets.eafPerExtraBucket;
    if (!dr) fail('eafDrain', 'could not place a furnace drain');
    else if (!E.startup || E.coldCause !== 'drain') fail('eafDrain', `heat after a furnace drain: startup=${E.startup} cause=${E.coldCause}`);
    else if (Math.abs(E.dur - dur0 - extra) > EPS) fail('eafDrain', `EAF time ${dur0} → ${E.dur}, expected +${extra}`);
    else if (m3.bucketsOf(y).length !== nb0 + m3.cfg.buckets.eafColdExtraBuckets) fail('eafDrain', `buckets ${nb0} → ${m3.bucketsOf(y).length}`);
    m3.removeBlock(dr);
    if (E.startup || Math.abs(E.dur - dur0) > EPS || m3.bucketsOf(y).length !== nb0) fail('eafDrain', 'removing the drain does not undo the cold start');
    // idle furnace
    const m4 = new Model({ times:{ eafColdIdleMin:60 }, sim:{ downtime:[{ line:'EAF 1', at:'06:00', dur:120 }] } }); const z = m4.backlog[0];
    m4.placeHeat(z, m4.computeTriple(z, 'EAF', m4.rows.findIndex(q => q.id === 'EAF 1'), 120));
    if (z.stages.EAF.coldCause !== 'idle') fail('eafIdle', `EAF stopped 120 min with a 60 min idle limit: cause=${z.stages.EAF.coldCause}`); }
  // a heat cannot go to a caster without its mold
  const m2 = new Model({ sim:{ downtime:[] } }); const h2 = m2.backlog.find(x => x.mold === '160'); const cc1 = m2.rows.findIndex(x => x.id === 'CC 1');
  if (h2 && m2.piecesValid(m2.computeTriple(h2, 'CC', cc1, 200), h2)) fail('molds', 'heat with mold 160 accepted on CC 1');
  console.log('  buckets per heat, caster drain, furnace drain, idle furnace and mold check done'); }

console.log(failures ? `${failures} rule violation(s)` : 'All rules hold.');
process.exitCode = failures ? 1 : 0;
