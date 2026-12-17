/* Meltshop Scheduler — UI: canvas Gantt, drag and drop, KPIs. All meltshop logic lives in model.js */
(function(){
'use strict';
const { ORDER, TOOLS, LINE_TYPES, sanitize, validate, decodeConfig, groupColor } = Meltshop;
const STORE_KEY = 'msched.v2', SPLIT_KEY = 'msched.split', SPEED_KEY = 'msched.speed';
/** simulated minutes per real second */
const SPEEDS = [{ label:'×1', v:1/60, title:'Real time' }, { label:'×60', v:1, title:'1 simulated minute per second' }, { label:'×300', v:5, title:'5 simulated minutes per second' }, { label:'×900', v:15, title:'15 simulated minutes per second' }];

// ---------- configuration: link (?cfg=) ← this browser ← defaults ----------
function loadConfig(){
  const qs = new URLSearchParams(location.search);
  if (qs.get('cfg')){ const c = decodeConfig(qs.get('cfg')); if (c) return sanitize(c); }
  try { const raw = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); if (raw) return sanitize(raw); } catch (e) {}
  return sanitize(null);
}

// ---------- view state ----------
let M;
const V = { paused:true, started:false, drag:null, hover:null, split:0.10, speed:1 };
try { const s = parseFloat(localStorage.getItem(SPLIT_KEY)); if (s >= 0.05 && s <= 0.7) V.split = s; } catch (e) {}
try { const s = parseInt(localStorage.getItem(SPEED_KEY), 10); if (s >= 0 && s < SPEEDS.length) V.speed = s; } catch (e) {}
const COLORS = { td:'#35B8A0', repair:'#E3A72F', bad:'#E5484D', hot:'#F26B1D', mold:'#8B7CF6', drain:'#8FA3B8', down:'#7D8896' };
const esc = s => String(s).replace(/[&<>"]/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[ch]));
const fmtT = n => Math.round(n).toLocaleString('en-US');

function newSim(){
  M = new Meltshop.Model(loadConfig());
  M.on(onEvent);
  V.drag = null; V.hover = null; V.started = false; V.paused = true;
  const c = M.cfg;
  document.getElementById('plant').textContent = LINE_TYPES.map(L => `${c.plant[L.key].length} ${L.type === 'SCR' ? 'scrap' : L.short}`).join(' · ') + ` · ${c.plant.ladleTons} t`;
  document.getElementById('cfglink').href = 'config.html' + location.search;
  document.body.classList.toggle('queue-below', M.rows.length <= 5);
  resize(); renderQueue(); renderLog(); updateHud(); showStart();
}
function onEvent(e){ renderLog(); if (e.kind !== 'wait' && e.kind !== 'hold') renderQueue(); if (e.kind === 'end') showEnd(); updateHud(); }

// ---------- canvas ----------
const cv = document.getElementById('board'), ctx = cv.getContext('2d');
const G = { left:96, top:40, rowH:70, pieceH:32, right:8, edge:9 };
let W = 0, H = 0, DPR = 1, hatch = null, holdHatch = null;
function pattern(bg, stroke){ const pc = document.createElement('canvas'); pc.width = pc.height = 8; const p = pc.getContext('2d');
  p.fillStyle = bg; p.fillRect(0,0,8,8); p.strokeStyle = stroke; p.lineWidth = 2; p.beginPath(); p.moveTo(-2,10); p.lineTo(10,-2); p.moveTo(-2,2); p.lineTo(2,-2); p.moveTo(6,10); p.lineTo(10,6); p.stroke(); return ctx.createPattern(pc, 'repeat'); }
function resize(){
  if (!M) return;
  const wrap = cv.parentElement; W = Math.max(320, wrap.clientWidth);
  const n = M.rows.length, avail = Math.max(240, window.innerHeight * 0.72 - G.top);   // keep the whole board in view
  G.rowH = Math.max(44, Math.min(70, Math.floor(avail / n))); G.pieceH = Math.max(22, Math.min(32, G.rowH - 20));
  H = G.top + n * G.rowH + 6;
  G.left = W < 600 ? 80 : 104;
  DPR = window.devicePixelRatio || 1; cv.width = W * DPR; cv.height = H * DPR; cv.style.height = H + 'px';
  hatch = pattern('#1E242B', '#7A6230'); holdHatch = pattern('rgba(0,0,0,0)', 'rgba(242,107,29,.75)');
}
const ganttW = () => W - G.left - G.right;
const windowMin = () => Math.min(M.cfg.sim.windowMin, Math.max(180, ganttW() / 1.1));   // never below ~1.1 px per minute
const pxPerMin = () => ganttW() / windowMin();
const nowX = () => G.left + ganttW() * V.split;
const xOf = t => nowX() + (t - M.now) * pxPerMin();
const tOf = x => M.now + (x - nowX()) / pxPerMin();
const rowAt = y => { const i = Math.floor((y - G.top) / G.rowH); return i >= 0 && i < M.rows.length ? i : -1; };
const rowY = i => G.top + i * G.rowH;
const pieceY = i => rowY(i) + (G.rowH - G.pieceH) / 2;
const MONO = () => getComputedStyle(document.body).getPropertyValue('--mono');
function roundRect(x,y,w,h,r){ ctx.beginPath(); ctx.roundRect(x,y,w,h,r); }
function clipGantt(){ ctx.save(); ctx.beginPath(); ctx.rect(G.left, 0, ganttW(), H); ctx.clip(); }
function fitText(txt, maxW){ while (ctx.measureText(txt).width > maxW && txt.length > 3) txt = txt.slice(0, -2); return txt; }
function pieceColor(p){
  if (p.heat) return groupColor(M.cfg, p.heat.group);
  switch (p.kind){ case 'REPAIR': return COLORS.repair; case 'TD': return p.forced ? COLORS.bad : COLORS.td; case 'MOLD': return COLORS.mold; case 'DRAIN': case 'EDRAIN': return COLORS.drain; case 'BREAKDOWN': return COLORS.bad; default: return COLORS.down; }
}
function pieceLabel(p){
  if (p.isBlock) return M.blockLabel(p);
  let l = p.heat.name;
  if (p.type === 'EAF') l += ` ${p.heat.buckets}B`;
  if (p.type === 'CC') l += ` ${p.mold}`;
  if (p.type === 'LF' || p.dur > p.nomDur + 0.5) l += ' ' + Math.round(p.dur) + "'";
  if (p.state === 'done' && p.type === 'CC') l += ' ✓'; if (p.state === 'running') l += ' ▶';
  if (p.flags.includes('break')) l = '⚡ ' + l; if (p.flags.includes('wait')) l = '⌛ ' + l;
  return l;
}
/* draws a piece (stage or block) from xs to xe; opts.dur previews another duration */
function drawPiece(p, xs, xe, y, h, opts){
  opts = opts || {};
  const x0 = Math.max(G.left, xs), x1 = Math.min(W - G.right, xe); if (x1 - x0 < 1) return;
  const col = pieceColor(p), hatched = p.isBlock && (p.kind === 'REPAIR' || p.kind === 'BREAKDOWN' || p.kind === 'DOWNTIME');
  const bucket = p.isBlock && p.kind === 'BUCKET';
  if (bucket){ y += 3; h -= 6; }
  clipGantt();
  if (hatched){
    ctx.globalAlpha = p.state === 'done' ? .5 : 1; ctx.fillStyle = p.kind === 'REPAIR' && !p.forced ? hatch : (p.kind === 'DOWNTIME' ? 'rgba(125,136,150,.25)' : 'rgba(229,72,77,.35)'); roundRect(x0,y,x1-x0,h,3); ctx.fill();
    ctx.strokeStyle = p.kind === 'REPAIR' && !p.forced ? '#7A6230' : col; ctx.lineWidth = 1; ctx.setLineDash(p.kind === 'DOWNTIME' ? [4,3] : []); roundRect(x0+.5,y+.5,x1-x0-1,h-1,3); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
  } else if (p.state === 'done'){ ctx.globalAlpha = .42; ctx.fillStyle = col; roundRect(x0,y,x1-x0,h,3); ctx.fill(); ctx.globalAlpha = 1; }
  else if (p.state === 'running'){
    ctx.globalAlpha = .42; ctx.fillStyle = col; roundRect(x0,y,x1-x0,h,3); ctx.fill(); ctx.globalAlpha = 1;
    const px = Math.min(x1, nowX()); ctx.fillStyle = col; ctx.fillRect(x0, y, Math.max(0, px - x0), h);
    if (!p.isBlock && p.type !== 'LF'){ const nomEnd = xs + (p.nomDur + M.startupPart(p)) * pxPerMin();
      if (x1 > nomEnd + .5){ ctx.fillStyle = p.type === 'EAF' ? holdHatch : 'rgba(18,22,27,.25)'; ctx.fillRect(Math.max(x0, nomEnd), y, x1 - Math.max(x0, nomEnd), h); } }
  } else {
    ctx.globalAlpha = bucket ? .7 : 1; ctx.fillStyle = col; roundRect(x0,y,x1-x0,h,3); ctx.fill(); ctx.globalAlpha = 1;
    if (p.isBlock && p.derived){ ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.setLineDash([3,3]); ctx.lineWidth = 1; roundRect(x0+.5,y+.5,x1-x0-1,h-1,3); ctx.stroke(); ctx.setLineDash([]); }
    const base = p.type === 'LF' ? p.minDur : ((p.nomDur || p.dur) + (p.isBlock ? 0 : M.startupPart(p))), dur = opts.dur != null ? opts.dur : p.dur;
    if (!p.isBlock && dur > base + .5){ const xm = xs + base * pxPerMin(); ctx.fillStyle = p.type === 'EAF' ? holdHatch : 'rgba(18,22,27,.22)'; ctx.fillRect(Math.max(x0, xm), y, x1 - Math.max(x0, xm), h); }
  }
  const su = !p.isBlock && p.type !== 'LF' && p.startup ? M.startupPart(p) : 0;
  if (su){ // cold start prefix
    const xsu = Math.min(x1, xs + su * pxPerMin()); if (xsu > x0){ ctx.fillStyle = p.coldCause === 'gap' || p.coldCause === 'stop' ? 'rgba(229,72,77,.8)' : p.type === 'EAF' ? 'rgba(96,110,128,.9)' : 'rgba(125,136,150,.85)'; roundRect(x0, y, xsu - x0, h, 3); ctx.fill();
      if (xsu - x0 > 24){ ctx.fillStyle = '#FFD3B8'; ctx.font = '700 9px ' + MONO(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(xsu - x0 > 46 ? 'COLD START' : 'COLD', (x0 + xsu) / 2, y + h / 2); } } }
  if (p.late && p.state !== 'done'){ ctx.strokeStyle = COLORS.bad; ctx.lineWidth = 2; ctx.setLineDash([4,3]); roundRect(x0+1,y+1,x1-x0-2,h-2,3); ctx.stroke(); ctx.setLineDash([]); }
  if (opts.hover){ ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2; roundRect(x0+1,y+1,x1-x0-2,h-2,3); ctx.stroke(); }
  if (opts.hover && !p.isBlock && p.type !== 'LF' && (p.state === 'planned' || p.state === 'running')){ ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillRect(x1 - 5, y + 6, 3, h - 12); }
  ctx.fillStyle = hatched ? (p.kind === 'REPAIR' && !p.forced ? COLORS.repair : '#FFD3B8') : (p.state === 'planned' && (!p.isBlock || bucket) ? '#12161B' : '#E8EDF2');
  ctx.font = `700 ${bucket ? 9 : 10}px ` + MONO(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const lx0 = su ? Math.min(x1, xs + su * pxPerMin()) : x0;
  if (x1 - lx0 > 26){ const txt = fitText(pieceLabel(p), x1 - lx0 - 6); ctx.fillText(txt, (lx0+x1)/2, y+h/2); }
  ctx.restore();
}
function drawGhost(pieces, valid){
  const col = valid ? COLORS.hot : COLORS.bad;
  clipGantt();
  for (const p of pieces){ const x0 = xOf(p.start), x1 = xOf(p.start + p.dur), y = pieceY(p.row), h = G.pieceH;
    ctx.fillStyle = col; ctx.globalAlpha = .28; roundRect(x0,y,x1-x0,h,3); ctx.fill(); ctx.globalAlpha = 1;
    ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.setLineDash([5,3]); roundRect(x0,y,x1-x0,h,3); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = col; ctx.font = '700 10px ' + MONO(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(M.clock(p.start), (x0+x1)/2, y+h/2); }
  ctx.restore();
}
function healthColor(h){ return h < 30 ? COLORS.bad : h < 50 ? COLORS.repair : COLORS.td; }
function draw(){
  if (!M) return;
  ctx.setTransform(DPR,0,0,DPR,0,0); ctx.clearRect(0,0,W,H);
  const gw = ganttW(), nx = nowX(), gh = M.rows.length * G.rowH, mono = MONO();
  ctx.fillStyle = '#1A1F26'; ctx.fillRect(G.left, G.top, nx - G.left, gh);
  ctx.fillStyle = '#14191F'; ctx.fillRect(nx, G.top, G.left + gw - nx, gh);
  // process areas: a faint band behind each group of rows
  let prevType = null;
  for (let i = 0; i < M.rows.length; i++){ const r = M.rows[i]; if (r.type === 'SCR'){ ctx.fillStyle = 'rgba(255,255,255,.015)'; ctx.fillRect(G.left, rowY(i), gw, G.rowH); }
    if (prevType && prevType !== r.type){ ctx.strokeStyle = '#3A4552'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(4, rowY(i) + .5); ctx.lineTo(W - G.right, rowY(i) + .5); ctx.stroke(); }
    prevType = r.type; }
  ctx.font = '10px ' + mono; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  const t0 = Math.floor(tOf(G.left) / 60) * 60, t1 = tOf(W - G.right);
  if (!isFinite(t0) || !isFinite(t1) || t1 - t0 > 24*60*4) return;
  const labelEvery = pxPerMin() * 60 < 48 ? 120 : 60;
  for (let t = t0; t <= t1; t += 30){ const x = xOf(t); if (x < G.left || x > W - G.right) continue;
    ctx.strokeStyle = t % 60 === 0 ? '#242C36' : '#1D242C'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, G.top); ctx.lineTo(x, G.top + gh); ctx.stroke();
    if (t % labelEvery === 0 && Math.abs(x - nx) > 30){ ctx.fillStyle = '#7D8896'; ctx.fillText(M.clock(t), x, 16); } }
  ctx.fillStyle = '#5B6672'; ctx.font = '9px ' + mono; ctx.textAlign = 'left'; if (nx - G.left > 44) ctx.fillText('PAST', G.left + 4, 33); ctx.fillText('PLAN', nx + 8, 33);
  const xe = xOf(M.cfg.sim.horizonMin); if (xe >= G.left && xe <= W - G.right){
    ctx.setLineDash([6,4]); ctx.strokeStyle = COLORS.repair; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(xe, G.top - 6); ctx.lineTo(xe, G.top + gh); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = COLORS.repair; ctx.textAlign = 'right'; ctx.fillText('END OF HORIZON', xe - 4, 33); ctx.fillStyle = 'rgba(227,167,47,.06)'; ctx.fillRect(xe, G.top, W - G.right - xe, gh); }
  for (let i = 0; i < M.rows.length; i++){ const y = rowY(i), r = M.rows[i];
    ctx.strokeStyle = '#242C36'; ctx.beginPath(); ctx.moveTo(8, y + G.rowH); ctx.lineTo(W - G.right, y + G.rowH); ctx.stroke();
    ctx.fillStyle = r.type === 'SCR' ? '#7D8896' : '#C9D1D9'; ctx.font = '700 12px ' + mono; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    const hasHealth = r.health != null;
    ctx.fillText(fitText(r.id, G.left - 16), 10, y + G.rowH/2 - (hasHealth ? 9 : 0));
    if (hasHealth){ const hc = healthColor(r.health); ctx.fillStyle = hc; ctx.font = '700 11px ' + mono; ctx.fillText(Math.round(r.health) + '%', 10, y + G.rowH/2 + 8);
      const bx = 46, bw = G.left - bx - 10; ctx.fillStyle = '#2A323C'; ctx.fillRect(bx, y + G.rowH/2 + 5, bw, 6); ctx.fillStyle = hc; ctx.fillRect(bx, y + G.rowH/2 + 5, bw * r.health / 100, 6);
      if (r.type === 'CC' && G.left > 90){ ctx.fillStyle = '#7D8896'; ctx.font = '10px ' + mono; ctx.textAlign = 'right'; ctx.fillText(fitText(r.mold, 40), G.left - 8, y + G.rowH/2 - 9); } }
    const d = V.drag; const target = d && (d.type === 'new' || d.type === 'newTool') && d.row === i;
    if (target){ ctx.fillStyle = 'rgba(242,107,29,.06)'; ctx.fillRect(G.left, y, gw, G.rowH); } }
  const hover = V.drag ? null : V.hover;
  for (const b of M.blocks){ let off = b.state === 'planned' ? (b._anim || (b.heat && b.heat._anim) || 0) : 0; let row = b.row; if (V.drag && V.drag.type === 'moveBlock' && V.drag.block === b){ off += V.drag.delta; if (V.drag.rowTo != null) row = V.drag.rowTo; }
    drawPiece(b, xOf(b.start + off), xOf(M.stEnd(b) + off), pieceY(row), G.pieceH, { hover: hover && (hover.block === b || (b.heat && hover.heat === b.heat)) }); }
  for (const h of M.heats){ if (!h.placed) continue;
    const pv = (V.drag && (V.drag.type === 'move' || V.drag.type === 'resize') && V.drag.heat === h) ? V.drag.pv : null;
    for (const t of ORDER){ const st = h.stages[t]; const off = st.state === 'planned' ? (h._anim || 0) : 0;
      let s = st.start + off, e = M.stEnd(st) + off, dur = null, row = st.row;
      if (pv){ if (t === 'EAF' && pv.eChanged){ s = pv.eS; e = pv.eS + pv.eDur; dur = pv.eDur; row = pv.eRow; } if (t === 'LF'){ s = pv.lS; e = pv.lS + pv.lDur; dur = pv.lDur; row = pv.lRow; } if (t === 'CC' && pv.cChanged){ s = pv.cS; e = pv.cS + pv.cDur; dur = pv.cDur; row = pv.cRow; } }
      drawPiece(st, xOf(s), xOf(e), pieceY(row), G.pieceH, { hover: hover && hover.heat === h, dur }); } }
  const d = V.drag;
  if (d && (d.type === 'move' || d.type === 'resize') && !d.valid && d.pv){ const pv = d.pv; ctx.fillStyle = 'rgba(229,72,77,.25)'; clipGantt();
    const rects = []; if (pv.eChanged) rects.push([pv.eRow, pv.eS, pv.eDur]); rects.push([pv.lRow, pv.lS, Math.max(pv.lDur, 4)]); if (pv.cChanged) rects.push([pv.cRow, pv.cS, pv.cDur]);
    for (const [r, s, dur] of rects) ctx.fillRect(xOf(s), pieceY(r), dur * pxPerMin(), G.pieceH); ctx.restore(); }
  if (d && d.type === 'moveBlock' && !d.valid){ const b = d.block; ctx.fillStyle = 'rgba(229,72,77,.25)'; clipGantt(); ctx.fillRect(xOf(b.start + d.delta), pieceY(d.rowTo != null ? d.rowTo : b.row), b.dur * pxPerMin(), G.pieceH); ctx.restore(); }
  if (d && (d.type === 'new' || d.type === 'newTool') && d.pieces) drawGhost(d.pieces, d.valid);
  // NOW line with a draggable handle
  ctx.strokeStyle = COLORS.hot; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(nx, G.top - 4); ctx.lineTo(nx, G.top + gh); ctx.stroke();
  ctx.fillStyle = COLORS.hot; roundRect(nx - 14, 2, 28, 14, 3); ctx.fill(); ctx.fillStyle = '#12161B'; ctx.font = '700 9px ' + mono; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('◂ NOW ▸', nx, 9);
  ctx.fillStyle = COLORS.hot; ctx.beginPath(); ctx.moveTo(nx - 6, G.top - 8); ctx.lineTo(nx + 6, G.top - 8); ctx.lineTo(nx, G.top); ctx.fill();
}

// ---------- input ----------
const queueEl = document.getElementById('queue'), cardsEl = document.getElementById('cards'), toolsEl = document.getElementById('tools'), ghostEl = document.getElementById('ghost');
function canvasPos(ev){ const r = cv.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top, inside: ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom }; }
function overQueue(ev){ const r = queueEl.getBoundingClientRect(); return ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom; }
function nearNow(x, y){ return Math.abs(x - nowX()) <= 10 && y < G.top + M.rows.length * G.rowH; }
function hit(x, y){ const r = rowAt(y); if (r < 0 || x < G.left) return null; const p = M.pieceAt(r, tOf(x)); if (!p) return null;
  const nearEdge = !p.isBlock && p.type !== 'LF' && (p.state === 'planned' || p.state === 'running') && Math.abs(x - xOf(M.stEnd(p))) <= G.edge;
  return { p, edge: nearEdge }; }
const interactive = () => V.started && !M.finished;
const rowTypeName = t => t === 'EAF' ? 'an EAF' : t === 'CC' ? 'a caster' : t;

function startCardDrag(ev, el, drag){ V.drag = drag; ghostEl.innerHTML = el.outerHTML; ghostEl.style.display = 'block'; moveGhost(ev); el.style.opacity = .35; ev.preventDefault(); }
cardsEl.addEventListener('pointerdown', ev => { if (ev.target.closest('button')) return; const el = ev.target.closest('.card'); if (!el || !interactive()) return; const heat = M.backlog.find(h => h.id === +el.dataset.id); if (heat) startCardDrag(ev, el, { type:'new', heat, pieces:null, valid:false, row:-1 }); });
cardsEl.addEventListener('click', ev => { const b = ev.target.closest('button[data-bk]'); if (!b) return; const heat = M.backlog.find(h => h.id === +b.closest('.card').dataset.id); if (heat){ M.setBuckets(heat, heat.buckets + +b.dataset.bk); renderQueue(); } });
toolsEl.addEventListener('pointerdown', ev => { const el = ev.target.closest('.card'); if (!el || !interactive()) return; startCardDrag(ev, el, { type:'newTool', tool:el.dataset.tool, pieces:null, valid:false, row:-1 }); });
document.getElementById('btn-auto').addEventListener('click', () => { if (interactive()) M.autoPlaceNext(); });
cv.addEventListener('pointerdown', ev => {
  const { x, y } = canvasPos(ev);
  if (nearNow(x, y) && !hit(x, y)){ V.drag = { type:'split' }; cv.style.cursor = 'col-resize'; return; }
  if (!interactive()) return;
  const h = hit(x, y); if (!h) return; const p = h.p;
  if (p.isBlock){ if (p.movable && p.state === 'planned'){ V.drag = { type:'moveBlock', block:p, grabT:tOf(x), delta:0, rowTo:null, valid:true }; cv.style.cursor = 'grabbing'; } return; }
  if (h.edge){ const pv = M.previewResize(p.heat, p.type, p.dur); if (!pv) return; V.drag = { type:'resize', heat:p.heat, stype:p.type, origDur:p.dur, grabT:tOf(x), pv, valid:true }; cv.style.cursor = 'col-resize'; return; }
  if (p.state === 'planned'){ const pv = M.previewMove(p.heat, p.type, 0); if (!pv) return; V.drag = { type:'move', heat:p.heat, handle:p.type, grabT:tOf(x), delta:0, rowTo:null, pv, valid:true }; cv.style.cursor = 'grabbing'; }
});
window.addEventListener('pointermove', ev => {
  if (!M) return;
  if (!V.drag){ const { x, y, inside } = canvasPos(ev); const h = inside ? hit(x, y) : null;
    V.hover = h ? (h.p.isBlock && !h.p.heat ? { block:h.p } : { heat:h.p.heat }) : null;
    let cur = 'default';
    if (inside && nearNow(x, y) && !h) cur = 'col-resize';
    else if (h){ const p = h.p; if (h.edge) cur = 'col-resize'; else if (p.state === 'planned' && (!p.isBlock || p.movable)) cur = (p.isBlock || p.type === 'LF') ? 'grab' : 'ew-resize'; }
    cv.style.cursor = cur; return; }
  const d = V.drag;
  if (d.type === 'split'){ const { x } = canvasPos(ev); V.split = Math.max(0.05, Math.min(0.7, (x - G.left) / ganttW())); try { localStorage.setItem(SPLIT_KEY, V.split.toFixed(3)); } catch (e) {} return; }
  if (d.type === 'new' || d.type === 'newTool'){ moveGhost(ev); const { x, y, inside } = canvasPos(ev); const r = inside ? rowAt(y) : -1; d.row = r; d.pieces = null; d.valid = false;
    if (r >= 0 && x >= G.left){ const type = M.rows[r].type;
      if (d.type === 'new'){ if (ORDER.includes(type)){ const dur = d.heat.stages[type].dur; d.pieces = M.computeTriple(d.heat, type, r, M.snap(tOf(x) - dur/2)); d.valid = M.piecesValid(d.pieces, d.heat); } }
      else { const tool = TOOLS[d.tool], dur = M.toolDur(d.tool); if (type === tool.rowType){ const s = M.snap(tOf(x) - dur/2); d.pieces = [{ row:r, start:s, dur }]; d.valid = M.piecesValid(d.pieces) || M.canInsertTool(r, s); } } }
  } else if (d.type === 'move'){ const { x, y } = canvasPos(ev); d.delta = M.snap(tOf(x) - d.grabT); const r = rowAt(y); d.rowTo = r >= 0 && M.rows[r].type === d.handle ? r : null;
    d.pv = M.previewMove(d.heat, d.handle, d.delta, d.rowTo); d.valid = M.previewValid(d.heat, d.pv);
    queueEl.classList.toggle('drop-target', d.handle === 'LF' && overQueue(ev) && ORDER.every(t => d.heat.stages[t].state === 'planned'));
  } else if (d.type === 'resize'){ const { x } = canvasPos(ev); d.newDur = M.snap(d.origDur + tOf(x) - d.grabT); d.pv = M.previewResize(d.heat, d.stype, d.newDur); d.valid = M.previewValid(d.heat, d.pv);
  } else { const { x, y } = canvasPos(ev); d.delta = M.snap(tOf(x) - d.grabT); const r = rowAt(y); d.rowTo = r >= 0 && M.rows[r].type === M.rows[d.block.row].type ? r : null; d.valid = M.blockMoveValid(d.block, d.delta, d.rowTo); queueEl.classList.toggle('drop-target', d.block.removable && overQueue(ev)); }
});
window.addEventListener('pointerup', ev => {
  const d = V.drag; if (!d) return; V.drag = null; cv.style.cursor = 'default'; queueEl.classList.remove('drop-target');
  if (d.type === 'split') return;
  if (d.type === 'new'){ ghostEl.style.display = 'none'; renderQueue();
    if (d.pieces && d.valid){ const slid = M.placeHeat(d.heat, d.pieces); d.heat._anim = slid; }
    else if (d.pieces){ const cc = d.pieces.find(p => p.type === 'CC'); M.emit(cc && !M.ccAllows(cc.row, d.heat.mold) ? `${d.heat.name} needs mold ${d.heat.mold}: ${M.rows[cc.row].id} does not have it` : `${d.heat.name} does not fit there · it overlaps another piece or the past`, 'bad'); }
    else if (d.row >= 0 && M.rows[d.row].type === 'SCR') M.emit('Drop heats on an EAF, LF or caster row; their scrap buckets are planned automatically', 'bad');
  } else if (d.type === 'newTool'){ ghostEl.style.display = 'none'; renderQueue();
    if (d.pieces && d.valid){ const b = M.placeTool(d.tool, d.pieces[0].row, d.pieces[0].start); if (b) b._anim = b.slid; else M.emit(`${TOOLS[d.tool].label} does not fit there`, 'bad'); }
    else if (d.pieces) M.emit(`${TOOLS[d.tool].label} does not fit there · it overlaps the past`, 'bad');
    else if (d.row >= 0) M.emit(`A ${TOOLS[d.tool].label.toLowerCase()} goes on ${rowTypeName(TOOLS[d.tool].rowType)} row`, 'bad');
  } else if (d.type === 'move'){
    if (d.handle === 'LF' && overQueue(ev) && ORDER.every(t => d.heat.stages[t].state === 'planned')){ M.unplaceHeat(d.heat); return; }
    if ((d.delta !== 0 || d.rowTo != null) && !M.moveHeat(d.heat, d.handle, d.delta, d.rowTo)){
      const why = d.handle === 'CC' && d.rowTo != null && !M.ccAllows(d.rowTo, d.heat.mold) ? ` · ${M.rows[d.rowTo].id} has no mold ${d.heat.mold}` : (d.pv && d.pv.lDur < d.heat.stages.LF.minDur ? ' · the LF needs at least ' + d.heat.stages.LF.minDur + ' min' : '');
      M.emit(`Invalid move · ${d.heat.name}${why}`, 'bad'); }
  } else if (d.type === 'resize'){
    if (d.newDur != null && d.newDur !== d.origDur && !M.resizeStage(d.heat, d.stype, d.newDur)) M.emit(`Cannot set ${d.heat.name} ${d.stype} to ${Math.round(d.newDur)} min`, 'bad');
  } else {
    if (d.block.removable && overQueue(ev)){ M.removeBlock(d.block); return; }
    if ((d.delta !== 0 || d.rowTo != null) && !M.moveBlock(d.block, d.delta, d.rowTo)) M.emit('Invalid move · ' + M.toolName(d.block).toLowerCase(), 'bad');
  }
});
function moveGhost(ev){ ghostEl.style.left = ev.clientX + 'px'; ghostEl.style.top = ev.clientY + 'px'; }
document.getElementById('btn-pause').addEventListener('click', togglePause);
function setPauseLabel(){ const b = document.getElementById('btn-pause'); b.textContent = V.paused ? '▶ run' : '⏸ pause'; b.classList.toggle('on', V.paused && V.started); }
function togglePause(){ if (!interactive()) return; V.paused = !V.paused; setPauseLabel(); }
window.addEventListener('keydown', ev => { if (ev.code === 'Space' && interactive() && !ev.target.closest('input,button,a')){ ev.preventDefault(); togglePause(); } });
window.addEventListener('resize', resize);
const speedsEl = document.getElementById('speeds');
function renderSpeeds(){ speedsEl.innerHTML = SPEEDS.map((s, i) => `<button data-i="${i}" class="${i === V.speed ? 'on' : ''}" title="${s.title}" aria-pressed="${i === V.speed}">${s.label}</button>`).join(''); }
speedsEl.addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; V.speed = +b.dataset.i; try { localStorage.setItem(SPEED_KEY, V.speed); } catch (e) {} renderSpeeds(); });

// ---------- DOM ----------
function cardHtml(h, first){
  const d = h.stages, tot = d.EAF.dur + d.LF.minDur + d.CC.dur, col = groupColor(M.cfg, h.group);
  return `<div class="card${first ? ' first' : ''}" data-id="${h.id}" style="--c:${col}">
    <div class="t"><b>${h.name} <span>${esc(h.order)}</span></b>
      <span class="bk" title="Scrap buckets for this heat"><button data-bk="-1" aria-label="One bucket less">−</button>${h.buckets} bkt<button data-bk="1" aria-label="One bucket more">+</button></span></div>
    <div class="g">${esc(h.grade)} · ${esc(h.mold)} · ${h.length} m · ${h.tons} t</div>
    <div class="bar"><i style="flex:${d.EAF.dur/tot};opacity:.5"></i><i style="flex:${d.LF.minDur/tot};opacity:.75"></i><i style="flex:${d.CC.dur/tot}"></i></div>
    <div class="d">EAF ${d.EAF.dur}' · LF ≥ ${d.LF.minDur}' · CC ${d.CC.dur}'</div></div>`;
}
function toolsHtml(){
  const t = M.cfg.times;
  return `<div class="card tool" data-tool="REPAIR" style="--c:${COLORS.repair}"><div class="t"><b>Refractory repair</b><span>${t.repairDur}'</span></div>
      <div class="d">EAF row · restores 100% · every ${t.refractoryLife} heats · worn out = ${t.repairForcedDur}' forced</div></div>
    <div class="card tool" data-tool="EDRAIN" style="--c:${COLORS.drain}"><div class="t"><b>Drain furnace</b><span>${t.eafDrainDur}'</span></div>
      <div class="d">EAF row · taps the hot heel, furnace left empty · next heat is a cold start: +${M.startupPart({ type:'EAF', startup:true })}' and +${M.cfg.buckets.eafColdExtraBuckets} bucket${M.cfg.buckets.eafColdExtraBuckets === 1 ? '' : 's'}</div></div>
    <div class="card tool" data-tool="TD" style="--c:${COLORS.td}"><div class="t"><b>Tundish change</b><span>${t.tdDur}'</span></div>
      <div class="d">caster row · flying change, keeps the sequence · ${t.tundishLife} heats per tundish · worn out = ${t.tdForcedDur}' forced</div></div>
    <div class="card tool" data-tool="DRAIN" style="--c:${COLORS.drain}"><div class="t"><b>Drain caster</b><span>${t.drainDur}'</span></div>
      <div class="d">caster row · ends the sequence on purpose · the next heat needs a cold start</div></div>`;
}
function renderQueue(){
  const q = M.queue;
  cardsEl.innerHTML = q.length ? q.map((h, i) => cardHtml(h, i === 0)).join('') : '<div class="empty">Order book done: no heats left.</div>';
  document.getElementById('qcount').textContent = `${M.backlog.length} left`;
  if (!toolsEl.innerHTML) toolsEl.innerHTML = toolsHtml();
}
function renderLog(){ document.getElementById('log').innerHTML = M.log.slice(0, 14).map(l => `<div class="${l.cls}"><b>${M.clock(l.t)}</b> ${esc(l.text)}</div>`).join(''); }
function setStat(id, v, cls){ const el = document.getElementById(id); el.querySelector('.v').innerHTML = v; el.className = 'stat' + (cls ? ' ' + cls : ''); }
function updateHud(){
  const k = M.kpis();
  document.getElementById('clock').innerHTML = `<small>day ${M.day(M.now)}</small>${M.clock(M.now)}`;
  setStat('st-heats', `${k.heats} <small>+${k.planned} planned</small>`);
  setStat('st-tons', fmtT(k.tons) + ' <small>t</small>');
  setStat('st-tph', fmtT(k.tph) + ' <small>t/h</small>');
  setStat('st-util', Math.round(k.ccUtil * 100) + '%', M.now > 120 && k.ccUtil < .5 ? 'warn' : '');
  setStat('st-cold', `${k.coldStarts} <small>CC · ${k.eafColdStarts} EAF · ${k.breaks} broken</small>`, k.breaks ? 'bad' : '');
  setStat('st-wait', Math.round(k.waitMin) + ' <small>min</small>', k.waitMin ? 'warn' : '');
}
const overlay = document.getElementById('overlay'), modal = document.getElementById('modal');
function showStart(){
  const c = M.cfg, t = c.times, B = c.buckets; overlay.hidden = false;
  const heats = M.backlog.length, warns = validate(c);
  const cc = c.plant.cc.map(x => `${esc(x.name)} (${x.molds.map(esc).join('/')})`).join(', ');
  modal.innerHTML = `<h3>MELTSHOP SCHEDULER · PROOF OF CONCEPT</h3><h2>Plan ${heats} heats from ${c.orders.length} orders over ${Math.round(c.sim.horizonMin / 60)} hours.</h2>
    <p class="plant">${c.plant.scrap.length} scrap line${c.plant.scrap.length === 1 ? '' : 's'} · ${c.plant.eaf.length} EAF · ${c.plant.lf.length} LF · casters ${cc} · ladle ${c.plant.ladleTons} t · start ${M.clock(0)}</p>
    ${warns.length ? `<div class="warns">${warns.map(esc).join('<br>')}</div>` : ''}
    <ul><li>Drag a heat from the queue onto any EAF, LF or caster row. The other stages place themselves and slide left until they hit something. Its <b>${B.defaultPerHeat} scrap buckets</b> (change with − / + on the card) are planned on the scrap lines just in time: bucket 1 at EAF start, the next ones every ${B.rechargeEvery} min.</li>
        <li>Drag the <b>EAF</b> or <b>CC</b> piece to move it alone (the LF adjusts), the <b>LF</b> to move the whole heat. Pull the <b>right edge</b> of an EAF to hold steel or of a caster piece to cast slower (up to +${t.ccStretchPct}%).</li>
        <li>Casters keep heats <b>back to back</b>. A gap, a mold change, a caster drain or a stop means a <b>cold start</b> (time per mold) with a new tundish. Switching grade group inside a sequence needs a flying tundish change.</li>
        <li>An <b>empty furnace</b> (after a furnace drain, a forced repair or more than ${t.eafColdIdleMin ? t.eafColdIdleMin + ' min' : 'ever'} idle) has no hot heel: its next heat is an EAF cold start, ${M.startupPart({ type:'EAF', startup:true })} min longer with ${B.eafColdExtraBuckets} extra bucket${B.eafColdExtraBuckets === 1 ? '' : 's'}.</li>
        <li>Plan refractory repairs and tundish changes before health runs out (row titles); a red dashed outline marks a heat that would run out.</li></ul>
    <p class="fine">Speed buttons change how fast simulated time runs. Drag the <b>NOW</b> handle to show more or less of the past. <kbd>space</kbd> pauses. <a href="config.html${esc(location.search)}">Configure the plant, products and order book</a></p>
    <button id="btn-start">START SIMULATION</button>`;
  document.getElementById('btn-start').onclick = start;
}
function start(){ if (V.started) return; overlay.hidden = true; V.started = true; V.paused = false; setPauseLabel(); M.emit('Simulation started'); }
function showEnd(){
  const s = M.stats, k = M.kpis(); overlay.hidden = false; V.paused = true; setPauseLabel();
  modal.innerHTML = `<h3>END OF HORIZON</h3><h2>${k.heats} heats cast, ${fmtT(k.tons)} t in ${Math.round(M.cfg.sim.horizonMin / 60)} hours.</h2>
    <div class="row"><div><div class="k">CAST RATE</div><div class="v">${fmtT(k.tph)} t/h</div></div><div><div class="k">CASTER UTILIZATION</div><div class="v">${Math.round(k.ccUtil * 100)}%</div></div>
      <div><div class="k">COLD STARTS CC / EAF</div><div class="v">${k.coldStarts} / ${k.eafColdStarts}</div></div><div><div class="k">BROKEN SEQUENCES</div><div class="v">${k.breaks}</div></div>
      <div><div class="k">STEEL WAITING</div><div class="v">${Math.round(k.waitMin)} min</div></div><div><div class="k">FORCED STOPS</div><div class="v">${s.forcedRepairs + s.forcedTundish}</div></div></div>
    <p class="fine">Buckets prepared ${s.buckets} · repairs ${s.repairs} · tundish changes ${s.tundishChanges} · mold changes ${s.moldChanges} · caster drains ${s.drains} · furnace drains ${s.eafDrains} · breakdowns ${s.breakdowns} · EAF hold ${Math.round(s.eafHoldMin)} min · ladle wait ${Math.round(s.ladleWaitMin)} min · ${k.backlog} heats left in the order book</p>
    <button id="btn-again">RESTART</button> <a href="config.html${esc(location.search)}" class="cfg">Configure</a>`;
  document.getElementById('btn-again').onclick = newSim;
}

// ---------- loop ----------
let last = performance.now();
function frame(t){
  const dt = Math.min(.25, (t - last) / 1000); last = t;
  if (M){
    if (V.started && !V.paused && !M.finished){ M.tick(dt * SPEEDS[V.speed].v); updateHud(); }
    const ease = o => { o._anim += (0 - o._anim) * Math.min(1, dt * 10); if (Math.abs(o._anim) < .3) o._anim = 0; };
    for (const h of M.heats) if (h._anim) ease(h);
    for (const b of M.blocks) if (b._anim) ease(b);
    draw(); }
  requestAnimationFrame(frame);
}

// ---------- debug API ----------
const heatBy = name => M.heats.find(h => h.name === name) || M.backlog.find(h => h.name === name);
window.sched = {
  get model(){ return M; }, get cfg(){ return M.cfg; }, draw, start, restart:newSim,
  pause(){ if (!V.paused) togglePause(); }, resume(){ if (V.paused) togglePause(); }, setSpeed(i){ V.speed = i; renderSpeeds(); },
  setSplit(f){ V.split = f; }, tick(min){ M.run(min, 1); updateHud(); },
  snapshot(scale){ scale = scale || .6; draw(); const c = document.createElement('canvas'); c.width = W * scale; c.height = H * scale; c.getContext('2d').drawImage(cv, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', .8); },
  placeAuto(){ return M.autoPlaceNext(); }, placeTool(kind, row){ return M.autoPlaceTool(kind, row); },
  autoFill(min){ for (let i = 0; i < (min || 5); i += 5){ M.autoFill(); M.run(5, 1); } renderQueue(); updateHud(); },
  move(name, handle, delta, row){ const h = heatBy(name); return h ? M.moveHeat(h, handle || 'LF', delta, row) : false; },
  resize(name, type, dur){ const h = heatBy(name); return h ? M.resizeStage(h, type, dur) : false; },
  unplace(name){ const h = heatBy(name); return h ? M.unplaceHeat(h) : false; },
  setBuckets(name, n){ const h = heatBy(name); const ok = h ? M.setBuckets(h, n) : false; renderQueue(); return ok; },
  summary(){ return M.summary(); }, kpis(){ return M.kpis(); }, heats(){ return M.describeHeats(); }, blocks(){ return M.describeBlocks(); },
  layout(){ return { W, H, rows:M.rows.length, rowH:G.rowH, pxPerMin:pxPerMin(), split:V.split, queueBelow:document.body.classList.contains('queue-below') }; },
};

renderSpeeds(); newSim(); requestAnimationFrame(frame);
})();
