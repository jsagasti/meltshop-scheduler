#!/usr/bin/env node
/* Playability harness: runs a naive and a smart bot through every level with several seeds
   and scores playability 0-100 per level and overall. Usage: node test/playability.js [--calibrate] [--seeds 7,11,23] */
const path = require('path');
const fs = require('fs');
const { Model, LEVELS, naiveBot, smartBot, runBot } = require(path.join(__dirname, '..', 'model.js'));

const args = process.argv.slice(2);
const seeds = (args.includes('--seeds') ? args[args.indexOf('--seeds') + 1] : '7,11,23').split(',').map(Number);
const calibrate = args.includes('--calibrate');
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const avg = a => a.reduce((x, y) => x + y, 0) / a.length;

function play(levelId, seed, bot){
  const m = new Model({ seed }, levelId);
  const actions = runBot(m, bot, 5);
  const s = m.stats;
  // unfair = stops a good player could have avoided: forced repairs/tundish and start-ups not explained by breakdowns or maintenance
  const disruptions = m.blocks.filter(b => (b.kind === 'BREAKDOWN' || b.kind === 'DOWNTIME') && m.rows[b.row].type === 'CC').length;
  // pacing counts what a player must do: drop each heat, plan repairs and tundish changes
  const required = s.cast + s.repairs + s.tundishChanges;
  return { cast:s.cast, target:m.level.target, score:m.score, perHeat:m.scorePerHeat, breaks:s.breaks, forced:s.forcedRepairs + s.forcedTundish, startups:Math.max(0, s.startups - disruptions), actions:required,
           realMin: m.cfg.shiftMin / m.level.speed / 60, revenue:m.cfg.revenuePerHeat };
}

const report = { generated:new Date().toISOString(), seeds, levels:[] };
for (const L of LEVELS){
  const naive = seeds.map(s => play(L.id, s, naiveBot)), smart = seeds.map(s => play(L.id, s, smartBot));
  const smartCast = avg(smart.map(r => r.cast)), naiveCast = avg(naive.map(r => r.cast));
  const feas = clamp(smartCast / L.target, 0, 1);
  const naiveRatio = naiveCast / L.target;
  const challenge = naiveRatio >= 1 ? clamp(1 - (naiveRatio - 0.95) / 0.4, 0, 1) : naiveRatio < 0.4 ? clamp(naiveRatio / 0.4, 0, 1) : 1;
  const apm = avg(smart.map(r => r.actions)) / smart[0].realMin;
  const pacing = apm < 1.5 ? clamp(apm / 1.5, 0, 1) : apm > 8 ? clamp(1 - (apm - 8) / 8, 0, 1) : 1;
  const forced = avg(smart.map(r => r.forced + r.startups));
  const fairness = clamp(1 - Math.max(0, forced - 1) / 4, 0, 1);
  const margin = clamp(avg(smart.map(r => r.perHeat)) / (smart[0].revenue * 0.6), 0, 1);
  const parts = { feasibility:Math.round(feas * 30), challenge:Math.round(challenge * 20), pacing:Math.round(pacing * 20), fairness:Math.round(fairness * 15), economy:Math.round(margin * 15) };
  const score = Object.values(parts).reduce((a, b) => a + b, 0);
  report.levels.push({ id:L.id, name:L.name, target:L.target, speed:L.speed, realMin:Math.round(smart[0].realMin * 10) / 10,
    naive:{ cast:naiveCast, breaks:avg(naive.map(r => r.breaks)), score:Math.round(avg(naive.map(r => r.score))) },
    smart:{ cast:smartCast, breaks:avg(smart.map(r => r.breaks)), forced, score:Math.round(avg(smart.map(r => r.score))), perHeat:Math.round(avg(smart.map(r => r.perHeat))), actions:avg(smart.map(r => r.actions)), apm:Math.round(apm * 10) / 10 },
    parts, score, suggestedTarget:Math.max(1, Math.floor(smartCast * 0.85)) });
}
// progression: each level should be at least as demanding (naive ratio not higher, speed not lower) as the previous one
let inversions = 0;
for (let i = 1; i < report.levels.length; i++){ const a = report.levels[i - 1], b = report.levels[i];
  if (b.naive.cast / b.target > a.naive.cast / a.target + 0.15 || b.speed < a.speed) inversions++; }
report.progressionInversions = inversions;
report.overall = Math.round(clamp(avg(report.levels.map(l => l.score)) - inversions * 5, 0, 100));

const pad = (s, n) => String(s).padEnd(n);
console.log(pad('Lvl', 4) + pad('Name', 15) + pad('Tgt', 5) + pad('Naive', 7) + pad('Smart', 7) + pad('Forced', 8) + pad('APM', 6) + pad('$/heat', 9) + pad('Feas', 5) + pad('Chal', 5) + pad('Pace', 5) + pad('Fair', 5) + pad('Econ', 5) + 'Score');
for (const l of report.levels) console.log(pad(l.id, 4) + pad(l.name, 15) + pad(l.target, 5) + pad(l.naive.cast.toFixed(1), 7) + pad(l.smart.cast.toFixed(1), 7) + pad(l.smart.forced.toFixed(1), 8) + pad(l.smart.apm, 6) + pad(l.smart.perHeat, 9) + pad(l.parts.feasibility, 5) + pad(l.parts.challenge, 5) + pad(l.parts.pacing, 5) + pad(l.parts.fairness, 5) + pad(l.parts.economy, 5) + l.score);
console.log(`Progression inversions: ${inversions} · Overall playability: ${report.overall}/100`);
if (calibrate) console.log('Suggested targets (85% of smart bot): ' + report.levels.map(l => `L${l.id}=${l.suggestedTarget}`).join(' '));
fs.writeFileSync(path.join(__dirname, 'playability-report.json'), JSON.stringify(report, null, 2));
process.exitCode = 0;
