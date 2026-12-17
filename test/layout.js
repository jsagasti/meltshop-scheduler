#!/usr/bin/env node
/* Layout harness: opens every level on phone, tablet and desktop viewports with Playwright,
   checks that the board, queue and controls fit and are usable, saves screenshots and scores 0-100.
   Usage: node test/layout.js [--levels 1,3,6] [--no-shots] */
const path = require('path');
const fs = require('fs');
const http = require('http');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const levels = (args.includes('--levels') ? args[args.indexOf('--levels') + 1] : '1,2,3,4,5,6').split(',').map(Number);
const shots = !args.includes('--no-shots');
const DEVICES = [
  { name:'phone-390', w:390, h:844, kind:'phone', touch:true },
  { name:'phone-412', w:412, h:915, kind:'phone', touch:true },
  { name:'tablet-768', w:768, h:1024, kind:'tablet', touch:true },
  { name:'tablet-1024', w:1024, h:768, kind:'tablet', touch:true },
  { name:'desktop-1366', w:1366, h:768, kind:'desktop', touch:false },
  { name:'desktop-1920', w:1920, h:1080, kind:'desktop', touch:false },
];
const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css', '.svg':'image/svg+xml', '.json':'application/json' };

function serve(){
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const file = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
      fs.readFile(file, (err, data) => { if (err){ res.writeHead(404); res.end('nope'); return; } res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' }); res.end(data); });
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

async function launch(){
  try { return await chromium.launch(); } catch (e) { return await chromium.launch({ channel:'chrome' }); }
}

(async () => {
  const { srv, port } = await serve();
  const browser = await launch();
  const outDir = path.join(__dirname, 'shots'); if (shots) fs.mkdirSync(outDir, { recursive:true });
  const report = { generated:new Date().toISOString(), results:[] };
  for (const dev of DEVICES){
    const ctx = await browser.newContext({ viewport:{ width:dev.w, height:dev.h }, hasTouch:dev.touch, deviceScaleFactor:1 });
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', e => errors.push(String(e.message || e)));
    for (const lvl of levels){
      await page.goto(`http://127.0.0.1:${port}/index.html?level=${lvl}`, { waitUntil:'load' });
      await page.waitForFunction(() => window.game && window.game.model);
      // splash: no element may scroll inside itself (the page itself may scroll on small screens)
      const splash = await page.evaluate(() => {
        const inner = [...document.querySelectorAll('body *')].filter(e => { const cs = getComputedStyle(e);
          return (e.scrollHeight > e.clientHeight + 1 && /(auto|scroll)/.test(cs.overflowY)) || (e.scrollWidth > e.clientWidth + 1 && /(auto|scroll)/.test(cs.overflowX)); });
        const btn = document.getElementById('btn-start') || [...document.querySelectorAll('#modal button')].pop();
        return { innerScrollers: inner.map(e => e.id || e.tagName), startW: btn ? btn.getBoundingClientRect().width : 0 };
      });
      // play a bit with the smart bot so the board has content, then measure
      await page.evaluate(() => { game.start(); game.pause(); game.bot('smart', 150); });
      await page.waitForTimeout(150);
      const m = await page.evaluate(() => {
        const q = document.getElementById('queue'), board = document.getElementById('board'), stats = document.querySelector('.stats');
        const cards = [...document.querySelectorAll('#cards .card')], tools = [...document.querySelectorAll('#tools .card')];
        const inView = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.right <= innerWidth + 1 && r.left >= -1; };
        const lay = game.layout();
        const ccDur = game.cfg.ccDur130, minPieceW = ccDur * lay.pxPerMin;
        const pause = document.getElementById('btn-pause').getBoundingClientRect();
        const smallest = Math.min(...cards.map(c => c.getBoundingClientRect().width));
        return {
          scrollW: document.documentElement.scrollWidth, innerW: innerWidth, innerH: innerHeight, docH: document.documentElement.scrollHeight,
          boardW: board.getBoundingClientRect().width, boardH: board.getBoundingClientRect().height, boardTop: board.getBoundingClientRect().top,
          rows: lay.rows, rowH: lay.rowH, pxPerMin: lay.pxPerMin, minPieceW, queueBelow: lay.queueBelow,
          cardsVisible: cards.filter(inView).length, cards: cards.length, toolsVisible: tools.filter(inView).length,
          smallestCard: smallest, pauseH: pause.height, pauseW: pause.width,
          queueTop: q.getBoundingClientRect().top, statsTop: stats.getBoundingClientRect().top,
          fontOk: getComputedStyle(document.body).fontFamily.length > 0,
        };
      });
      const checks = {
        noHorizontalScroll: m.scrollW <= m.innerW + 1,
        boardVisibleOnLoad: m.boardTop + Math.min(m.boardH, 200) <= m.innerH,
        piecesReadable: m.minPieceW >= 40,
        rowsTouchable: !dev.touch || m.rowH >= 44,
        allCardsVisible: m.cardsVisible === m.cards,
        toolsVisible: m.toolsVisible === 2,
        cardsWideEnough: m.smallestCard >= 150,
        pauseTouchable: !dev.touch || (m.pauseH >= 32 && m.pauseW >= 60),
        queuePlacement: dev.kind === 'desktop' ? (m.rows <= 5 ? m.queueBelow : !m.queueBelow) : true,
        boardFitsViewport: m.boardH <= m.innerH * (dev.kind === 'phone' ? 0.9 : 0.85),
        splashNoInnerScroll: splash.innerScrollers.length === 0,
        splashStartVisible: splash.startW > 0,
        noErrors: errors.length === 0,
      };
      m.splash = splash;
      const passed = Object.values(checks).filter(Boolean).length, total = Object.keys(checks).length;
      const score = Math.round(passed / total * 100);
      const shot = shots ? path.join(outDir, `L${lvl}-${dev.name}.png`) : null;
      if (shots) await page.screenshot({ path: shot, fullPage:false });
      report.results.push({ level:lvl, device:dev.name, kind:dev.kind, score, checks, measures:m, errors:errors.splice(0), shot: shot && path.relative(ROOT, shot) });
      const failed = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
      console.log(`L${lvl} ${dev.name.padEnd(13)} ${String(score).padStart(3)}%  ${failed.length ? 'FAIL: ' + failed.join(', ') : 'ok'}`);
    }
    await ctx.close();
  }
  await browser.close(); srv.close();
  const byKind = {};
  for (const r of report.results){ (byKind[r.kind] = byKind[r.kind] || []).push(r.score); }
  report.byKind = Object.fromEntries(Object.entries(byKind).map(([k, v]) => [k, Math.round(v.reduce((a, b) => a + b, 0) / v.length)]));
  report.overall = Math.round(report.results.reduce((a, r) => a + r.score, 0) / report.results.length);
  console.log('By device: ' + Object.entries(report.byKind).map(([k, v]) => `${k} ${v}%`).join(' · ') + ` · Overall layout score: ${report.overall}/100`);
  fs.writeFileSync(path.join(__dirname, 'layout-report.json'), JSON.stringify(report, null, 2));
})().catch(e => { console.error(e); process.exit(1); });
