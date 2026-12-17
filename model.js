/* Meltshop scheduler model: planning rules and simulation of a steel meltshop, no DOM.
   Loads in the browser (window.Meltshop) or in Node (require). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Meltshop = factory();
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const ORDER = ['EAF', 'LF', 'CC'];
/** production lines, top to bottom on the board */
const LINE_TYPES = [
  { key:'scrap', type:'SCR', label:'Scrap bucket preparation', short:'Scrap lines', prefix:'SCRAP', min:0, max:6 },
  { key:'eaf', type:'EAF', label:'Electric arc furnaces', short:'EAF', prefix:'EAF', min:1, max:6 },
  { key:'lf', type:'LF', label:'Ladle furnaces', short:'LF', prefix:'LF', min:1, max:6 },
  { key:'cc', type:'CC', label:'Casters', short:'CC', prefix:'CC', min:1, max:6 },
];
/** blocks the planner drags onto the board */
const TOOLS = {
  REPAIR:{ rowType:'EAF', durKey:'repairDur', label:'Refractory repair' },
  TD:{ rowType:'CC', durKey:'tdDur', label:'Tundish change' },
  EDRAIN:{ rowType:'EAF', durKey:'eafDrainDur', label:'Furnace drain' },
  DRAIN:{ rowType:'CC', durKey:'drainDur', label:'Caster drain' },
};
const GROUP_COLORS = ['#4F8BEB', '#C46FD9', '#E36FA0', '#9CC453', '#5AC8C8', '#D98E4F'];

// ---------- scalar parameters (shared with the configuration page) ----------
const FIELDS = [
  { path:'plant.ladleTons', page:'plant', group:'Heat', label:'Ladle size (steel per heat)', unit:'t', def:145, min:10, max:400, help:'Casting time = ladle size ÷ casting rate (t/h) for the mold, grade and length.' },

  { path:'times.eafTapToTap', page:'times', group:'EAF', label:'Tap-to-tap with the default number of buckets', unit:'min', def:55, min:10, max:300 },
  { path:'times.refractoryLife', page:'times', group:'EAF', label:'Heats between refractory repairs', unit:'heats', def:3, min:1, max:50, int:true, help:'Health drops 100/N % per heat. A heat that would run the furnace below zero is outlined red; if it starts anyway a forced repair is inserted.' },
  { path:'times.repairDur', page:'times', group:'EAF', label:'Planned refractory repair (gunning)', unit:'min', def:10, min:1, max:600 },
  { path:'times.repairForcedDur', page:'times', group:'EAF', label:'Forced refractory repair', unit:'min', def:120, min:1, max:1440, help:'The furnace is emptied for it: the next heat is a cold start.' },
  { path:'times.eafDrainDur', page:'times', group:'EAF', label:'Furnace drain (tap the hot heel)', unit:'min', def:15, min:1, max:600, help:'Planned stop that leaves the furnace empty: the next heat is a cold start.' },
  { path:'times.eafColdExtraMin', page:'times', group:'EAF', label:'Cold start: extra melting time', unit:'min', def:15, min:0, max:300, help:'Added to the first heat in an empty furnace (no hot heel), on top of the time for its extra buckets.' },
  { path:'times.eafColdIdleMin', page:'times', group:'EAF', label:'Idle time that empties the furnace', unit:'min', def:240, min:0, max:4320, help:'An EAF idle longer than this between heats (stops included) starts the next heat cold. 0 = never.' },

  { path:'buckets.defaultPerHeat', page:'times', group:'Scrap buckets', label:'Buckets per heat (default)', unit:'buckets', def:2, min:1, max:6, int:true, help:'Each order can override it, and each heat in the queue can be changed with − / +.' },
  { path:'buckets.prepMin', page:'times', group:'Scrap buckets', label:'Bucket preparation time', unit:'min', def:20, min:1, max:240 },
  { path:'buckets.rechargeEvery', page:'times', group:'Scrap buckets', label:'Time between charges in the EAF', unit:'min', def:20, min:1, max:180, help:'Bucket 1 must be ready when the EAF starts, bucket 2 this many minutes later, bucket 3 twice as late, and so on.' },
  { path:'buckets.eafPerExtraBucket', page:'times', group:'Scrap buckets', label:'EAF time per extra bucket', unit:'min', def:4, min:0, max:60, help:'Added to tap-to-tap for every bucket above the default, taken off for every bucket below.' },
  { path:'buckets.eafColdExtraBuckets', page:'times', group:'Scrap buckets', label:'Extra buckets for a cold start in the EAF', unit:'buckets', def:1, min:0, max:4, int:true, help:'Scrap to replace the missing hot heel. Each one also adds the EAF time per extra bucket.' },
  { path:'buckets.maxLeadMin', page:'times', group:'Scrap buckets', label:'Earliest a bucket may be ready before its charge', unit:'min', def:120, min:0, max:1440, help:'Limits how far ahead buckets are prepared (number of buckets, yard space). Buckets are prepared as late as possible within this window.' },

  { path:'times.gapEL', page:'times', group:'Transfers and LF', label:'Transfer EAF → LF', unit:'min', def:10, min:0, max:120 },
  { path:'times.gapLC', page:'times', group:'Transfers and LF', label:'Transfer LF → caster', unit:'min', def:10, min:0, max:120 },
  { path:'times.lfMaxHold', page:'times', group:'Transfers and LF', label:'Max extra time a ladle stays in the LF', unit:'min', def:45, min:0, max:600, help:'The LF lasts until the caster is ready, never shorter than the grade minimum. Beyond this extra time the ladle leaves the LF and waits at the caster.' },

  { path:'times.ccStretchPct', page:'times', group:'Caster', label:'Max casting slow-down', unit:'%', def:20, min:0, max:200, help:'Used to keep heats back to back when the next ladle is a little late.' },
  { path:'times.seqGapTol', page:'times', group:'Caster', label:'Gap tolerated between heats in a sequence', unit:'min', def:2, min:0, max:120, help:'A larger gap breaks the sequence and the next heat needs a cold start (time per mold on the Products page).' },
  { path:'times.tundishLife', page:'times', group:'Caster', label:'Heats per tundish', unit:'heats', def:6, min:1, max:60, int:true, help:'Every cold start uses a new tundish. Within a sequence, a flying tundish change renews it.' },
  { path:'times.tdDur', page:'times', group:'Caster', label:'Flying tundish change', unit:'min', def:30, min:1, max:600 },
  { path:'times.tdForcedDur', page:'times', group:'Caster', label:'Forced tundish change (worn out)', unit:'min', def:40, min:1, max:600 },
  { path:'times.moldChangeDur', page:'times', group:'Caster', label:'Mold change', unit:'min', def:45, min:1, max:600, help:'The caster stops; the next heat needs a cold start.' },
  { path:'times.drainDur', page:'times', group:'Caster', label:'Voluntary drain', unit:'min', def:20, min:1, max:600, help:'Planned end of a sequence: the tundish is drained and the next heat needs a cold start.' },

  { path:'sim.startMin', page:'sim', group:'Horizon', label:'Simulation start', unit:'time of day', def:360, min:0, max:1439, type:'time' },
  { path:'sim.horizonMin', page:'sim', group:'Horizon', label:'Horizon length', unit:'min', def:1440, min:60, max:4320, step:60 },
  { path:'sim.windowMin', page:'sim', group:'Horizon', label:'Visible time window', unit:'min', def:480, min:120, max:2880, step:30 },
  { path:'sim.snap', page:'sim', group:'Horizon', label:'Snap when moving', unit:'min', def:5, min:1, max:30, int:true },
  { path:'sim.queueSize', page:'sim', group:'Horizon', label:'Heats shown in the queue', unit:'heats', def:8, min:1, max:30, int:true },
  { path:'sim.variationPct', page:'sim', group:'Disruptions', label:'Random variation of process times', unit:'±%', def:0, min:0, max:50 },
  { path:'sim.breakdowns', page:'sim', group:'Disruptions', label:'Random breakdowns in the horizon', unit:'count', def:0, min:0, max:30, int:true },
  { path:'sim.breakdownDurMin', page:'sim', group:'Disruptions', label:'Shortest breakdown', unit:'min', def:30, min:5, max:1440 },
  { path:'sim.breakdownDurMax', page:'sim', group:'Disruptions', label:'Longest breakdown', unit:'min', def:90, min:5, max:1440 },
  { path:'sim.seed', page:'sim', group:'Disruptions', label:'Random seed', unit:'', def:7, min:0, max:999999, int:true },
];

// ---------- list defaults ----------
const DEFAULT_LISTS = {
  plant:{
    scrap:[{ name:'SCRAP 1' }, { name:'SCRAP 2' }],
    eaf:[{ name:'EAF 1' }, { name:'EAF 2' }],
    lf:[{ name:'LF 1' }, { name:'LF 2' }],
    cc:[{ name:'CC 1', molds:['130', '150'], initialMold:'130' }, { name:'CC 2', molds:['100', '130', '150', '160'], initialMold:'150' }],
  },
  grades:[
    { code:'B500', group:'Rebar', lfMin:35 },
    { code:'A615 Gr60', group:'Rebar', lfMin:35 },
    { code:'SAE 1008', group:'Low carbon', lfMin:40 },
    { code:'SAE 1045', group:'SBQ', lfMin:50 },
    { code:'42CrMo4', group:'SBQ', lfMin:55 },
  ],
  molds:[
    { name:'100', coldStart:30, baseTph:145 },
    { name:'130', coldStart:25, baseTph:174 },
    { name:'150', coldStart:25, baseTph:193 },
    { name:'160', coldStart:25, baseTph:207 },
  ],
  lengths:[6, 12],
  orders:[
    { id:'ORD-101', grade:'B500', mold:'130', length:12, heats:8, buckets:null },
    { id:'ORD-102', grade:'SAE 1045', mold:'150', length:6, heats:4, buckets:3 },
    { id:'ORD-103', grade:'A615 Gr60', mold:'150', length:12, heats:8, buckets:null },
    { id:'ORD-104', grade:'SAE 1008', mold:'130', length:12, heats:6, buckets:null },
    { id:'ORD-105', grade:'42CrMo4', mold:'160', length:6, heats:4, buckets:3 },
    { id:'ORD-106', grade:'B500', mold:'130', length:6, heats:8, buckets:null },
  ],
  downtime:[{ line:'LF 2', at:'10:00', dur:90 }],
};
const tphKey = (mold, grade, len) => `${mold}|${grade}|${len}`;
function defaultTph(){
  const gf = { 'SAE 1045':.87, '42CrMo4':.85 }, lf = { 6:.97 }, t = {};
  for (const m of DEFAULT_LISTS.molds) for (const g of DEFAULT_LISTS.grades) for (const l of DEFAULT_LISTS.lengths)
    t[tphKey(m.name, g.code, l)] = Math.round(m.baseTph * (gf[g.code] || 1) * (lf[l] || 1));
  return t;
}

// ---------- configuration helpers ----------
const clone = o => JSON.parse(JSON.stringify(o));
const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
const getPath = (o, p) => p.split('.').reduce((a, k) => a == null ? undefined : a[k], o);
function setPath(o, p, v){ const ks = p.split('.'); let a = o; for (let i = 0; i < ks.length - 1; i++){ if (a[ks[i]] == null || typeof a[ks[i]] !== 'object') a[ks[i]] = {}; a = a[ks[i]]; } a[ks[ks.length - 1]] = v; }
const str = (v, max, def) => { const s = v == null ? '' : String(v).trim().slice(0, max); return s || def; };
const num = (v, lo, hi, def) => { if (v === '' || v == null) return def; const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def; };
function validTime(s){ const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim()); if (!m || +m[1] > 23 || +m[2] > 59) return null; return m[1].padStart(2, '0') + ':' + m[2]; }
const timeToMin = s => { const t = validTime(s); return t ? +t.slice(0, 2) * 60 + +t.slice(3) : 0; };
const minToTime = m => { m = ((Math.round(m) % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
function uniq(list, key, set){ const seen = new Set(); for (const x of list){ const base = key(x); let k = base, i = 2; while (seen.has(k)) k = `${base} (${i++})`; if (k !== base) set(x, k); seen.add(k); } return list; }

function sanitize(raw){
  raw = isObj(raw) ? raw : {};
  const D = DEFAULT_LISTS, out = { version:2, plant:{}, times:{}, buckets:{}, sim:{} };
  for (const f of FIELDS){ let v = num(getPath(raw, f.path), f.min, f.max, f.def); if (f.int) v = Math.round(v); setPath(out, f.path, v); }
  if (out.sim.breakdownDurMax < out.sim.breakdownDurMin) out.sim.breakdownDurMax = out.sim.breakdownDurMin;
  const list = (v, d) => (Array.isArray(v) ? v : clone(d)).filter(isObj);

  out.molds = list(raw.molds, D.molds).slice(0, 12).map((m, i) => ({ name:str(m.name, 12, 'M' + (i + 1)), coldStart:num(m.coldStart, 0, 600, 25), baseTph:num(m.baseTph, 1, 2000, 150) }));
  if (!out.molds.length) out.molds = clone(D.molds);
  uniq(out.molds, m => m.name, (m, k) => { m.name = k; });
  out.grades = list(raw.grades, D.grades).slice(0, 40).map((g, i) => ({ code:str(g.code, 16, 'G' + (i + 1)), group:str(g.group, 16, 'Default'), lfMin:num(g.lfMin, 1, 600, 35) }));
  if (!out.grades.length) out.grades = clone(D.grades);
  uniq(out.grades, g => g.code, (g, k) => { g.code = k; });
  out.lengths = [...new Set((Array.isArray(raw.lengths) ? raw.lengths : D.lengths).map(v => num(v, .5, 50, NaN)).filter(Number.isFinite).map(v => Math.round(v * 100) / 100))].sort((a, b) => a - b).slice(0, 8);
  if (!out.lengths.length) out.lengths = D.lengths.slice();
  const molds = out.molds.map(m => m.name), grades = out.grades.map(g => g.code);

  const rp = isObj(raw.plant) ? raw.plant : {};
  for (const L of LINE_TYPES){
    const mk = (x, i) => { const o = { name:str(x.name, 14, `${L.prefix} ${i + 1}`) };
      if (L.type === 'CC'){ o.molds = [...new Set((Array.isArray(x.molds) ? x.molds : molds).map(String))].filter(m => molds.includes(m)); if (!o.molds.length) o.molds = [molds[0]];
        o.initialMold = o.molds.includes(String(x.initialMold)) ? String(x.initialMold) : o.molds[0]; }
      return o; };
    const lines = list(rp[L.key], D.plant[L.key]).slice(0, L.max).map(mk);
    while (lines.length < L.min) lines.push(mk({}, lines.length));
    out.plant[L.key] = lines;
  }
  const allLines = LINE_TYPES.flatMap(L => out.plant[L.key]);
  uniq(allLines, x => x.name, (x, k) => { x.name = k; });

  const rt = raw.tph === undefined ? defaultTph() : (isObj(raw.tph) ? raw.tph : {});
  out.tph = {};
  for (const [k, v] of Object.entries(rt)){ const [m, g, l] = k.split('|'); const n = num(v, 1, 2000, NaN);
    if (molds.includes(m) && grades.includes(g) && out.lengths.includes(Number(l)) && Number.isFinite(n)) out.tph[tphKey(m, g, Number(l))] = n; }

  out.orders = list(raw.orders, D.orders).slice(0, 300).map((o, i) => ({
    id:str(o.id, 16, `ORD-${101 + i}`),
    grade: grades.includes(String(o.grade)) ? String(o.grade) : grades[0],
    mold: molds.includes(String(o.mold)) ? String(o.mold) : molds[0],
    length: out.lengths.includes(Number(o.length)) ? Number(o.length) : out.lengths[out.lengths.length - 1],
    heats: Math.round(num(o.heats, 0, 500, 1)),
    buckets: (o.buckets === '' || o.buckets == null) ? null : Math.round(num(o.buckets, 1, 6, 2)),
  }));
  const lineNames = allLines.map(x => x.name), rs = isObj(raw.sim) ? raw.sim : {};
  out.sim.downtime = list(rs.downtime, D.downtime).slice(0, 60).map(d => ({ line:String(d.line), at:validTime(d.at) || '08:00', dur:Math.round(num(d.dur, 5, 4320, 60)) })).filter(d => lineNames.includes(d.line));
  return out;
}
function defaults(){ return sanitize(null); }
const gradeOf = (cfg, code) => cfg.grades.find(g => g.code === code) || cfg.grades[0];
const moldOf = (cfg, name) => cfg.molds.find(m => m.name === name) || cfg.molds[0];
/** casting rate in t/h; an empty cell of the table falls back to the mold's base rate */
function tphFor(cfg, mold, grade, len){ const v = cfg.tph[tphKey(mold, grade, len)]; return v || moldOf(cfg, mold).baseTph; }
function castMinutes(cfg, mold, grade, len){ return Math.max(5, Math.round(cfg.plant.ladleTons / tphFor(cfg, mold, grade, len) * 60)); }
function groupsOf(cfg){ return [...new Set(cfg.grades.map(g => g.group))]; }
function groupColor(cfg, group){ const i = groupsOf(cfg).indexOf(group); return GROUP_COLORS[(i < 0 ? 0 : i) % GROUP_COLORS.length]; }
/** problems worth showing to the planner; the configuration still loads */
function validate(cfg){
  const w = [];
  for (const o of cfg.orders){ if (!cfg.plant.cc.some(c => c.molds.includes(o.mold))) w.push(`Order ${o.id}: no caster has mold ${o.mold}, its heats cannot be scheduled.`); }
  if (!cfg.orders.reduce((a, o) => a + o.heats, 0)) w.push('The order book is empty: there are no heats to schedule.');
  if (!cfg.plant.scrap.length) w.push('No scrap bucket lines: buckets are not scheduled and the EAFs never wait for scrap.');
  const used = new Set(cfg.plant.cc.flatMap(c => c.molds));
  for (const m of cfg.molds) if (!used.has(m.name)) w.push(`Mold ${m.name} is not installed on any caster.`);
  return w;
}
function encodeConfig(cfg){
  const bytes = new TextEncoder().encode(JSON.stringify(cfg)); let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function decodeConfig(s){
  try { const bin = atob(String(s).replace(/-/g, '+').replace(/_/g, '/')); const bytes = Uint8Array.from(bin, ch => ch.charCodeAt(0)); return JSON.parse(new TextDecoder().decode(bytes)); }
  catch (e) { return null; }
}

function mulberry32(a){ return function(){ a|=0; a=a+0x6D2B79F5|0; let t=Math.imul(a^a>>>15,1|a); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; }
const overlaps = (s0,e0,s1,e1) => s0 < e1 - 1e-9 && s1 < e0 - 1e-9;
const EPS = 1e-6;
/** latest start in [lo, hi] for a job of length d that fits between the busy intervals, or null */
function latestSlot(busy, lo, hi, d){
  if (hi < lo - EPS) return null;
  const free = s => busy.every(([bs, be]) => !overlaps(s, s + d, bs, be));
  const cands = [hi, ...busy.map(([bs]) => bs - d).filter(s => s <= hi + EPS && s >= lo - EPS)].sort((a, b) => b - a);
  for (const s of cands) if (free(s)) return s;
  return null;
}
/** earliest start at or after lo that fits */
function earliestSlot(busy, lo, d){
  const free = s => busy.every(([bs, be]) => !overlaps(s, s + d, bs, be));
  const cands = [lo, ...busy.map(([, be]) => be).filter(e => e >= lo - EPS)].sort((a, b) => a - b);
  for (const s of cands) if (free(s)) return s;
  return lo;
}

class Model {
  constructor(raw){
    const c = this.cfg = sanitize(raw);
    this.rng = mulberry32(c.sim.seed * 131 + 1);
    this.rows = [];
    for (const l of c.plant.scrap) this.rows.push({ id:l.name, type:'SCR' });
    for (const l of c.plant.eaf) this.rows.push({ id:l.name, type:'EAF', health:100 });
    for (const l of c.plant.lf) this.rows.push({ id:l.name, type:'LF' });
    for (const l of c.plant.cc) this.rows.push({ id:l.name, type:'CC', health:100, mold:l.initialMold, molds:l.molds.slice(), group:null });
    this.now = 0; this.finished = false;
    this.heats = []; this.backlog = []; this.blocks = [];
    this.nextHeat = 101; this.nextSeq = 1;
    this.stats = { cast:0, tons:0, coldStarts:0, breaks:0, forcedRepairs:0, forcedTundish:0, repairs:0, tundishChanges:0, moldChanges:0, drains:0, eafDrains:0, eafColdStarts:0, breakdowns:0, buckets:0, eafHoldMin:0, ladleWaitMin:0 };
    this.log = []; this.listeners = [];
    for (const d of c.sim.downtime){ const r = this.rows.findIndex(x => x.id === d.line); if (r < 0) continue;
      const start = ((timeToMin(d.at) - c.sim.startMin) % 1440 + 1440) % 1440;
      if (start < c.sim.horizonMin) this.blocks.push(this.mkBlock('DOWNTIME', r, start, d.dur, { movable:false, removable:false })); }
    this.breakdownTimes = []; // sudden breakdowns, hidden until they happen
    for (let i = 0; i < c.sim.breakdowns; i++){ const row = Math.floor(this.rng() * this.rows.length), t = 60 + this.rng() * Math.max(0, c.sim.horizonMin - 180);
      const dur = c.sim.breakdownDurMin + this.rng() * (c.sim.breakdownDurMax - c.sim.breakdownDurMin);
      this.breakdownTimes.push({ t:Math.round(t), row, dur:Math.max(5, Math.round(dur / 5) * 5) }); }
    this.breakdownTimes.sort((a, b) => a.t - b.t);
    for (const o of c.orders) for (let i = 0; i < o.heats; i++) this.backlog.push(this.mkHeat(o));
    this.replan();
  }
  get queue(){ return this.backlog.slice(0, this.cfg.sim.queueSize); }

  // ---------- events ----------
  on(fn){ this.listeners.push(fn); }
  emit(text, cls, data){ const e = Object.assign({ t:this.now, text, cls:cls||'' }, data||{}); this.log.unshift(e); if (this.log.length > 120) this.log.pop(); for (const fn of this.listeners) fn(e); return e; }
  clock(m){ return minToTime(this.cfg.sim.startMin + Math.floor(m)); }
  day(m){ return Math.floor((this.cfg.sim.startMin + m) / 1440) + 1; }
  snap(m){ return Math.round(m / this.cfg.sim.snap) * this.cfg.sim.snap; }

  // ---------- factories ----------
  eafDurFor(buckets){ const c = this.cfg; return Math.max(5, c.times.eafTapToTap + (buckets - c.buckets.defaultPerHeat) * c.buckets.eafPerExtraBucket); }
  mkHeat(o){
    const c = this.cfg, g = gradeOf(c, o.grade), buckets = o.buckets || c.buckets.defaultPerHeat;
    const h = { id:this.nextHeat, name:'H' + this.nextHeat, order:o.id, grade:g.code, group:g.group, mold:o.mold, length:o.length, tons:c.plant.ladleTons, buckets, placed:false, done:false, stages:{} };
    this.nextHeat++;
    const nom = { EAF:this.eafDurFor(buckets), LF:g.lfMin, CC:castMinutes(c, o.mold, g.code, o.length) };
    for (const t of ORDER) h.stages[t] = { type:t, heat:h, row:-1, start:null, dur:nom[t], userDur:nom[t], nomDur:nom[t], minDur:nom[t], state:'queued', flags:[], seq:this.nextSeq++, mold:o.mold, group:g.group };
    return h;
  }
  mkBlock(kind, row, start, dur, extra){
    const self = this;
    const b = Object.assign({ id:this.nextSeq, seq:this.nextSeq, isBlock:true, kind, type:kind, row, start, dur, heat:null, flags:[], applied:false, counted:false,
      started:false, movable:true, removable:true, forced:false, derived:false, late:false }, extra||{});
    this.nextSeq++;
    // a block runs only once tick() has started it, which waits until its line is free
    Object.defineProperty(b, 'state', { get(){ return !b.started ? 'planned' : b.start + b.dur <= self.now + EPS ? 'done' : 'running'; } });
    Object.defineProperty(b, 'actualEnd', { get(){ return b.start + b.dur; } });
    return b;
  }
  blockLabel(b){
    const d = Math.round(b.dur) + "'";
    switch (b.kind){
      case 'TD': return (b.forced ? 'FORCED TUNDISH ' : 'TUNDISH ') + d;
      case 'REPAIR': return (b.forced ? 'FORCED REPAIR ' : 'REFRACTORY ') + d;
      case 'MOLD': return `MOLD → ${b.mold} ` + d;
      case 'DRAIN': return 'DRAIN ' + d;
      case 'EDRAIN': return 'EMPTY FURNACE ' + d;
      case 'BUCKET': return `${b.heat.name} B${b.k + 1}`;
      case 'BREAKDOWN': return 'BREAKDOWN ' + d;
      case 'DOWNTIME': return 'MAINTENANCE ' + d;
    }
    return b.kind;
  }
  toolDur(kind){ return this.cfg.times[TOOLS[kind].durKey]; }

  // ---------- queries ----------
  stEnd(st){
    if (st.state === 'done') return st.actualEnd;
    if (st.state === 'running') return Math.max(st.start + st.dur, this.now);
    return st.start + st.dur;
  }
  rowsOfType(type){ return this.rows.map((r,i) => r.type===type ? i : -1).filter(i => i >= 0); }
  ccAllows(r, mold){ const row = this.rows[r]; return !!row && row.type === 'CC' && row.molds.includes(mold); }
  rowPieces(r, exclude){
    const out = [];
    for (const h of this.heats){ if (!h.placed || h === exclude) continue;
      for (const t of ORDER){ const st = h.stages[t]; if (st.row === r) out.push(st); } }
    for (const b of this.blocks) if (b.row === r && b !== exclude) out.push(b);
    return out.sort((a,b) => a.start - b.start || a.seq - b.seq);
  }
  rowIdle(r, except){ return !this.rowPieces(r).some(p => p !== except && p.state === 'running'); }
  rowFree(r, start, end, exclude){ return this.rowPieces(r, exclude).every(p => (p.derived && p.state === 'planned') || !overlaps(start, end, p.start, this.stEnd(p))); }
  pickRow(type, start, dur, exclude, heat){
    let rows = this.rowsOfType(type);
    if (type === 'CC' && heat){ rows = rows.filter(r => this.ccAllows(r, heat.mold)); if (!rows.length) return this.rowsOfType('CC')[0];
      const same = rows.filter(r => this.rowMoldAtEnd(r) === heat.mold);
      for (const r of same) if (this.rowFree(r, start, start + dur, exclude)) return r; }
    for (const r of rows) if (this.rowFree(r, start, start + dur, exclude)) return r;
    return rows[0];
  }
  rowMoldAtEnd(r){ let m = this.rows[r].mold; for (const p of this.rowPieces(r)){ if (p.isBlock && p.kind === 'MOLD') m = p.mold; else if (!p.isBlock) m = p.mold; } return m; }
  pieceAt(row, t){ for (const p of this.rowPieces(row)) if (t >= p.start && t <= this.stEnd(p)) return p; return null; }
  wearFor(type){ return 100 / (type === 'EAF' ? this.cfg.times.refractoryLife : this.cfg.times.tundishLife); }
  bucketsOf(h){ return this.blocks.filter(b => b.kind === 'BUCKET' && b.heat === h); }
  /** buckets a heat needs: its own plus the extra scrap of a cold start in an empty furnace */
  bucketsNeeded(h){ return h.buckets + (h.stages.EAF.startup ? this.cfg.buckets.eafColdExtraBuckets : 0); }

  // ---------- placing heats ----------
  computeTriple(heat, dropType, dropRow, startAtDrop){
    if (!ORDER.includes(dropType)) return null;
    const t = this.cfg.times, d = heat.stages, p = {};
    if (dropType === 'EAF'){ p.EAF = startAtDrop; p.LF = p.EAF + d.EAF.dur + t.gapEL; p.CC = p.LF + d.LF.minDur + t.gapLC; }
    else if (dropType === 'LF'){ p.LF = startAtDrop; p.EAF = p.LF - t.gapEL - d.EAF.dur; p.CC = p.LF + d.LF.minDur + t.gapLC; }
    else { p.CC = startAtDrop; p.LF = p.CC - t.gapLC - d.LF.minDur; p.EAF = p.LF - t.gapEL - d.EAF.dur; }
    return ORDER.map(s => ({ type:s, dur: s === 'LF' ? d.LF.minDur : d[s].dur, start:p[s], row: s === dropType ? dropRow : this.pickRow(s, p[s], d[s].dur, heat, heat) }));
  }
  piecesValid(pieces, exclude){
    const heat = exclude && exclude.stages ? exclude : null;
    return pieces.every(p => p.start >= this.now - EPS && this.rowFree(p.row, p.start, p.start + p.dur, exclude) && (!heat || p.type !== 'CC' || this.ccAllows(p.row, heat.mold)));
  }
  slideLeft(pieces, exclude){
    let d = Infinity;
    for (const p of pieces){ let wall = this.now;
      for (const q of this.rowPieces(p.row, exclude)){ if (q.derived && q.state === 'planned') continue; const e = this.stEnd(q); if (e <= p.start + EPS && e > wall) wall = e; }
      d = Math.min(d, p.start - wall); }
    return Math.max(0, d);
  }
  placeHeat(heat, pieces){
    const d = this.slideLeft(pieces, heat);
    for (const p of pieces){ const st = heat.stages[p.type]; st.row = p.row; st.start = p.start - d; st.dur = p.dur; st.userDur = p.dur; st.state = 'planned'; }
    heat.placed = true;
    const qi = this.backlog.indexOf(heat); if (qi >= 0) this.backlog.splice(qi, 1);
    if (!this.heats.includes(heat)) this.heats.push(heat);
    this.emit(`${heat.name} (${heat.order}) scheduled · ${this.rows[heat.stages.CC.row].id} at ${this.clock(heat.stages.CC.start)}`, '', { kind:'place', heat:heat.name, slid:d });
    this.replan();
    return d;
  }
  unplaceHeat(heat){
    if (!heat.placed || ORDER.some(t => heat.stages[t].state !== 'planned')) return false;
    heat.placed = false;
    for (const t of ORDER){ const st = heat.stages[t]; st.state = 'queued'; st.start = null; st.row = -1; st.dur = st.nomDur; st.userDur = st.nomDur; st.flags = []; st.startup = false; st.coldCause = null; }
    this.heats.splice(this.heats.indexOf(heat), 1);
    let i = this.backlog.findIndex(h => h.id > heat.id); if (i < 0) i = this.backlog.length;
    this.backlog.splice(i, 0, heat);
    this.emit(`${heat.name} back in the queue`, '', { kind:'unplace', heat:heat.name });
    this.replan();
    return true;
  }
  /** changes the number of scrap buckets of a heat whose EAF has not started; the EAF time follows */
  setBuckets(heat, n){
    const E = heat.stages.EAF; n = Math.max(1, Math.min(6, Math.round(n)));
    if (n === heat.buckets || (E.state !== 'queued' && E.state !== 'planned')) return false;
    const delta = this.eafDurFor(n) - this.eafDurFor(heat.buckets);
    heat.buckets = n; E.nomDur += delta; E.minDur += delta; E.userDur = Math.max(E.nomDur, E.userDur + delta); E.dur = E.userDur;
    this.emit(`${heat.name} · ${n} bucket${n === 1 ? '' : 's'} · EAF ${E.nomDur} min`, '', { kind:'buckets' });
    if (heat.placed) this.replan();
    return true;
  }
  /** drops the given (or first) queued heat as early as possible, preferring a caster with the same mold */
  autoPlaceNext(heat){
    heat = heat || this.backlog[0]; if (!heat) return null;
    const ccRows = this.rowsOfType('CC').filter(r => this.ccAllows(r, heat.mold));
    if (!ccRows.length){ this.emit(`${heat.name}: no caster has mold ${heat.mold}`, 'bad'); return null; }
    const pref = ccRows.filter(r => this.rowMoldAtEnd(r) === heat.mold).concat(ccRows.filter(r => this.rowMoldAtEnd(r) !== heat.mold));
    let best = null;
    for (const r of pref){
      for (let t = this.snap(this.now); t < this.now + this.cfg.sim.windowMin * 3; t += this.cfg.sim.snap){
        const p = this.computeTriple(heat, 'CC', r, t); if (!this.piecesValid(p, heat)) continue;
        const start = p[2].start - this.slideLeft(p, heat);
        if (!best || start < best.start - EPS) best = { p, start }; break; }
      if (best && this.rowMoldAtEnd(r) === heat.mold) break;
    }
    return best ? this.placeHeat(heat, best.p) : null;
  }

  // ---------- planner blocks: repair, furnace drain, tundish change, caster drain ----------
  placeTool(kind, row, start){
    const tool = TOOLS[kind]; if (!tool) return null;
    const dur = this.toolDur(kind);
    if (this.rows[row].type !== tool.rowType || start < this.now - EPS) return null;
    const piece = [{ row, start, dur }];
    let b;
    if (this.piecesValid(piece)){ const d = this.slideLeft(piece); b = this.mkBlock(kind, row, start - d, dur); b.slid = d; this.blocks.push(b); }
    else { // dropped over the plan: insert before the piece under the cursor and push the rest of the row right
      const at = this.rowPieces(row).find(p => p.state === 'planned' && !(p.isBlock && !p.movable && !p.derived) && this.stEnd(p) > start);
      if (!at) return null;
      b = this.mkBlock(kind, row, at.start, dur); b.slid = 0;
      for (const p of this.rowPieces(row)) if (p.state === 'planned' && p.start >= at.start - EPS && !(p.isBlock && !p.movable && !p.derived)) p.start += dur;
      this.blocks.push(b); }
    this.emit(`${tool.label} planned on ${this.rows[row].id} at ${this.clock(b.start)}`, '', { kind:'placeTool', tool:kind, slid:b.slid });
    this.replan();
    return b;
  }
  /** true when a planner block dropped at `start` would be inserted into the plan (pushing the rest of the row) */
  canInsertTool(row, start){ return start >= this.now - EPS && this.rowPieces(row).some(p => p.state === 'planned' && !(p.isBlock && !p.movable && !p.derived) && this.stEnd(p) > start); }
  /** puts a planner block right after the last piece of the row */
  autoPlaceTool(kind, row){
    const tool = TOOLS[kind]; if (!tool) return null;
    if (row == null) row = this.rowsOfType(tool.rowType)[0];
    const dur = this.toolDur(kind);
    const last = this.rowPieces(row).reduce((m,p) => Math.max(m, this.stEnd(p)), this.now);
    for (let t = this.snap(last); t < this.now + this.cfg.sim.windowMin * 3; t += this.cfg.sim.snap) if (this.piecesValid([{ row, start:t, dur }])) return this.placeTool(kind, row, t);
    return null;
  }
  toolName(b){ return TOOLS[b.kind] ? TOOLS[b.kind].label : b.kind; }
  removeBlock(b){ if (!b.removable || b.state !== 'planned') return false; this.blocks.splice(this.blocks.indexOf(b), 1); this.emit(`${this.toolName(b)} removed`, '', { kind:'removeTool' }); this.replan(); return true; }
  blockMoveValid(b, delta, row){ const s = b.start + delta; const r = row == null ? b.row : row; return b.movable && b.state === 'planned' && this.rows[r].type === this.rows[b.row].type && s >= this.now - EPS && this.rowFree(r, s, s + b.dur, b); }
  moveBlock(b, delta, row){ if (!this.blockMoveValid(b, delta, row)) return false; b.start += delta; if (row != null) b.row = row; this.emit(`${this.toolName(b)} moved to ${this.rows[b.row].id} ${this.clock(b.start)}`, '', { kind:'moveBlock' }); this.replan(); return true; }

  // ---------- moving and stretching ----------
  /** handle: 'EAF' moves the EAF, 'CC' moves the caster piece, 'LF' moves the whole heat. The LF is derived. rowTo: optional new row for the handle's stage. */
  previewMove(heat, handle, delta, rowTo){
    const E = heat.stages.EAF, L = heat.stages.LF, C = heat.stages.CC, t = this.cfg.times;
    if (C.state !== 'planned') return null;
    const eMov = E.state === 'planned' && (handle === 'EAF' || handle === 'LF');
    if (handle === 'EAF' && !eMov) return null;
    const cMov = handle === 'CC' || handle === 'LF';
    const eRow = (handle === 'EAF' && rowTo != null && this.rows[rowTo].type === 'EAF') ? rowTo : E.row;
    const cRow = (handle === 'CC' && rowTo != null && this.ccAllows(rowTo, heat.mold)) ? rowTo : C.row;
    const lRow = (handle === 'LF' && rowTo != null && this.rows[rowTo].type === 'LF' && L.state === 'planned') ? rowTo : L.row;
    const eS = eMov ? E.start + delta : E.start, eDur = E.userDur + this.startupPart(E);
    const cS = cMov ? C.start + delta : C.start, cDur = C.dur;
    const eEnd = E.state === 'planned' ? eS + eDur : this.stEnd(E);
    const lS = L.state === 'planned' ? eEnd + t.gapEL : L.start;
    const lDur = Math.min(cS - t.gapLC - lS, L.minDur + t.lfMaxHold);
    return { eS, eDur, eRow, lS, lDur, lRow, cS, cDur, cRow, eChanged: eMov || eRow !== E.row, cChanged: cMov || cRow !== C.row, lChanged: lRow !== L.row };
  }
  /** stretch the EAF (no limit) or the caster piece (up to ccStretchPct). If the EAF grows and the LF has no slack, the caster piece is pushed. */
  previewResize(heat, type, newDur){
    const E = heat.stages.EAF, L = heat.stages.LF, C = heat.stages.CC, t = this.cfg.times;
    const st = heat.stages[type];
    if (type === 'LF' || st.state === 'done' || st.state === 'queued') return null;
    const sp = this.startupPart(st);
    newDur = Math.max(st.nomDur + sp, newDur);
    if (type === 'CC') newDur = Math.min(newDur, Math.round(st.nomDur * (1 + t.ccStretchPct / 100)) + sp);
    if (st.state === 'running' && st.start + newDur <= this.now) newDur = this.now - st.start + this.cfg.sim.snap;
    if (type === 'CC') return { eS:E.start, eDur:E.userDur + this.startupPart(E), eRow:E.row, lS:L.start, lDur:L.dur, lRow:L.row, cS:C.start, cDur:newDur, cRow:C.row, eChanged:false, cChanged:true, lChanged:false };
    const eEnd = E.start + newDur, lS = L.state === 'planned' ? eEnd + t.gapEL : L.start;
    let cS = C.start, lDur = Math.min(cS - t.gapLC - lS, L.minDur + t.lfMaxHold);
    if (lDur < L.minDur && C.state === 'planned'){ cS = lS + L.minDur + t.gapLC; lDur = L.minDur; }
    return { eS:E.start, eDur:newDur, eRow:E.row, lS, lDur, lRow:L.row, cS, cDur:C.dur, cRow:C.row, eChanged:true, cChanged: cS !== C.start, lChanged:false };
  }
  previewValid(heat, pv){
    if (!pv) return false;
    const E = heat.stages.EAF, L = heat.stages.LF, C = heat.stages.CC;
    if (pv.eChanged){ if (E.state === 'planned' && pv.eS < this.now - EPS) return false; if (!this.rowFree(pv.eRow, pv.eS, pv.eS + pv.eDur, heat)) return false; }
    if (pv.cChanged){ if (C.state === 'planned' && pv.cS < this.now - EPS) return false; if (!this.ccAllows(pv.cRow, heat.mold)) return false; if (!this.rowFree(pv.cRow, pv.cS, pv.cS + pv.cDur, heat)) return false; }
    if (pv.lDur < L.minDur - EPS) return false;
    if (L.state === 'planned' && !this.rowFree(pv.lRow, pv.lS, pv.lS + pv.lDur, heat)) return false;
    return true;
  }
  applyPreview(heat, pv){
    const E = heat.stages.EAF, L = heat.stages.LF, C = heat.stages.CC;
    if (pv.eChanged){ E.start = pv.eS; E.userDur = pv.eDur - this.startupPart(E); E.dur = pv.eDur; E.row = pv.eRow; if (E.state === 'running') E.actualEnd = E.start + Math.max(5, Math.round(E.dur * E.varFactor)); }
    if (L.state === 'planned'){ L.start = pv.lS; L.row = pv.lRow; }
    L.dur = pv.lDur;
    if (pv.cChanged){ C.start = pv.cS; C.dur = pv.cDur; C.userDur = pv.cDur - this.startupPart(C); C.row = pv.cRow; if (C.state === 'running') C.actualEnd = C.start + Math.max(5, Math.round(C.dur * C.varFactor)); }
    this.replan();
  }
  moveHeat(heat, handle, delta, rowTo){
    const pv = this.previewMove(heat, handle, delta, rowTo);
    if (!this.previewValid(heat, pv)) return false;
    this.applyPreview(heat, pv);
    this.emit(`${heat.name} ${handle === 'LF' ? 'moved' : handle + ' moved'} ${delta > 0 ? '+' : ''}${delta} min · LF ${Math.round(heat.stages.LF.dur)} min`, '', { kind:'move' });
    return true;
  }
  resizeStage(heat, type, newDur){
    const pv = this.previewResize(heat, type, newDur);
    if (!this.previewValid(heat, pv)) return false;
    this.applyPreview(heat, pv);
    this.emit(`${heat.name} ${type} set to ${Math.round(type === 'EAF' ? pv.eDur : pv.cDur)} min${type === 'EAF' && pv.cChanged ? ' · caster pushed' : ''}`, '', { kind:'resize' });
    return true;
  }

  // ---------- planning: derived blocks + constraints ----------
  replan(){
    for (let i = 0; i < 2; i++){ this.deriveEafCold(); this.deriveBuckets(); this.deriveCasterBlocks(); this.resolveConstraints(); }
    this.deriveBuckets(); this.markLate();
  }
  /** scrap buckets: bucket k of a heat must be ready at EAF start + k × rechargeEvery. Planned buckets are rebuilt
      every time, latest due first, each as late as possible within maxLeadMin of its due time (just in time). */
  deriveBuckets(){
    const B = this.cfg.buckets, scr = this.rowsOfType('SCR');
    this.blocks = this.blocks.filter(b => !(b.kind === 'BUCKET' && b.state === 'planned'));
    if (!scr.length) return;
    const busy = new Map(scr.map(r => [r, this.rowPieces(r).filter(p => !(p.derived && p.state === 'planned')).map(p => [p.start, this.stEnd(p)])]));
    const jobs = [];
    for (const h of this.heats){ if (!h.placed) continue; const E = h.stages.EAF; if (E.state === 'done') continue;
      const have = new Set(this.bucketsOf(h).map(b => b.k));
      for (let k = 0; k < this.bucketsNeeded(h); k++) if (!have.has(k)) jobs.push({ h, k, due:E.start + k * B.rechargeEvery }); }
    jobs.sort((a, b) => b.due - a.due || b.h.id - a.h.id || b.k - a.k);
    const d = B.prepMin;
    for (const j of jobs){
      const lo = Math.max(this.now, j.due - B.maxLeadMin - d), hi = j.due - d;
      let best = null;
      for (const r of scr){ const s = latestSlot(busy.get(r), lo, hi, d); if (s != null && (!best || s > best.s + EPS)) best = { r, s }; }
      if (!best) for (const r of scr){ const s = earliestSlot(busy.get(r), Math.max(this.now, lo), d); if (!best || s < best.s - EPS) best = { r, s }; }
      const b = this.mkBlock('BUCKET', best.r, best.s, d, { derived:true, movable:false, removable:false, heat:j.h, k:j.k, due:j.due });
      b.late = best.s + d > j.due + EPS;
      busy.get(best.r).push([best.s, best.s + d]);
      this.blocks.push(b);
    }
  }
  /** an EAF heat is a cold start (no hot heel: more scrap, longer melting) after a furnace drain, a forced repair,
      or when the furnace stood idle longer than eafColdIdleMin. The furnace is assumed to hold a heel at the start. */
  deriveEafCold(){
    const t = this.cfg.times;
    for (const r of this.rowsOfType('EAF')){
      let empty = null, prevEnd = 0;
      for (const p of this.rowPieces(r)){
        if (p.isBlock){ if (p.kind === 'EDRAIN') empty = 'drain'; else if (p.kind === 'REPAIR' && p.forced) empty = 'repair'; continue; }
        if (p.state === 'planned'){
          const idle = t.eafColdIdleMin > 0 && p.start - prevEnd > t.eafColdIdleMin + EPS ? 'idle' : null;
          this.setStartup(p, empty || idle); }
        empty = null; prevEnd = this.stEnd(p); } }
  }
  /** mold changes, flying tundish changes for a grade-group switch and cold starts follow from the caster sequence */
  deriveCasterBlocks(){
    const t = this.cfg.times;
    const old = this.blocks.filter(b => b.derived && b.kind !== 'BUCKET' && b.state === 'planned');
    this.blocks = this.blocks.filter(b => !(b.derived && b.kind !== 'BUCKET' && b.state === 'planned'));
    for (const r of this.rowsOfType('CC')){
      const row = this.rows[r];
      let mold = row.mold, group = row.group, prevEnd = null, prevCC = null, stopped = 'first';
      for (const p of this.rowPieces(r)){
        if (p.isBlock){
          if (p.kind === 'MOLD'){ mold = p.mold; stopped = 'mold'; group = null; }
          else if (p.kind === 'DRAIN'){ stopped = 'drain'; group = null; }
          else if (p.kind === 'TD'){ group = null; if (p.forced) stopped = 'stop'; }
          else if (p.kind === 'BREAKDOWN' || p.kind === 'DOWNTIME'){ if (!stopped) stopped = 'stop'; }
          prevEnd = this.stEnd(p); prevCC = null; continue; }
        if (p.state !== 'planned'){ mold = p.mold; group = p.group; prevEnd = this.stEnd(p); prevCC = p; stopped = null; continue; }
        let need = null;
        if (p.mold !== mold) need = { kind:'MOLD', dur:t.moldChangeDur, mold:p.mold };
        else if (!stopped && group && p.group !== group) need = { kind:'TD', dur:t.tdDur };
        if (need){
          const key = `${need.kind}:${r}:${p.heat.name}`;
          let b = old.find(o => o.key === key);
          const start = Math.max(prevEnd == null ? this.now : prevEnd, this.now, p.start - need.dur);
          if (!b) b = this.mkBlock(need.kind, r, start, need.dur, { derived:true, movable:false, removable:false, key, mold:need.mold });
          else { b.start = start; b.dur = need.dur; b.row = r; }
          this.blocks.push(b);
          if (p.start < b.start + b.dur) p.start = b.start + b.dur;
          if (need.kind === 'MOLD'){ mold = need.mold; stopped = 'mold'; }
          group = null; prevEnd = b.start + b.dur; prevCC = null; }
        let cause = stopped;
        if (!cause && prevEnd != null){
          let gap = p.start - prevEnd;
          if (gap > t.seqGapTol && prevCC) gap = this.slowChainToClose(r, prevCC, gap);
          if (gap > t.seqGapTol) cause = 'gap'; }
        this.setStartup(p, cause);
        mold = p.mold; group = p.group; prevEnd = p.start + p.dur; prevCC = p; stopped = null;
      }
    }
  }
  coldStartFor(mold){ return moldOf(this.cfg, mold).coldStart; }
  /** extra time of a cold start: per mold on a caster; extra melting plus the extra buckets in an EAF */
  startupPart(p){ if (!p.startup) return 0; const c = this.cfg;
    return p.type === 'EAF' ? c.times.eafColdExtraMin + c.buckets.eafColdExtraBuckets * c.buckets.eafPerExtraBucket : this.coldStartFor(p.mold); }
  castDur(p){ return p.dur - this.startupPart(p); }
  setStartup(p, cause){ p.coldCause = cause || null; if (!!p.startup === !!cause) return; p.startup = !!cause; p.dur = p.userDur + this.startupPart(p); }
  /** slows down the back-to-back chain of caster heats ending at `last` (up to ccStretchPct each) to absorb `gap`; returns the gap left */
  slowChainToClose(r, last, gap){
    const t = this.cfg.times, ps = this.rowPieces(r), chain = [];
    for (let i = ps.indexOf(last); i >= 0; i--){ const q = ps[i];
      if (q.isBlock || q.state === 'done') break;
      if (chain.length && ps[i + 1].start - this.stEnd(q) > t.seqGapTol) break;
      chain.unshift(q); }
    let shift = 0;
    for (const q of chain){
      q.start += shift;
      const maxDur = Math.round(q.nomDur * (1 + t.ccStretchPct / 100)), room = Math.max(0, maxDur - this.castDur(q));
      const add = Math.min(room, gap - shift);
      if (add > 0){ q.dur += add; q.userDur += add; shift += add; if (!q.flags.includes('slowed')) q.flags.push('slowed'); }
      if (q.state === 'running') q.actualEnd = Math.max(q.actualEnd, q.start + q.dur);
    }
    return gap - shift;
  }
  resolveConstraints(){
    const t = this.cfg.times, rec = this.cfg.buckets.rechargeEvery;
    const sig = () => { let s = 0, i = 1; for (const h of this.heats){ if (!h.placed) continue; for (const k of ORDER){ const st = h.stages[k]; s += (st.start * 7 + st.dur) * (i++ % 97 + 1); } } for (const b of this.blocks) s += (b.start * 7 + b.dur) * (i++ % 97 + 1); return s; };
    let last = sig();
    for (let it = 0; it < 8; it++){
      // 1. planned EAF back to its own length and not before its scrap is ready; LF starts when the ladle arrives
      for (const h of this.heats){ if (!h.placed) continue; const E = h.stages.EAF, L = h.stages.LF;
        if (E.state === 'planned'){ E.dur = E.userDur + this.startupPart(E);
          let need = E.start; for (const b of this.bucketsOf(h)) need = Math.max(need, b.start + b.dur - b.k * rec);
          if (need > E.start + EPS){ E.start = need; if (!E.flags.includes('scrap')) E.flags.push('scrap'); } }
        if (L.state === 'planned') L.start = this.stEnd(E) + t.gapEL; }
      // 2. nothing overlaps inside a row: planned pieces are pushed right
      this.pushRows();
      // 3. if the LF got pushed the EAF holds the steel; LF lasts until the caster is ready; caster waits for the LF
      for (const h of this.heats){ if (!h.placed) continue; const E = h.stages.EAF, L = h.stages.LF, C = h.stages.CC;
        if (L.state === 'planned'){ const hold = L.start - t.gapEL - (E.start + E.dur);
          if (hold > EPS){ E.dur += hold; if (E.state === 'running') E.actualEnd = Math.max(E.actualEnd, E.start + E.dur); } }
        if (L.state === 'planned' || L.state === 'running'){
          const minEnd = L.start + (L.state === 'running' ? Math.max(L.minDur, L.actualMin || 0) : L.minDur);
          const wanted = C.state === 'planned' ? C.start - t.gapLC : minEnd;
          L.dur = Math.min(Math.max(minEnd, wanted), minEnd + t.lfMaxHold) - L.start;
          if (L.state === 'running') L.actualEnd = Math.max(L.start + (L.actualMin || L.minDur), L.start + L.dur); }
        if (C.state === 'planned'){ const min = this.stEnd(L) + t.gapLC; if (C.start < min) C.start = min; } }
      // 4. an EAF that now holds steel longer may reach into the next piece of its row
      this.pushRows();
      const now = sig(); if (Math.abs(now - last) < 1e-6) break; last = now;
    }
  }
  pushRows(){
    for (let r = 0; r < this.rows.length; r++){
      for (let pass = 0; pass < 6; pass++){ const ps = this.rowPieces(r); let moved = false;
        for (let i = 0; i < ps.length; i++){ const p = ps[i]; if (p.state !== 'planned' || (p.isBlock && !p.movable && !p.derived)) continue;
          for (let j = 0; j < ps.length; j++){ if (i === j) continue; const q = ps[j], qe = this.stEnd(q);
            const qFixed = q.state !== 'planned' || (q.isBlock && !q.movable && !q.derived);
            const qFirst = q.start < p.start - EPS || (Math.abs(q.start - p.start) <= EPS && q.seq < p.seq);
            if (overlaps(p.start, p.start + p.dur, q.start, qe) && (qFixed || qFirst)){ p.start = qe; moved = true; } } }
        if (!moved) break; } }
  }
  /** marks pieces that will trigger a forced stop: EAF heats beyond refractory health, caster heats beyond tundish health */
  markLate(){
    const scan = (type, kind) => {
      for (const r of this.rowsOfType(type)){ let health = this.rows[r].health; const wear = this.wearFor(type);
        for (const p of this.rowPieces(r)){
          if (p.isBlock){ if (p.kind === kind && p.state !== 'done') health = 100; continue; }
          if (p.state !== 'planned') continue;
          if (type === 'CC' && p.startup) health = 100; // a cold start uses a new tundish
          p.late = health < wear - EPS; health = Math.max(0, health - wear); } } };
    scan('EAF', 'REPAIR'); scan('CC', 'TD');
  }

  // ---------- execution ----------
  startStage(h, st){
    const t = this.cfg.times, s = this.stats, row = this.rows[st.row];
    if (st.type === 'CC'){
      const prev = this.rowPieces(st.row).filter(p => p !== st && this.stEnd(p) <= st.start + EPS && p.state !== 'planned').sort((a,b) => this.stEnd(b) - this.stEnd(a))[0];
      const prevOk = prev && (!prev.isBlock || (prev.kind === 'TD' && !prev.forced));
      if (prev && !st.startup && (!prevOk || st.start - this.stEnd(prev) > t.seqGapTol)) this.setStartup(st, prev.isBlock && prev.kind === 'DRAIN' ? 'drain' : 'gap'); // broken at run time (variation, breakdown)
      if (st.startup){ s.coldStarts++; row.health = 100;
        if (st.coldCause === 'gap' || st.coldCause === 'stop'){ s.breaks++; st.flags.push('break'); this.emit(`${row.id} cold start before ${h.name} · sequence broken`, 'bad', { kind:'break' }); }
        else this.emit(`${row.id} cold start before ${h.name}`, '', { kind:'coldStart' }); } }
    st.state = 'running'; st.actualStart = st.start;
    const vp = this.cfg.sim.variationPct, v = vp ? (this.rng() * 2 - 1) * vp / 100 : 0;
    st.varFactor = 1 + v;
    if (st.type === 'LF'){
      st.actualMin = Math.max(5, Math.round(st.minDur * st.varFactor));
      st.actualEnd = Math.max(st.start + st.actualMin, st.start + st.dur);
    } else st.actualEnd = st.start + Math.max(5, Math.round(st.dur * st.varFactor));
    if (st.type === 'EAF' && st.startup){ s.eafColdStarts++; this.emit(`${row.id} empty furnace (${{ drain:'drained', repair:'after forced repair', idle:'idle too long' }[st.coldCause] || st.coldCause}) · cold start for ${h.name} · +${this.startupPart(st)} min, ${this.bucketsNeeded(h)} buckets`, 'warn', { kind:'eafCold' }); }
    if (st.type === 'EAF'){ const wear = this.wearFor('EAF'); row.health = Math.max(0, row.health - wear); if (row.health < wear - EPS) this.emit(`${row.id} refractory at ${Math.round(row.health)}% · repair before the next heat`, 'warn', { kind:'refractoryLow' }); }
    if (st.type === 'CC'){
      const L = h.stages.LF, wait = L.state === 'done' ? st.start - (L.actualEnd + t.gapLC) : 0;
      if (wait > EPS){ s.ladleWaitMin += wait; st.flags.push('wait'); this.emit(`${h.name} ladle waited ${Math.round(wait)} min at ${row.id}`, 'warn', { kind:'wait' }); }
      const wear = this.wearFor('CC'); row.health = Math.max(0, row.health - wear); row.mold = st.mold; row.group = st.group;
      if (row.health < wear - EPS) this.emit(`${row.id} tundish at ${Math.round(row.health)}% · change before the next heat`, 'warn', { kind:'tundishLow' });
    }
    return true;
  }
  finishStage(h, st){
    const t = this.cfg.times, s = this.stats;
    if (st.type === 'CC'){ // keep casting slowly if the next heat is close: back to back
      const next = this.rowPieces(st.row).find(p => p !== st && p.start >= st.start && !p.isBlock && p.state === 'planned');
      const maxDur = Math.round(st.nomDur * (1 + t.ccStretchPct / 100)) + this.startupPart(st);
      if (next && next.start > this.now + EPS && next.start - st.start <= maxDur + EPS){ st.dur = next.start - st.start; st.userDur = st.dur - this.startupPart(st); st.actualEnd = next.start; if (!st.flags.includes('slowed')) st.flags.push('slowed'); return; } }
    st.state = 'done';
    if (st.type === 'EAF'){ const extra = st.dur - st.nomDur - this.startupPart(st); if (extra > EPS){ s.eafHoldMin += extra; if (!st.flags.includes('hold')) st.flags.push('hold'); this.emit(`${h.name} held ${Math.round(extra)} min in ${this.rows[st.row].id}`, 'warn', { kind:'hold' }); } }
    if (st.type === 'CC'){ h.done = true; s.cast++; s.tons += h.tons; this.emit(`${h.name} cast on ${this.rows[st.row].id} · ${h.grade} ${h.mold} · ${h.tons} t`, 'ok', { kind:'cast' }); }
  }
  blockStarted(b){
    const s = this.stats, row = this.rows[b.row];
    if (b.counted) return; b.counted = true;
    switch (b.kind){
      case 'TD': s.tundishChanges++; if (b.forced) s.forcedTundish++; this.emit(`${row.id} ${b.forced ? 'forced ' : ''}tundish change`, b.forced ? 'bad' : '', { kind:'tundish' }); break;
      case 'REPAIR': s.repairs++; if (b.forced) s.forcedRepairs++; this.emit(`${row.id} ${b.forced ? 'forced ' : ''}refractory repair`, b.forced ? 'bad' : '', { kind:'repair' }); break;
      case 'MOLD': s.moldChanges++; this.emit(`${row.id} mold change to ${b.mold}`, '', { kind:'mold' }); break;
      case 'DRAIN': s.drains++; this.emit(`${row.id} caster drain · sequence ends`, '', { kind:'drain' }); break;
      case 'EDRAIN': s.eafDrains++; this.emit(`${row.id} furnace drained · next heat is a cold start`, '', { kind:'eafDrain' }); break;
      case 'BREAKDOWN': s.breakdowns++; this.emit(`${row.id} BREAKDOWN · out for ${Math.round(b.dur)} min`, 'bad', { kind:'breakdown' }); break;
      case 'DOWNTIME': this.emit(`${row.id} maintenance · ${Math.round(b.dur)} min`, '', { kind:'downtime' }); break;
    }
  }
  blockDone(b){
    const row = this.rows[b.row];
    if (b.applied) return; b.applied = true;
    if (b.kind === 'TD'){ row.health = 100; row.group = null; this.emit(`${row.id} new tundish · 100%`, 'ok', { kind:'tundishReset' }); }
    if (b.kind === 'REPAIR'){ row.health = 100; this.emit(`${row.id} refractory repaired · 100%`, 'ok', { kind:'repairDone' }); }
    if (b.kind === 'MOLD'){ row.mold = b.mold; row.group = null; }
    if (b.kind === 'DRAIN') row.group = null;
    if (b.kind === 'BUCKET') this.stats.buckets++;
  }
  fireBreakdowns(){
    while (this.breakdownTimes.length && this.breakdownTimes[0].t <= this.now){
      const ev = this.breakdownTimes.shift();
      const running = this.rowPieces(ev.row).find(p => p.state === 'running');
      const start = running ? this.stEnd(running) : this.now;
      if (this.rowPieces(ev.row).some(p => p.isBlock && (p.kind === 'BREAKDOWN' || p.kind === 'DOWNTIME') && overlaps(start, start + ev.dur, p.start, this.stEnd(p)))) continue;
      this.blocks.push(this.mkBlock('BREAKDOWN', ev.row, start, ev.dur, { forced:true, movable:false, removable:false }));
      this.emit(`${this.rows[ev.row].id} breaks down${running ? ' after the current job' : ''} · ${ev.dur} min`, 'bad', { kind:'breakdownScheduled' });
      this.replan();
    }
  }
  tick(dm){
    if (this.finished) return;
    const c = this.cfg, s = this.stats;
    this.now = Math.min(this.now + dm, c.sim.horizonMin);
    this.fireBreakdowns();
    // 1. finish what has ended, so its line is free
    for (const h of this.heats){ if (!h.placed) continue; for (const t of ORDER){ const st = h.stages[t]; if (st.state === 'running' && this.now >= st.actualEnd - EPS) this.finishStage(h, st); } }
    // 2. start blocks whose time has come, when nothing else runs on their line (keeps their planned start)
    for (const b of this.blocks.slice().sort((a, b2) => a.start - b2.start)) if (!b.started && b.start <= this.now + EPS && this.rowIdle(b.row, b)){
      for (const p of this.rowPieces(b.row, b)) if (p.state === 'done' && this.stEnd(p) > b.start + EPS) b.start = this.stEnd(p); // the line freed up later than planned
      if (b.start <= this.now + EPS) b.started = true; }
    this.replan();
    for (const b of this.blocks){ if (b.state === 'running' && !b.counted) this.blockStarted(b); if (b.state === 'done'){ if (!b.counted) this.blockStarted(b); this.blockDone(b); } }
    // 3. start heat stages; a stage whose line is still busy waits and is pushed by the next replan
    for (const h of this.heats){ if (!h.placed) continue;
      for (const t of ORDER){ const st = h.stages[t];
        if (st.state === 'planned' && st.start <= this.now + EPS && this.rowIdle(st.row, st)){
          const row = this.rows[st.row];
          if (t === 'EAF' && row.health < this.wearFor('EAF') - EPS){
            this.blocks.push(this.mkBlock('REPAIR', st.row, this.now, c.times.repairForcedDur, { forced:true, movable:false, removable:false }));
            this.emit(`${row.id} REFRACTORY WORN OUT · forced ${c.times.repairForcedDur} min repair before ${h.name}`, 'bad', { kind:'forcedRepair' });
            this.replan(); continue; }
          if (t === 'CC' && !st.startup && row.health < this.wearFor('CC') - EPS){
            this.blocks.push(this.mkBlock('TD', st.row, this.now, c.times.tdForcedDur, { forced:true, movable:false, removable:false }));
            this.emit(`${row.id} TUNDISH WORN OUT · forced ${c.times.tdForcedDur} min change before ${h.name}`, 'bad', { kind:'forcedTundish' });
            this.replan(); continue; }
          this.startStage(h, st); }
        if (st.state === 'running' && this.now >= st.actualEnd - EPS) this.finishStage(h, st); } }
    if (this.now >= c.sim.horizonMin - EPS){ this.finished = true; this.emit(`End of horizon · ${s.cast} heats · ${Math.round(s.tons).toLocaleString('en-US')} t`, 'ok', { kind:'end' }); }
  }
  run(min, step){ step = step || 1; for (let m = 0; m < min && !this.finished; m += step) this.tick(Math.min(step, min - m)); }

  // ---------- automatic planning helper ----------
  /** keeps a few heats in flight: plans repairs and tundish changes before health runs out, moves heats to an idle caster and
      prefers queued heats that continue a caster's mold and grade group */
  autoFill(){
    const t = this.cfg.times, inFlight = () => this.heats.filter(h => h.placed && h.stages.CC.state === 'planned').length;
    const wanted = 2 * this.rowsOfType('EAF').length + this.rowsOfType('CC').length;
    const tools = () => {
      for (const r of this.rowsOfType('EAF')){ const late = this.rowPieces(r).find(p => !p.isBlock && p.state === 'planned' && p.late); if (late) this.placeTool('REPAIR', r, late.start); }
      for (const r of this.rowsOfType('CC')){ const late = this.rowPieces(r).find(p => !p.isBlock && p.state === 'planned' && p.late); if (late) this.placeTool('TD', r, late.start); } };
    tools();
    for (const h of this.heats){ const L = h.stages.LF, C = h.stages.CC; if (!h.placed || C.state !== 'planned' || L.state === 'done') continue;
      const ready = L.start + L.minDur + t.gapLC, slack = C.start - ready; if (slack < 30) continue;
      let done = false;
      for (const r of this.rowsOfType('CC')){ if (r === C.row || done || !this.ccAllows(r, h.mold)) continue;
        for (let delta = -Math.round(slack / this.cfg.sim.snap) * this.cfg.sim.snap; delta < 0 && !done; delta += this.cfg.sim.snap){ if (this.previewValid(h, this.previewMove(h, 'CC', delta, r))){ this.moveHeat(h, 'CC', delta, r); done = true; } } } }
    let guard = 0;
    while (inFlight() < wanted && this.backlog.length && guard++ < 4){
      const ends = this.rowsOfType('CC').map(r => { let g = this.rows[r].group; for (const p of this.rowPieces(r)) if (!p.isBlock) g = p.group; return { r, mold:this.rowMoldAtEnd(r), g }; });
      const q = this.queue.filter(h => this.rowsOfType('CC').some(r => this.ccAllows(r, h.mold)));
      const pick = q.find(h => ends.some(e => e.mold === h.mold && (!e.g || e.g === h.group))) || q.find(h => ends.some(e => e.mold === h.mold)) || q[0];
      if (!pick || this.autoPlaceNext(pick) == null) break; }
    tools();
  }

  // ---------- KPIs and summaries ----------
  kpis(){
    const s = this.stats, cc = this.rowsOfType('CC');
    let casting = 0;
    for (const h of this.heats){ const C = h.stages.CC; if (!h.placed || C.state === 'planned' || C.state === 'queued') continue;
      const st = C.start + this.startupPart(C), en = Math.min(this.stEnd(C), this.now); if (en > st) casting += en - st; }
    const hours = this.now / 60;
    return { heats:s.cast, tons:s.tons, tph: hours > 0 ? s.tons / hours : 0, ccUtil: this.now > 0 ? casting / (this.now * cc.length) : 0,
      coldStarts:s.coldStarts, eafColdStarts:s.eafColdStarts, breaks:s.breaks, waitMin:s.eafHoldMin + s.ladleWaitMin, eafHoldMin:s.eafHoldMin, ladleWaitMin:s.ladleWaitMin,
      planned:this.heats.filter(h => h.placed && !h.done).length, backlog:this.backlog.length };
  }
  summary(){ return Object.assign({ now:this.clock(this.now), day:this.day(this.now), finished:this.finished,
    health:this.rows.filter(r => r.health != null).map(r => r.id + ' ' + Math.round(r.health) + '%'),
    placed:this.heats.filter(h => h.placed && !h.done).map(h => h.name), queue:this.queue.map(h => h.name) }, this.stats, this.kpis()); }
  describeHeats(){ return this.heats.map(h => Object.assign({ name:h.name, order:h.order, grade:h.grade, group:h.group, mold:h.mold, length:h.length, buckets:h.buckets, done:h.done }, Object.fromEntries(ORDER.map(t => { const s = h.stages[t]; return [t, { row:s.row, start:Math.round(s.start*10)/10, dur:Math.round(s.dur), minDur:s.minDur, nomDur:s.nomDur, state:s.state, flags:s.flags.slice(), late:!!s.late, startup:!!s.startup, coldCause:s.coldCause || null }]; })))); }
  describeBlocks(){ return this.blocks.map(b => ({ kind:b.kind, row:b.row, start:Math.round(b.start*10)/10, dur:b.dur, state:b.state, forced:b.forced, derived:b.derived, mold:b.mold, heat:b.heat && b.heat.name, k:b.k, due:b.due, late:!!b.late })); }
}

return { ORDER, LINE_TYPES, TOOLS, FIELDS, GROUP_COLORS, DEFAULT_LISTS, defaults, sanitize, validate, tphKey, tphFor, castMinutes, gradeOf, moldOf, groupsOf, groupColor,
  encodeConfig, decodeConfig, getPath, setPath, validTime, timeToMin, minToTime, Model, mulberry32 };
});
