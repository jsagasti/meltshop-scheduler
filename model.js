/* Meltshop model — pure simulation of the steel meltshop, no DOM.
   Loads in the browser (window.Meltshop) or in Node (require). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Meltshop = factory();
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

// ---------- tunable parameters (level definitions override some of them) ----------
const PARAMS = [
  { key:'shiftStartMin', group:'Shift', label:'Shift start', unit:'min after 00:00', def:360, min:0, max:1380, step:30 },
  { key:'shiftMin', group:'Shift', label:'Shift length', unit:'min', def:720, min:60, max:1440, step:30 },
  { key:'tons', group:'Shift', label:'Tons per heat', unit:'t', def:145, min:20, max:400 },

  { key:'durEAF', group:'Durations', label:'EAF tap-to-tap', unit:'min', def:55, min:10, max:240, help:'The player can extend it without limit by dragging the right edge. Time beyond nominal costs temperature-loss dollars.' },
  { key:'durLFRebar', group:'Durations', label:'LF minimum, rebar grades', unit:'min', def:35, min:5, max:240, help:'The LF adjusts itself between EAF and caster: never shorter than this, no maximum.' },
  { key:'durLFSBQ', group:'Durations', label:'LF minimum, SBQ grades', unit:'min', def:50, min:5, max:240 },
  { key:'lfMaxHold', group:'Durations', label:'Max extra time a ladle stays in the LF', unit:'min', def:45, min:0, max:600, help:'Beyond this the ladle leaves the LF and waits for the caster, losing temperature ($/min).' },
  { key:'ccDur100', group:'Durations', label:'Casting time, 100 mm billet', unit:'min', def:60, min:10, max:240 },
  { key:'ccDur130', group:'Durations', label:'Casting time, 130 mm billet', unit:'min', def:50, min:10, max:240 },
  { key:'ccDur150', group:'Durations', label:'Casting time, 150 mm billet', unit:'min', def:45, min:10, max:240 },
  { key:'ccDur160', group:'Durations', label:'Casting time, 160 mm billet', unit:'min', def:42, min:10, max:240 },
  { key:'sbqCastFactorPct', group:'Durations', label:'SBQ casting time extra', unit:'%', def:15, min:0, max:100, help:'SBQ grades cast slower than rebar.' },
  { key:'ccStretchPct', group:'Durations', label:'Max caster slow-down', unit:'%', def:20, min:0, max:200, help:'Casting slower to keep heats back to back.' },
  { key:'gapEL', group:'Durations', label:'Transfer EAF → LF', unit:'min', def:10, min:0, max:60 },
  { key:'gapLC', group:'Durations', label:'Transfer LF → caster', unit:'min', def:10, min:0, max:60 },

  { key:'seqGapTol', group:'Caster rules', label:'Gap tolerated between heats', unit:'min', def:2, min:0, max:60, help:'Anything larger breaks the sequence and needs a caster start-up.' },
  { key:'startupDur', group:'Caster rules', label:'Caster start-up after a break', unit:'min', def:25, min:5, max:180 },
  { key:'tundishWearPct', group:'Caster rules', label:'Tundish wear per heat', unit:'%', def:20, min:1, max:100, help:'A change is forced when the remaining health is below the wear of the next heat.' },
  { key:'tdDur', group:'Caster rules', label:'Planned tundish change', unit:'min', def:30, min:5, max:180 },
  { key:'tdForcedDur', group:'Caster rules', label:'Forced tundish change', unit:'min', def:40, min:5, max:240 },
  { key:'moldChangeDur', group:'Caster rules', label:'Mold change (incl. start-up)', unit:'min', def:45, min:5, max:240 },

  { key:'refractoryWearPct', group:'EAF refractory', label:'Refractory wear per heat', unit:'%', def:30, min:1, max:100, help:'A repair is forced when the remaining health is below the wear of the next heat.' },
  { key:'repairDur', group:'EAF refractory', label:'Planned repair (gunning)', unit:'min', def:10, min:5, max:240 },
  { key:'repairForcedDur', group:'EAF refractory', label:'Forced repair', unit:'min', def:120, min:10, max:600 },

  { key:'revenuePerHeat', group:'Dollars', label:'Margin per cast heat', unit:'$', def:25000, min:0, max:1e6, step:1000 },
  { key:'repairCost', group:'Dollars', label:'Planned refractory repair', unit:'$', def:8000, min:0, max:1e6, step:500 },
  { key:'repairForcedCost', group:'Dollars', label:'Forced refractory repair', unit:'$', def:40000, min:0, max:1e6, step:500 },
  { key:'tundishCost', group:'Dollars', label:'Tundish change', unit:'$', def:5000, min:0, max:1e6, step:500 },
  { key:'tundishForcedCost', group:'Dollars', label:'Forced tundish change', unit:'$', def:12000, min:0, max:1e6, step:500 },
  { key:'moldChangeCost', group:'Dollars', label:'Mold change', unit:'$', def:6000, min:0, max:1e6, step:500 },
  { key:'startupCost', group:'Dollars', label:'Caster start-up (broken sequence)', unit:'$', def:15000, min:0, max:1e6, step:500 },
  { key:'tempLossPerMin', group:'Dollars', label:'Temperature loss while waiting', unit:'$/min', def:150, min:0, max:1e5, step:10 },

  { key:'breakdownDurMin', group:'Disruptions', label:'Shortest sudden breakdown', unit:'min', def:30, min:5, max:600 },
  { key:'breakdownDurMax', group:'Disruptions', label:'Longest sudden breakdown', unit:'min', def:90, min:5, max:600 },

  { key:'seed', group:'Simulation', label:'Random seed', unit:'', def:7, min:0, max:999999 },
  { key:'snap', group:'Simulation', label:'Snap when moving', unit:'min', def:5, min:1, max:30 },
  { key:'windowMin', group:'Simulation', label:'Visible time window', unit:'min', def:480, min:120, max:1440, step:30 },
];
const ORDER = ['EAF', 'LF', 'CC'];
const SIZES = [100, 130, 150, 160];
const FAMILIES = ['rebar', 'sbq'];

// ---------- levels ----------
const LEVELS = [
  { id:1, name:'One line', speed:1.0, eaf:1, lf:1, cc:1, sizes:[130], families:['rebar'], molds:[130], queueSize:6, target:9, variationPct:0, breakdowns:0, downtime:[],
    blurb:'One furnace, one ladle furnace, one caster. Keep the caster fed back to back, repair the refractory and change the tundish before they run out.' },
  { id:2, name:'Two furnaces', speed:1.15, eaf:2, lf:1, cc:1, sizes:[130], families:['rebar'], molds:[130], queueSize:6, target:9, variationPct:5, breakdowns:0, downtime:[],
    blurb:'A second EAF makes the caster the bottleneck. Alternate furnaces and slow the caster down to keep the sequence unbroken.' },
  { id:3, name:'Two casters', speed:1.3, eaf:2, lf:2, cc:2, sizes:[130, 150], families:['rebar'], molds:[130, 150], queueSize:7, target:12, variationPct:5, breakdowns:2, downtime:[{ row:'LF 2', start:240, dur:90 }],
    blurb:'Two billet sizes and two casters. A heat on the wrong caster costs a mold change. Equipment now breaks down without warning, and LF 2 has a maintenance window.' },
  { id:4, name:'Grades', speed:1.45, eaf:2, lf:2, cc:2, sizes:[130, 150, 160], families:['rebar', 'sbq'], molds:[130, 150], queueSize:7, target:11, variationPct:10, breakdowns:2, downtime:[{ row:'EAF 1', start:300, dur:60 }],
    blurb:'SBQ grades need longer ladle treatment and cast slower. Switching family in a sequence needs a tundish change. Three billet sizes.' },
  { id:5, name:'Three casters', speed:1.6, eaf:3, lf:2, cc:3, sizes:[100, 130, 150, 160], families:['rebar', 'sbq'], molds:[130, 150, 160], queueSize:8, target:13, variationPct:10, breakdowns:3, downtime:[{ row:'CC 2', start:200, dur:60 }],
    blurb:'Three furnaces feeding three casters through two ladle furnaces. Four billet sizes, both grade families.' },
  { id:6, name:'Full meltshop', speed:1.75, eaf:3, lf:3, cc:3, sizes:[100, 130, 150, 160], families:['rebar', 'sbq'], molds:[100, 130, 160], queueSize:8, target:15, variationPct:15, breakdowns:4, downtime:[{ row:'LF 1', start:150, dur:60 }, { row:'CC 3', start:420, dur:90 }],
    blurb:'Everything at once, faster, with more variation and more breakdowns.' },
];

function defaults(){ const o = {}; for (const p of PARAMS) o[p.key] = p.def; return o; }
function sanitize(raw){
  const out = defaults();
  if (!raw) return out;
  for (const p of PARAMS){ const v = Number(raw[p.key]); if (Number.isFinite(v)) out[p.key] = Math.min(p.max, Math.max(p.min, v)); }
  return out;
}
function mulberry32(a){ return function(){ a|=0; a=a+0x6D2B79F5|0; let t=Math.imul(a^a>>>15,1|a); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; }
const overlaps = (s0,e0,s1,e1) => s0 < e1 - 1e-9 && s1 < e0 - 1e-9;
const EPS = 1e-6;
const money = n => (n < 0 ? '-$' : '$') + Math.round(Math.abs(n)).toLocaleString('en-US');

class Model {
  constructor(overrides, level){
    this.cfg = sanitize(overrides);
    this.level = Object.assign({}, LEVELS[0], typeof level === 'number' ? LEVELS[Math.max(0, Math.min(LEVELS.length - 1, level - 1))] : (level || {}));
    const c = this.cfg, L = this.level;
    this.rng = mulberry32(c.seed * 131 + L.id);
    this.rows = [];
    for (let i = 1; i <= L.eaf; i++) this.rows.push({ id:'EAF ' + i, type:'EAF', health:100 });
    for (let i = 1; i <= L.lf; i++) this.rows.push({ id:'LF ' + i, type:'LF' });
    for (let i = 1; i <= L.cc; i++) this.rows.push({ id:'CC ' + i, type:'CC', health:100, mold:L.molds[(i - 1) % L.molds.length], family:null });
    this.now = 0; this.finished = false;
    this.heats = []; this.queue = []; this.blocks = [];
    this.nextHeat = 101; this.nextSeq = 1;
    this.stats = { revenue:0, costs:0, cast:0, tons:0, breaks:0, forcedRepairs:0, forcedTundish:0, tempLossMin:0, tempLossCost:0, repairs:0, tundishChanges:0, moldChanges:0, startups:0, breakdowns:0 };
    this.log = []; this.listeners = [];
    for (const d of L.downtime){ const r = this.rows.findIndex(x => x.id === d.row); if (r >= 0) this.blocks.push(this.mkBlock('DOWNTIME', r, d.start, d.dur, { movable:false, removable:false })); }
    this.breakdownTimes = []; // scheduled sudden breakdowns (hidden from the player)
    for (let i = 0; i < L.breakdowns; i++){ const rowIdx = Math.floor(this.rng() * this.rows.length); const t = 60 + this.rng() * (c.shiftMin - 180); const dur = c.breakdownDurMin + this.rng() * Math.max(0, c.breakdownDurMax - c.breakdownDurMin);
      this.breakdownTimes.push({ t:Math.round(t), row:rowIdx, dur:Math.round(dur / 5) * 5 }); }
    this.breakdownTimes.sort((a,b) => a.t - b.t);
    this.fillQueue();
    this.replan();
  }
  get score(){ return this.stats.revenue - this.stats.costs; }
  get scorePerHeat(){ return this.stats.cast ? this.score / this.stats.cast : 0; }

  // ---------- events ----------
  on(fn){ this.listeners.push(fn); }
  emit(text, cls, data){ const e = Object.assign({ t:this.now, text, cls:cls||'' }, data||{}); this.log.unshift(e); if (this.log.length > 80) this.log.pop(); for (const fn of this.listeners) fn(e); return e; }
  clock(m){ const a = this.cfg.shiftStartMin + Math.floor(m); return String(Math.floor(a/60)%24).padStart(2,'0') + ':' + String(((a%60)+60)%60).padStart(2,'0'); }
  snap(m){ return Math.round(m / this.cfg.snap) * this.cfg.snap; }
  charge(what, amount, cls){ this.stats.costs += amount; this.emit(`${what} · ${money(amount)}`, cls || 'warn', { kind:'cost', amount }); }

  // ---------- factories ----------
  fillQueue(){ while (this.queue.length < this.level.queueSize) this.queue.push(this.mkHeat()); }
  ccDurFor(size, family){ const base = this.cfg['ccDur' + size] || this.cfg.ccDur130; return Math.round(base * (family === 'sbq' ? 1 + this.cfg.sbqCastFactorPct / 100 : 1)); }
  mkHeat(){
    const c = this.cfg, L = this.level;
    const size = L.sizes[Math.floor(this.rng() * L.sizes.length)], family = L.families[Math.floor(this.rng() * L.families.length)];
    const h = { id:this.nextHeat, name:'H' + this.nextHeat, tons:c.tons, size, family, grade: family === 'sbq' ? ['SAE 1045', '42CrMo4', 'SAE 4140'][this.nextHeat % 3] : ['B500', 'A615 Gr60', 'SAE 1008'][this.nextHeat % 3], placed:false, done:false, stages:{} };
    this.nextHeat++;
    const nom = { EAF:c.durEAF, LF: family === 'sbq' ? c.durLFSBQ : c.durLFRebar, CC:this.ccDurFor(size, family) };
    for (const t of ORDER) h.stages[t] = { type:t, heat:h, row:-1, start:null, dur:nom[t], userDur:nom[t], nomDur:nom[t], minDur:nom[t], state:'queued', flags:[], seq:this.nextSeq++, size, family };
    return h;
  }
  mkBlock(kind, row, start, dur, extra){
    const self = this;
    const b = Object.assign({ id:this.nextSeq, seq:this.nextSeq, isBlock:true, kind, type:kind, row, start, dur, heat:null, flags:[], applied:false, charged:false,
      movable:true, removable:true, forced:false, derived:false, late:false }, extra||{});
    this.nextSeq++;
    Object.defineProperty(b, 'state', { get(){ return b.start + b.dur <= self.now + EPS ? 'done' : b.start <= self.now + EPS ? 'running' : 'planned'; } });
    Object.defineProperty(b, 'actualEnd', { get(){ return b.start + b.dur; } });
    return b;
  }
  blockLabel(b){
    const d = Math.round(b.dur) + "'";
    switch (b.kind){
      case 'TD': return (b.forced ? 'FORCED TUNDISH ' : 'TUNDISH ') + d;
      case 'REPAIR': return (b.forced ? 'FORCED REPAIR ' : 'REFRACTORY ') + d;
      case 'MOLD': return `MOLD → ${b.size} ` + d;
      case 'STARTUP': return 'START-UP ' + d;
      case 'BREAKDOWN': return 'BREAKDOWN ' + d;
      case 'DOWNTIME': return 'MAINTENANCE ' + d;
    }
    return b.kind;
  }

  // ---------- queries ----------
  stEnd(st){
    if (st.state === 'done') return st.actualEnd;
    if (st.state === 'running') return Math.max(st.start + st.dur, this.now);
    return st.start + st.dur;
  }
  rowsOfType(type){ return this.rows.map((r,i) => r.type===type ? i : -1).filter(i => i >= 0); }
  rowPieces(r, exclude){
    const out = [];
    for (const h of this.heats){ if (!h.placed || h === exclude) continue;
      for (const t of ORDER){ const st = h.stages[t]; if (st.row === r) out.push(st); } }
    for (const b of this.blocks) if (b.row === r && b !== exclude) out.push(b);
    return out.sort((a,b) => a.start - b.start || a.seq - b.seq);
  }
  rowFree(r, start, end, exclude){ return this.rowPieces(r, exclude).every(p => (p.derived && p.state === 'planned') || !overlaps(start, end, p.start, this.stEnd(p))); }
  pickRow(type, start, dur, exclude, heat){
    const rows = this.rowsOfType(type);
    if (type === 'CC' && heat){ // prefer a caster already set up for this billet size
      const same = rows.filter(r => this.rowMoldAtEnd(r) === heat.size);
      for (const r of same) if (this.rowFree(r, start, start + dur, exclude)) return r; }
    for (const r of rows) if (this.rowFree(r, start, start + dur, exclude)) return r;
    return rows[0];
  }
  rowMoldAtEnd(r){ let m = this.rows[r].mold; for (const p of this.rowPieces(r)){ if (p.isBlock && p.kind === 'MOLD') m = p.size; else if (!p.isBlock) m = p.size; } return m; }
  plannedBlock(kind, row){ return this.blocks.find(b => b.kind === kind && !b.forced && !b.derived && b.state === 'planned' && (row == null || b.row === row)); }
  pieceAt(row, t){ for (const p of this.rowPieces(row)) if (t >= p.start && t <= this.stEnd(p)) return p; return null; }
  wearFor(type){ return type === 'EAF' ? this.cfg.refractoryWearPct : this.cfg.tundishWearPct; }

  // ---------- placing heats ----------
  computeTriple(heat, dropType, dropRow, startAtDrop){
    const c = this.cfg, d = heat.stages, p = {};
    if (dropType === 'EAF'){ p.EAF = startAtDrop; p.LF = p.EAF + d.EAF.dur + c.gapEL; p.CC = p.LF + d.LF.minDur + c.gapLC; }
    else if (dropType === 'LF'){ p.LF = startAtDrop; p.EAF = p.LF - c.gapEL - d.EAF.dur; p.CC = p.LF + d.LF.minDur + c.gapLC; }
    else { p.CC = startAtDrop; p.LF = p.CC - c.gapLC - d.LF.minDur; p.EAF = p.LF - c.gapEL - d.EAF.dur; }
    return ORDER.map(t => ({ type:t, dur: t === 'LF' ? d.LF.minDur : d[t].dur, start:p[t], row: t === dropType ? dropRow : this.pickRow(t, p[t], d[t].dur, heat, heat) }));
  }
  piecesValid(pieces, exclude){ return pieces.every(p => p.start >= this.now - EPS && this.rowFree(p.row, p.start, p.start + p.dur, exclude)); }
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
    const qi = this.queue.indexOf(heat); if (qi >= 0) this.queue.splice(qi, 1);
    if (!this.heats.includes(heat)) this.heats.push(heat);
    this.fillQueue();
    this.emit(`${heat.name} scheduled · ${this.rows[heat.stages.CC.row].id} at ${this.clock(heat.stages.CC.start)} · slid ${Math.round(d)} min`, '', { kind:'place', heat:heat.name, slid:d });
    this.replan();
    return d;
  }
  unplaceHeat(heat){
    if (!heat.placed || ORDER.some(t => heat.stages[t].state !== 'planned')) return false;
    heat.placed = false;
    for (const t of ORDER){ const st = heat.stages[t]; st.state = 'queued'; st.start = null; st.row = -1; st.dur = st.nomDur; st.userDur = st.nomDur; }
    this.heats.splice(this.heats.indexOf(heat), 1);
    this.queue.unshift(heat); if (this.queue.length > this.level.queueSize) this.queue.pop();
    this.emit(`${heat.name} back in the queue`, '', { kind:'unplace', heat:heat.name });
    this.replan();
    return true;
  }
  /** drops the given (or first) queued heat as far left as possible, preferring a caster with a matching mold */
  autoPlaceNext(heat){
    heat = heat || this.queue[0]; if (!heat) return null;
    const ccRows = this.rowsOfType('CC');
    const pref = ccRows.filter(r => this.rowMoldAtEnd(r) === heat.size).concat(ccRows.filter(r => this.rowMoldAtEnd(r) !== heat.size));
    let best = null;
    for (const r of pref){
      for (let t = this.snap(this.now); t < this.now + this.cfg.windowMin * 3; t += this.cfg.snap){
        const p = this.computeTriple(heat, 'CC', r, t); if (!this.piecesValid(p, heat)) continue;
        const start = p[2].start - this.slideLeft(p, heat);
        if (!best || start < best.start - EPS) best = { p, start }; break; }
      if (best && this.rowMoldAtEnd(r) === heat.size) break;
    }
    return best ? this.placeHeat(heat, best.p) : null;
  }

  // ---------- player-placed blocks: tundish change and refractory repair ----------
  placeTool(kind, row, start){
    const dur = kind === 'TD' ? this.cfg.tdDur : this.cfg.repairDur;
    if (this.rows[row].type !== (kind === 'TD' ? 'CC' : 'EAF') || start < this.now - EPS) return null;
    const piece = [{ row, start, dur }];
    let b;
    if (this.piecesValid(piece)){ const d = this.slideLeft(piece); b = this.mkBlock(kind, row, start - d, dur); b.slid = d; this.blocks.push(b); }
    else { // dropped over the plan: insert before the piece under the cursor and push the rest of the row right
      const at = this.rowPieces(row).find(p => p.state === 'planned' && !(p.isBlock && !p.movable && !p.derived) && this.stEnd(p) > start);
      if (!at) return null;
      b = this.mkBlock(kind, row, at.start, dur); b.slid = 0;
      for (const p of this.rowPieces(row)) if (p.state === 'planned' && p.start >= at.start - EPS && !(p.isBlock && !p.movable && !p.derived)) p.start += dur;
      this.blocks.push(b); }
    this.emit(`${kind === 'TD' ? 'Tundish change' : 'Refractory repair'} scheduled on ${this.rows[row].id} at ${this.clock(b.start)}`, '', { kind:'placeTool', tool:kind, slid:b.slid });
    this.replan();
    return b;
  }
  /** sticks a tool block right after the last piece of the given row */
  autoPlaceTool(kind, row){
    if (row == null) row = this.rowsOfType(kind === 'TD' ? 'CC' : 'EAF')[0];
    const dur = kind === 'TD' ? this.cfg.tdDur : this.cfg.repairDur;
    const last = this.rowPieces(row).reduce((m,p) => Math.max(m, this.stEnd(p)), this.now);
    for (let t = this.snap(last); t < this.now + this.cfg.windowMin * 3; t += this.cfg.snap) if (this.piecesValid([{ row, start:t, dur }])) return this.placeTool(kind, row, t);
    return null;
  }
  removeBlock(b){ if (!b.removable || b.state !== 'planned') return false; this.blocks.splice(this.blocks.indexOf(b), 1); this.emit(`${b.kind === 'TD' ? 'Tundish change' : 'Refractory repair'} removed`, '', { kind:'removeTool' }); this.replan(); return true; }
  blockMoveValid(b, delta, row){ const s = b.start + delta; const r = row == null ? b.row : row; return b.movable && b.state === 'planned' && this.rows[r].type === this.rows[b.row].type && s >= this.now - EPS && this.rowFree(r, s, s + b.dur, b); }
  moveBlock(b, delta, row){ if (!this.blockMoveValid(b, delta, row)) return false; b.start += delta; if (row != null) b.row = row; this.emit(`${b.kind === 'TD' ? 'Tundish change' : 'Refractory repair'} moved to ${this.rows[b.row].id} ${this.clock(b.start)}`, '', { kind:'moveBlock' }); this.replan(); return true; }

  // ---------- moving and stretching ----------
  /** handle: 'EAF' moves the EAF, 'CC' moves the caster piece, 'LF' moves the whole heat. The LF is derived. rowTo: optional new row for the handle's stage. */
  previewMove(heat, handle, delta, rowTo){
    const E = heat.stages.EAF, L = heat.stages.LF, C = heat.stages.CC, c = this.cfg;
    if (C.state !== 'planned') return null;
    const eMov = E.state === 'planned' && (handle === 'EAF' || handle === 'LF');
    if (handle === 'EAF' && !eMov) return null;
    const cMov = handle === 'CC' || handle === 'LF';
    const eRow = (handle === 'EAF' && rowTo != null && this.rows[rowTo].type === 'EAF') ? rowTo : E.row;
    const cRow = (handle === 'CC' && rowTo != null && this.rows[rowTo].type === 'CC') ? rowTo : C.row;
    const lRow = (handle === 'LF' && rowTo != null && this.rows[rowTo].type === 'LF' && L.state === 'planned') ? rowTo : L.row;
    const eS = eMov ? E.start + delta : E.start, eDur = E.userDur;
    const cS = cMov ? C.start + delta : C.start, cDur = C.dur;
    const eEnd = E.state === 'planned' ? eS + eDur : this.stEnd(E);
    const lS = L.state === 'planned' ? eEnd + c.gapEL : L.start;
    const lDur = Math.min(cS - c.gapLC - lS, L.minDur + c.lfMaxHold);
    return { eS, eDur, eRow, lS, lDur, lRow, cS, cDur, cRow, eChanged: eMov || eRow !== E.row, cChanged: cMov || cRow !== C.row, lChanged: lRow !== L.row };
  }
  /** stretch the EAF (no limit) or the caster piece (up to ccStretchPct). If the EAF grows and the LF has no slack, the caster piece is pushed. */
  previewResize(heat, type, newDur){
    const E = heat.stages.EAF, L = heat.stages.LF, C = heat.stages.CC, c = this.cfg;
    const st = heat.stages[type];
    if (type === 'LF' || st.state === 'done' || st.state === 'queued') return null;
    const sp = type === 'CC' ? this.startupPart(st) : 0;
    newDur = Math.max(st.nomDur + sp, newDur);
    if (type === 'CC') newDur = Math.min(newDur, Math.round(st.nomDur * (1 + c.ccStretchPct / 100)) + sp);
    if (st.state === 'running' && st.start + newDur <= this.now) newDur = this.now - st.start + c.snap;
    if (type === 'CC') return { eS:E.start, eDur:E.userDur, eRow:E.row, lS:L.start, lDur:L.dur, lRow:L.row, cS:C.start, cDur:newDur, cRow:C.row, eChanged:false, cChanged:true, lChanged:false };
    const eEnd = E.start + newDur, lS = L.state === 'planned' ? eEnd + c.gapEL : L.start;
    let cS = C.start, lDur = Math.min(cS - c.gapLC - lS, L.minDur + c.lfMaxHold);
    if (lDur < L.minDur && C.state === 'planned'){ cS = lS + L.minDur + c.gapLC; lDur = L.minDur; }
    return { eS:E.start, eDur:newDur, eRow:E.row, lS, lDur, lRow:L.row, cS, cDur:C.dur, cRow:C.row, eChanged:true, cChanged: cS !== C.start, lChanged:false };
  }
  previewValid(heat, pv){
    if (!pv) return false;
    const E = heat.stages.EAF, L = heat.stages.LF, C = heat.stages.CC;
    if (pv.eChanged){ if (E.state === 'planned' && pv.eS < this.now - EPS) return false; if (!this.rowFree(pv.eRow, pv.eS, pv.eS + pv.eDur, heat)) return false; }
    if (pv.cChanged){ if (C.state === 'planned' && pv.cS < this.now - EPS) return false; if (!this.rowFree(pv.cRow, pv.cS, pv.cS + pv.cDur, heat)) return false; }
    if (pv.lDur < L.minDur - EPS) return false;
    if (L.state === 'planned' && !this.rowFree(pv.lRow, pv.lS, pv.lS + pv.lDur, heat)) return false;
    return true;
  }
  applyPreview(heat, pv){
    const E = heat.stages.EAF, L = heat.stages.LF, C = heat.stages.CC;
    if (pv.eChanged){ E.start = pv.eS; E.userDur = pv.eDur; E.dur = pv.eDur; E.row = pv.eRow; if (E.state === 'running') E.actualEnd = E.start + Math.max(5, Math.round(E.dur * E.varFactor)); }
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
  replan(){ this.deriveCasterBlocks(); this.resolveConstraints(); this.deriveCasterBlocks(); this.resolveConstraints(); this.markLate(); }
  /** mold changes, family tundish changes and start-ups follow from the caster sequence; planned ones are rebuilt every time */
  deriveCasterBlocks(){
    const c = this.cfg;
    const old = this.blocks.filter(b => b.derived && b.state === 'planned');
    this.blocks = this.blocks.filter(b => !(b.derived && b.state === 'planned'));
    for (const r of this.rowsOfType('CC')){
      const row = this.rows[r];
      let mold = row.mold, family = row.family, prevEnd = null, broken = false, prevCC = null, fresh = !!row.fresh;
      for (const p of this.rowPieces(r)){
        if (p.isBlock){
          if (p.kind === 'MOLD'){ mold = p.size; broken = false; family = null; fresh = true; }
          else if (p.kind === 'TD'){ family = null; if (p.forced) broken = true; fresh = false; }
          else if (p.kind === 'BREAKDOWN' || p.kind === 'DOWNTIME'){ broken = true; fresh = false; }
          prevEnd = this.stEnd(p); prevCC = null; continue; }
        if (p.state !== 'planned'){ mold = p.size; family = p.family; prevEnd = this.stEnd(p); prevCC = p; broken = false; fresh = false; continue; }
        let need = null, startup = false;
        if (p.size !== mold) need = { kind:'MOLD', dur:c.moldChangeDur, size:p.size };
        else if (family && p.family !== family) need = { kind:'TD', dur:c.tdDur };
        else if (prevEnd != null && !fresh){
          let gap = p.start - prevEnd;
          if (gap > c.seqGapTol && prevCC && !broken){ gap = this.slowChainToClose(r, prevCC, gap); prevEnd = p.start - gap; }
          startup = gap > c.seqGapTol || broken;
        } else if (broken) startup = true;
        if (need){
          const key = `${need.kind}:${r}:${p.heat.name}`;
          let b = old.find(o => o.key === key);
          const start = Math.max(prevEnd == null ? this.now : prevEnd, this.now, p.start - need.dur);
          if (!b) b = this.mkBlock(need.kind, r, start, need.dur, { derived:true, movable:false, removable:false, key, size:need.size });
          else { b.start = start; b.dur = need.dur; b.row = r; }
          this.blocks.push(b);
          if (p.start < b.start + b.dur) p.start = b.start + b.dur;
          prevEnd = b.start + b.dur; broken = false;
          if (need.kind === 'MOLD') mold = need.size; if (need.kind === 'TD') family = null; }
        this.setStartup(p, startup);
        mold = p.size; family = p.family; prevEnd = p.start + p.dur; prevCC = p; fresh = !!(need && need.kind === 'MOLD');
      }
    }
  }
  startupPart(p){ return p.startup ? this.cfg.startupDur : 0; }
  castDur(p){ return p.dur - this.startupPart(p); }
  setStartup(p, on){ if (!!p.startup === !!on) return; p.startup = !!on; p.dur = p.userDur + this.startupPart(p); }
  /** slows down the back-to-back chain of caster heats ending at `last` (up to ccStretchPct each) to absorb `gap`; returns the gap left */
  slowChainToClose(r, last, gap){
    const c = this.cfg, ps = this.rowPieces(r), chain = [];
    for (let i = ps.indexOf(last); i >= 0; i--){ const q = ps[i];
      if (q.isBlock || q.state === 'done') break;
      if (chain.length && ps[i + 1].start - this.stEnd(q) > c.seqGapTol) break;
      chain.unshift(q); }
    let shift = 0;
    for (const q of chain){
      q.start += shift;
      const maxDur = Math.round(q.nomDur * (1 + c.ccStretchPct / 100)), room = Math.max(0, maxDur - this.castDur(q));
      const add = Math.min(room, gap - shift);
      if (add > 0){ q.dur += add; q.userDur += add; shift += add; if (!q.flags.includes('slowed')) q.flags.push('slowed'); }
      if (q.state === 'running') q.actualEnd = Math.max(q.actualEnd, q.start + q.dur);
    }
    return gap - shift;
  }
  resolveConstraints(){
    const c = this.cfg;
    for (let it = 0; it < 8; it++){
      // 1. planned EAF back to its own length; LF starts when the ladle arrives
      for (const h of this.heats){ if (!h.placed) continue; const E = h.stages.EAF, L = h.stages.LF;
        if (E.state === 'planned') E.dur = E.userDur;
        if (L.state === 'planned') L.start = this.stEnd(E) + c.gapEL; }
      // 2. nothing overlaps inside a row: planned pieces are pushed right
      for (let r = 0; r < this.rows.length; r++){
        for (let pass = 0; pass < 6; pass++){ const ps = this.rowPieces(r); let moved = false;
          for (let i = 0; i < ps.length; i++){ const p = ps[i]; if (p.state !== 'planned' || (p.isBlock && !p.movable && !p.derived)) continue;
            for (let j = 0; j < ps.length; j++){ if (i === j) continue; const q = ps[j], qe = this.stEnd(q);
              const qFixed = q.state !== 'planned' || (q.isBlock && !q.movable && !q.derived);
              const qFirst = q.start < p.start - EPS || (Math.abs(q.start - p.start) <= EPS && q.seq < p.seq);
              if (overlaps(p.start, p.start + p.dur, q.start, qe) && (qFixed || qFirst)){ p.start = qe; moved = true; } } }
          if (!moved) break; } }
      // 3. if the LF got pushed the EAF holds the steel (temperature loss); LF lasts until the caster is ready; caster waits for the LF
      for (const h of this.heats){ if (!h.placed) continue; const E = h.stages.EAF, L = h.stages.LF, C = h.stages.CC;
        if (L.state === 'planned'){ const hold = L.start - c.gapEL - (E.start + E.dur);
          if (hold > EPS){ E.dur += hold; if (E.state === 'running') E.actualEnd = Math.max(E.actualEnd, E.start + E.dur); } }
        if (L.state === 'planned' || L.state === 'running'){
          const minEnd = L.start + (L.state === 'running' ? Math.max(L.minDur, L.actualMin || 0) : L.minDur);
          const wanted = C.state === 'planned' ? C.start - c.gapLC : minEnd;
          L.dur = Math.min(Math.max(minEnd, wanted), minEnd + c.lfMaxHold) - L.start;
          if (L.state === 'running') L.actualEnd = Math.max(L.start + (L.actualMin || L.minDur), L.start + L.dur); }
        if (C.state === 'planned'){ const min = this.stEnd(L) + c.gapLC; if (C.start < min) C.start = min; } }
    }
  }
  /** marks pieces that will trigger a forced stop: EAF heats beyond refractory health, caster heats beyond tundish health */
  markLate(){
    const scan = (type, kind) => {
      for (const r of this.rowsOfType(type)){ let health = this.rows[r].health; const wear = this.wearFor(type);
        for (const p of this.rowPieces(r)){
          if (p.isBlock){ if (p.kind === kind && p.state !== 'done') health = 100; continue; }
          if (p.state !== 'planned') continue;
          p.late = health < wear - EPS; health = Math.max(0, health - wear); } } };
    scan('EAF', 'REPAIR'); scan('CC', 'TD');
  }
  /** planned health of a row after everything scheduled on it */
  rowHealthAtEnd(r){ const row = this.rows[r]; let h = row.health; const kind = row.type === 'EAF' ? 'REPAIR' : 'TD', wear = this.wearFor(row.type);
    for (const p of this.rowPieces(r)){ if (p.isBlock){ if (p.kind === kind && p.state !== 'done') h = 100; continue; } if (p.state === 'planned') h = Math.max(0, h - wear); } return h; }

  // ---------- execution ----------
  startStage(h, st){
    const c = this.cfg, s = this.stats, row = this.rows[st.row];
    if (st.type === 'CC'){
      const prev = this.rowPieces(st.row).filter(p => p !== st && this.stEnd(p) <= st.start + EPS && p.state !== 'planned').sort((a,b) => this.stEnd(b) - this.stEnd(a))[0];
      const prevOk = prev && (!prev.isBlock || (prev.kind === 'TD' && !prev.forced) || prev.kind === 'STARTUP' || prev.kind === 'MOLD');
      const fresh = prev && prev.isBlock && prev.kind === 'MOLD';
      if (prev && !fresh && !st.startup && (!prevOk || st.start - this.stEnd(prev) > c.seqGapTol)) this.setStartup(st, true); // broken at run time (variation, breakdown)
      if (st.startup){ s.startups++; s.breaks++; st.flags.push('break'); this.charge(`${row.id} start-up before ${h.name} · sequence broken`, c.startupCost, 'bad'); } }
    st.state = 'running'; st.actualStart = st.start;
    const v = this.level.variationPct ? (this.rng() * 2 - 1) * this.level.variationPct / 100 : 0;
    st.varFactor = 1 + v;
    if (st.type === 'LF'){
      st.actualMin = Math.max(5, Math.round(st.minDur * st.varFactor));
      st.actualEnd = Math.max(st.start + st.actualMin, st.start + st.dur);
    } else {
      st.actualEnd = st.start + Math.max(5, Math.round(st.dur * st.varFactor));
    }
    if (st.type === 'EAF'){ row.health = Math.max(0, row.health - c.refractoryWearPct); if (row.health < c.refractoryWearPct) this.emit(`${row.id} refractory at ${Math.round(row.health)}% · repair before the next heat`, 'warn', { kind:'refractoryLow' }); }
    if (st.type === 'CC'){
      const L = h.stages.LF, wait = L.state === 'done' ? st.start - (L.actualEnd + c.gapLC) : 0;
      if (wait > EPS){ s.tempLossMin += wait; const cost = Math.round(wait * c.tempLossPerMin); s.tempLossCost += cost; st.flags.push('wait'); this.charge(`${h.name} ladle waited ${Math.round(wait)} min at ${row.id}`, cost); }
      row.health = Math.max(0, row.health - c.tundishWearPct); row.mold = st.size; row.family = st.family; row.fresh = false;
      if (row.health < c.tundishWearPct) this.emit(`${row.id} tundish at ${Math.round(row.health)}% · change before the next heat`, 'warn', { kind:'tundishLow' });
    }
    return true;
  }
  finishStage(h, st){
    const c = this.cfg, s = this.stats;
    if (st.type === 'CC'){ // keep casting slowly if the next heat is close: back to back
      const next = this.rowPieces(st.row).find(p => p !== st && p.start >= st.start && !p.isBlock && p.state === 'planned');
      const maxDur = Math.round(st.nomDur * (1 + c.ccStretchPct / 100)) + this.startupPart(st);
      if (next && next.start > this.now + EPS && next.start - st.start <= maxDur + EPS){ st.dur = next.start - st.start; st.userDur = st.dur - this.startupPart(st); st.actualEnd = next.start; if (!st.flags.includes('slowed')) st.flags.push('slowed'); return; } }
    st.state = 'done';
    if (st.type === 'EAF'){ const extra = st.dur - st.nomDur; if (extra > EPS){ s.tempLossMin += extra; const cost = Math.round(extra * c.tempLossPerMin); s.tempLossCost += cost; if (!st.flags.includes('hold')) st.flags.push('hold'); this.charge(`${h.name} held ${Math.round(extra)} min in ${this.rows[st.row].id}`, cost); } }
    if (st.type === 'CC'){ h.done = true; s.cast++; s.tons += h.tons; s.revenue += c.revenuePerHeat; this.emit(`${h.name} cast on ${this.rows[st.row].id} · ${money(c.revenuePerHeat)}`, 'ok', { kind:'cast' }); }
  }
  blockStarted(b){
    const c = this.cfg, s = this.stats, row = this.rows[b.row];
    if (b.charged) return; b.charged = true;
    switch (b.kind){
      case 'TD': s.tundishChanges++; if (b.forced) s.forcedTundish++, s.breaks++; this.charge(`${row.id} ${b.forced ? 'forced ' : ''}tundish change`, b.forced ? c.tundishForcedCost : c.tundishCost, b.forced ? 'bad' : 'warn'); break;
      case 'REPAIR': s.repairs++; if (b.forced) s.forcedRepairs++; this.charge(`${row.id} ${b.forced ? 'forced ' : ''}refractory repair`, b.forced ? c.repairForcedCost : c.repairCost, b.forced ? 'bad' : 'warn'); break;
      case 'MOLD': s.moldChanges++; this.charge(`${row.id} mold change to ${b.size} mm`, c.moldChangeCost); break;
      case 'BREAKDOWN': s.breakdowns++; this.emit(`${row.id} BREAKDOWN · out for ${Math.round(b.dur)} min`, 'bad', { kind:'breakdown' }); break;
      case 'DOWNTIME': this.emit(`${row.id} maintenance window · ${Math.round(b.dur)} min`, '', { kind:'downtime' }); break;
    }
  }
  blockDone(b){
    const row = this.rows[b.row];
    if (b.applied) return; b.applied = true;
    if (b.kind === 'TD'){ row.health = 100; row.family = null; this.emit(`${row.id} new tundish · 100%`, 'ok', { kind:'tundishReset' }); }
    if (b.kind === 'REPAIR'){ row.health = 100; this.emit(`${row.id} refractory repaired · 100%`, 'ok', { kind:'repairDone' }); }
    if (b.kind === 'MOLD'){ row.mold = b.size; row.fresh = true; }
  }
  fireBreakdowns(){
    while (this.breakdownTimes.length && this.breakdownTimes[0].t <= this.now){
      const ev = this.breakdownTimes.shift();
      const running = this.rowPieces(ev.row).find(p => p.state === 'running');
      const start = running ? this.stEnd(running) : this.now;
      if (this.rowPieces(ev.row).some(p => p.isBlock && (p.kind === 'BREAKDOWN' || p.kind === 'DOWNTIME') && overlaps(start, start + ev.dur, p.start, this.stEnd(p)))) continue;
      const b = this.mkBlock('BREAKDOWN', ev.row, start, ev.dur, { forced:true, movable:false, removable:false }); this.blocks.push(b);
      this.emit(`${this.rows[ev.row].id} breaks down${running ? ' after the current heat' : ''} · ${ev.dur} min`, 'bad', { kind:'breakdownScheduled' });
      this.replan();
    }
  }
  tick(dm){
    if (this.finished) return;
    const c = this.cfg, s = this.stats;
    this.now = Math.min(this.now + dm, c.shiftMin);
    this.fireBreakdowns();
    this.replan();
    for (const b of this.blocks){ if (b.state === 'running' && !b.charged) this.blockStarted(b); if (b.state === 'done'){ if (!b.charged) this.blockStarted(b); this.blockDone(b); } }
    for (const h of this.heats){ if (!h.placed) continue;
      for (const t of ORDER){ const st = h.stages[t];
        if (st.state === 'planned' && st.start <= this.now + EPS){
          const row = this.rows[st.row];
          if (t === 'EAF' && row.health < c.refractoryWearPct - EPS){
            const b = this.mkBlock('REPAIR', st.row, this.now, c.repairForcedDur, { forced:true, movable:false, removable:false }); this.blocks.push(b);
            this.emit(`${row.id} REFRACTORY WORN OUT · forced ${c.repairForcedDur} min repair before ${h.name}`, 'bad', { kind:'forcedRepair' });
            this.replan(); continue; }
          if (t === 'CC' && row.health < c.tundishWearPct - EPS){
            const b = this.mkBlock('TD', st.row, this.now, c.tdForcedDur, { forced:true, movable:false, removable:false }); this.blocks.push(b);
            this.emit(`${row.id} TUNDISH WORN OUT · forced ${c.tdForcedDur} min change before ${h.name}`, 'bad', { kind:'forcedTundish' });
            this.replan(); continue; }
          if (!this.startStage(h, st)) continue; }
        if (st.state === 'running' && this.now >= st.actualEnd - EPS) finishSafe(this, h, st); } }
    if (this.now >= c.shiftMin - EPS){ this.finished = true; this.emit(`End of shift · ${s.cast} heats · ${money(this.score)}`, 'ok', { kind:'end' }); }
  }
  run(min, step){ step = step || 1; for (let m = 0; m < min && !this.finished; m += step) this.tick(Math.min(step, min - m)); }

  // ---------- summaries ----------
  won(){ return this.stats.cast >= this.level.target; }
  summary(){ return Object.assign({ level:this.level.id, now:this.clock(this.now), finished:this.finished, won:this.won(), score:this.score, scorePerHeat:Math.round(this.scorePerHeat),
    health:this.rows.filter(r => r.health != null).map(r => r.id + ' ' + Math.round(r.health) + '%'),
    placed:this.heats.filter(h => h.placed && !h.done).map(h => h.name), queue:this.queue.map(h => h.name) }, this.stats); }
  describeHeats(){ return this.heats.map(h => Object.assign({ name:h.name, size:h.size, family:h.family, done:h.done }, Object.fromEntries(ORDER.map(t => { const s = h.stages[t]; return [t, { row:s.row, start:Math.round(s.start*10)/10, dur:Math.round(s.dur), state:s.state, flags:s.flags.slice(), late:!!s.late }]; })))); }
  describeBlocks(){ return this.blocks.map(b => ({ kind:b.kind, row:b.row, start:Math.round(b.start), dur:b.dur, state:b.state, forced:b.forced, derived:b.derived, size:b.size })); }
}
function finishSafe(m, h, st){ m.finishStage(h, st); }

// ---------- bots (harness and calibration) ----------
/** naive: keeps the queue flowing, never plans tools */
const inFlight = m => m.heats.filter(h => h.placed && h.stages.CC.state === 'planned').length;
const wanted = m => 2 * m.rowsOfType('EAF').length + m.rowsOfType('CC').length;
function naiveBot(m){ if (inFlight(m) < wanted(m)) m.autoPlaceNext(); }
/** smart: plans repairs and tundish changes before health runs out, groups heats by billet size per caster */
function smartBot(m){
  const c = m.cfg;
  const tools = () => {
    for (const r of m.rowsOfType('EAF')){ const late = m.rowPieces(r).find(p => !p.isBlock && p.state === 'planned' && p.late); if (late) m.placeTool('REPAIR', r, late.start); }
    for (const r of m.rowsOfType('CC')){ const late = m.rowPieces(r).find(p => !p.isBlock && p.state === 'planned' && p.late); if (late) m.placeTool('TD', r, late.start); } };
  tools();
  for (const h of m.heats){ const L = h.stages.LF, C = h.stages.CC; if (!h.placed || C.state !== 'planned' || L.state === 'done') continue;
    const ready = L.start + L.minDur + c.gapLC, slack = C.start - ready; if (slack < 30) continue;
    let done = false;
    for (const r of m.rowsOfType('CC')){ if (r === C.row || done) continue;
      for (let delta = -Math.round(slack / c.snap) * c.snap; delta < 0 && !done; delta += c.snap){ if (m.previewValid(h, m.previewMove(h, 'CC', delta, r))){ m.moveHeat(h, 'CC', delta, r); done = true; } } } }
  let guard = 0;
  while (inFlight(m) < wanted(m) && guard++ < 4){
    // prefer a queued heat that continues a caster's current billet size and grade family
    const ends = m.rowsOfType('CC').map(r => { let fam = m.rows[r].family; for (const p of m.rowPieces(r)) if (!p.isBlock) fam = p.family; return { size:m.rowMoldAtEnd(r), fam }; });
    const pick = m.queue.find(h => ends.some(e => e.size === h.size && (!e.fam || e.fam === h.family))) || m.queue.find(h => ends.some(e => e.size === h.size)) || m.queue[0];
    if (m.autoPlaceNext(pick) == null) break; }
  tools();
}
/** runs a bot to the end of the shift; returns the number of player-like actions it took */
function runBot(model, bot, stepMin){ stepMin = stepMin || 5; let actions = 0; while (!model.finished){ const before = model.nextSeq; bot(model); if (model.nextSeq !== before) actions++; model.tick(stepMin); } return actions; }

return { PARAMS, LEVELS, ORDER, SIZES, FAMILIES, defaults, sanitize, Model, mulberry32, money, naiveBot, smartBot, runBot };
});
