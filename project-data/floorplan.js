#!/usr/bin/env node
// Experimental layout score for the condo dashboard.
//
//   node floorplan.js build      # writes ../FetchURA/floorplan_score.js
//
// Input: the reviewer's filtered floor-plan sheet (floorplan_ratings_filtered_*.csv)
// and the working sheet only to learn which rows were measured with Property
// Ruler (dims_basis = scaled). Property Ruler's terms do not allow its data on a
// site, so nothing from those rows' measurements is used, and no measurement of
// any row is written out: the output holds only a 0-100 score and plain words.
//
// Score for one unit type:
//   - space share: (strata area - balcony - AC ledge - void - PES - planter) / strata,
//     only when the balcony and AC ledge are both stated. Ranked against other rated
//     units with the same bedroom count (percentile, 0-100).
//   - features add or take points: dumbbell layout +10 / -5, kitchen window +5 / -5,
//     every bathroom with a window +5, wasted space low +5 / high -10.
//   - with no space share the features adjust 50.
//   A unit type needs a space share or at least two features to be scored.
// The dashboard shows a development x bedroom score as the average of its unit
// types, weighted by sales.
'use strict';
const fs = require('fs');
const path = require('path');
const HERE = __dirname;

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}
function parseCsv(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); f = ''; if (row.some(x => x !== '')) rows.push(row); row = []; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  const [h, ...rest] = rows;
  return rest.map(r => Object.fromEntries(h.map((k, i) => [k, r[i] ?? ''])));
}
const num = v => (v === '' || v == null || isNaN(+v)) ? null : +v;
const clamp = v => Math.max(0, Math.min(100, Math.round(v)));

function build() {
  const dir = path.resolve(HERE, '../collect/round-2/returned');
  const filtered = path.resolve(HERE, arg('ratings', path.join(dir, 'floorplan_ratings_filtered_2026-12-21.csv')));
  const working = path.resolve(HERE, arg('working', path.join(dir, 'floorplan_ratings_working_2026-12-21.csv')));
  const outFile = path.resolve(HERE, arg('out', '../FetchURA/floorplan_score.js'));
  const rows = parseCsv(fs.readFileSync(filtered, 'utf8'));
  const scaled = new Set();
  if (fs.existsSync(working)) { for (const r of parseCsv(fs.readFileSync(working, 'utf8'))) if (r.dims_basis === 'scaled') scaled.add(`${r.project}|${r.size_sqft}|${r.layout_type}`); }
  else console.warn('No working sheet: every row is treated as possibly measured with Property Ruler, so no space shares are used.');

  const units = rows.map(r => {
    const key = `${r.project}|${r.size_sqft}|${r.layout_type}`;
    const strata = num(r.strata_sqm), bal = num(r.balcony_sqm), ac = num(r.ac_ledge_sqm);
    const ok = fs.existsSync(working) && !scaled.has(key) && strata > 0 && bal != null && ac != null;
    const share = ok ? (strata - bal - ac - (num(r.void_sqm) || 0) - (num(r.pes_sqm) || 0) - (num(r.planter_bay_sqm) || 0)) / strata : null;
    const feats = [], words = [];
    let adj = 0;
    if (r.dumbbell === 'yes') { adj += 10; words.push('dumbbell layout'); } else if (r.dumbbell === 'no') { adj -= 5; words.push('bedrooms side by side'); }
    if (r.kitchen_window === 'yes') { adj += 5; words.push('kitchen window'); } else if (r.kitchen_window === 'no') { adj -= 5; words.push('no kitchen window'); }
    const bw = String(r.bathrooms_with_window).match(/^(\d+)\/(\d+)$/);
    if (bw) { if (bw[1] === bw[2]) { adj += 5; words.push('all bathrooms windowed'); } else words.push(`${bw[1]} of ${bw[2]} bathrooms windowed`); }
    if (r.wasted_space === 'low') { adj += 5; words.push('little wasted space'); } else if (r.wasted_space === 'high') { adj -= 10; words.push('some wasted space'); }
    [r.dumbbell, r.kitchen_window, bw, r.wasted_space].forEach(x => { if (x) feats.push(1); });
    return { project: r.project, br: num(r.bedrooms), n: num(r.transactions) || 1, share, adj, nf: feats.length, words };
  }).filter(u => u.br != null);

  // Percentile of space share within the same bedroom count (all counts if fewer than 5).
  for (const u of units) {
    if (u.share == null) continue;
    let peers = units.filter(v => v.share != null && v.br === u.br);
    if (peers.length < 5) peers = units.filter(v => v.share != null);
    const below = peers.filter(v => v.share < u.share).length, same = peers.filter(v => v.share === u.share).length;
    u.pct = peers.length > 1 ? 100 * (below + (same - 1) / 2) / (peers.length - 1) : 50;
  }
  const scored = units.filter(u => u.share != null || u.nf >= 2).map(u => ({ ...u, score: clamp((u.share != null ? u.pct : 50) + u.adj) }));

  const agg = new Map();
  for (const u of scored) {
    const k = `${u.project}|${u.br}`;
    if (!agg.has(k)) agg.set(k, { project: u.project, br: u.br, w: 0, s: 0, types: 0, words: new Set(), share: 0 });
    const a = agg.get(k);
    a.w += u.n; a.s += u.score * u.n; a.types++; if (u.share != null) a.share++;
    u.words.forEach(w => a.words.add(w));
  }
  const out = [...agg.values()].map(a => [a.project, a.br, Math.round(a.s / a.w), a.types, a.share, [...a.words].join(', ')]);
  out.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]);
  const payload = { updated: new Date().toISOString().slice(0, 10), experimental: true,
                    cols: ['project', 'bedrooms', 'score', 'unit_types', 'with_space_share', 'features'], rows: out };
  fs.writeFileSync(outFile, `// Experimental layout scores - ${payload.updated} - ${out.length} development x bedroom rows. Generated by project-data/floorplan.js. Holds no measurements.\n` +
                            `window.FLOORPLAN_SCORE=${JSON.stringify(payload)};\n`);
  console.log(`Wrote ${out.length} development x bedroom rows -> ${outFile}`);
  console.log(`Unit types scored: ${scored.length} of ${units.length} (${scored.filter(u => u.share != null).length} with a space share; ${scaled.size} Property Ruler rows not used for space)`);
  console.log(`Developments: ${new Set(out.map(r => r[0])).size}`);
}

if (process.argv[2] === 'build') build();
else { console.log('Usage: node floorplan.js build'); process.exit(1); }
