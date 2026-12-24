#!/usr/bin/env node
// Bedroom data for the Singapore Condo Price Tracker.
//
// URA records floor area, not bedrooms, so the dashboard guesses bedrooms from
// size. That guess is wrong for many layouts (a 904 sqft 3-bedder reads as a
// 2-bedder). This script maintains a project x size lookup sourced from floor
// plans, and turns it into bedroom_map.js for the dashboard to load.
//
//   node bedroom_data.js worklist [--top 20] [--out worklist.csv]
//       Lists every transacted size for the projects with the most sales, in
//       the same columns as bedroom_map.csv, for floor-plan collection.
//
//   node bedroom_data.js build [--map bedroom_map.csv] [--out ../FetchURA/bedroom_map.js]
//       Validates bedroom_map.csv against the URA data and writes bedroom_map.js.
//       Refuses to write anything if a row is invalid.
//
//       Sizes without a floor plan take their count from URA rental contracts
//       (../FetchURA/ura_rentals.js) when the contracts for that development and
//       size band agree. The rest get a size estimate fitted to the known homes.
//
// Both read ../FetchURA/ura_data.js unless --ura points elsewhere.
'use strict';
const fs = require('fs');
const path = require('path');

const HERE = __dirname;
const COLS = ['project', 'size_sqft', 'bedrooms', 'layout_type', 'confidence', 'source_url'];
const CONFIDENCE = ['verified', 'high', 'ambiguous', 'estimated'];
// Names URA uses for unnamed or strata-titled blocks: not one development, so not mappable.
const GENERIC = /^(residential apartments?|apartments?|condominium|n\.?a\.?)$/i;

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

// The same size-only rule the fetch scripts use, kept here so the worklist can
// show what the dashboard currently says.
function sizeRule(sqft) {
  if (sqft <= 430) return 'Studio';
  if (sqft <= 650) return '1-Bedroom';
  if (sqft <= 970) return '2-Bedroom';
  if (sqft <= 1300) return '3-Bedroom';
  if (sqft <= 2000) return '4-Bedroom';
  if (sqft <= 2800) return '5-Bedroom';
  return 'Penthouse';
}

function loadUra(file) {
  const text = fs.readFileSync(file, 'utf8');
  const sandbox = {};
  new Function('window', text)(sandbox);
  const d = sandbox.URA_DATA;
  if (!d || !d.cols || !d.rows) throw new Error(`${file} is not a ura_data.js export`);
  const ix = c => {
    const i = d.cols.indexOf(c);
    if (i < 0) throw new Error(`ura_data.js has no ${c} column`);
    return i;
  };
  const P = ix('project'), D = ix('district'), S = ix('size'), B = ix('bedroomType'), T = ix('saleType'), F = ix('floorRange'), N = ix('tenure');
  if (d.meta) throw new Error('Compact ura_data.js (with meta lookups) is not supported here; use the FetchURA export.');
  return { fetchedAt: d.fetchedAt, rows: d.rows.map(r => ({ project: r[P], district: r[D], size: r[S], br: r[B], sale: r[T], floor: r[F], tenure: r[N] })) };
}

// RFC 4180 CSV: quoted fields, doubled quotes, commas and newlines inside quotes.
function parseCsv(text) {
  const out = []; let row = [], f = '', q = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { f += '"'; i++; }
      else if (c === '"') q = false;
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(f); f = '';
      if (row.some(x => x !== '')) out.push(row);
      row = [];
    } else f += c;
  }
  row.push(f);
  if (row.some(x => x !== '')) out.push(row);
  return out;
}

const csvField = v => {
  const s = v == null ? '' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

function worklist() {
  const ura = loadUra(arg('ura', path.join(HERE, '..', 'FetchURA', 'ura_data.js')));
  const top = +arg('top', 20);
  const out = arg('out', path.join(HERE, 'worklist.csv'));

  const byProject = new Map();
  for (const r of ura.rows) {
    if (GENERIC.test(r.project)) continue;
    let p = byProject.get(r.project);
    if (!p) byProject.set(r.project, p = { project: r.project, district: r.district, total: 0, sizes: new Map() });
    p.total++;
    p.sizes.set(r.size, (p.sizes.get(r.size) || 0) + 1);
  }
  const chosen = [...byProject.values()].sort((a, b) => b.total - a.total || a.project.localeCompare(b.project)).slice(0, top);

  const header = ['project', 'district', 'size_sqft', 'approx_sqm', 'transactions', 'size_rule_says',
                  'bedrooms', 'layout_type', 'confidence', 'source_url'];
  const lines = [header.join(',')];
  let n = 0, tx = 0;
  for (const p of chosen) {
    for (const [size, count] of [...p.sizes].sort((a, b) => a[0] - b[0])) {
      lines.push([p.project, p.district, size, Math.round(size / 10.7639), count, sizeRule(size), '', '', '', '']
        .map(csvField).join(','));
      n++; tx += count;
    }
  }
  fs.writeFileSync(out, lines.join('\r\n') + '\r\n');
  console.log(`Worklist: ${chosen.length} projects, ${n} sizes, ${tx.toLocaleString()} of ${ura.rows.length.toLocaleString()} transactions (${(100 * tx / ura.rows.length).toFixed(1)}%)`);
  chosen.forEach((p, i) => console.log(`  ${String(i + 1).padStart(2)}. ${p.project} (${p.district}) - ${p.total} sales, ${p.sizes.size} sizes`));
  console.log(`Saved -> ${out}`);
}

function build() {
  const ura = loadUra(arg('ura', path.join(HERE, '..', 'FetchURA', 'ura_data.js')));
  const mapFile = arg('map', path.join(HERE, 'bedroom_map.csv'));
  const out = arg('out', path.join(HERE, '..', 'FetchURA', 'bedroom_map.js'));

  const table = parseCsv(fs.readFileSync(mapFile, 'utf8'));
  const head = table.shift().map(h => h.trim().toLowerCase());
  const at = {};
  for (const c of COLS) {
    at[c] = head.indexOf(c);
    if (at[c] < 0) throw new Error(`${mapFile} is missing the ${c} column`);
  }

  const sizesOf = new Map();
  for (const r of ura.rows) {
    if (!sizesOf.has(r.project)) sizesOf.set(r.project, new Map());
    const m = sizesOf.get(r.project);
    m.set(r.size, (m.get(r.size) || 0) + 1);
  }

  const errors = [], warnings = [], rows = [], seen = new Map();
  table.forEach((cells, i) => {
    const line = i + 2;
    const get = c => (cells[at[c]] || '').trim();
    const project = get('project'), size = get('size_sqft'), br = get('bedrooms'), conf = get('confidence').toLowerCase();
    if (!project && !size && !br && !conf) return;               // blank row
    if (!br && !conf) return;                                       // worklist row not filled in yet
    const where = `line ${line} (${project || '?'} ${size || '?'} sqft)`;
    if (!sizesOf.has(project)) { errors.push(`${where}: project not in the URA data - check the spelling`); return; }
    if (!/^\d+$/.test(size)) { errors.push(`${where}: size_sqft must be a whole number`); return; }
    if (!CONFIDENCE.includes(conf)) { errors.push(`${where}: confidence must be one of ${CONFIDENCE.join(', ')}`); return; }
    if (conf !== 'ambiguous' && !/^[0-6]$/.test(br)) { errors.push(`${where}: bedrooms must be 0-6 (0 = studio)`); return; }
    if (conf === 'ambiguous' && br && !/^[0-6](\/[0-6])*$/.test(br)) { errors.push(`${where}: for ambiguous rows give bedrooms as e.g. 2/3`); return; }
    if (conf !== 'ambiguous' && !/^https?:\/\//.test(get('source_url'))) { errors.push(`${where}: source_url is required`); return; }
    const key = project + '|' + size;
    if (seen.has(key)) {
      const prev = seen.get(key);
      if (prev.br !== br) {                                         // two sources disagree: keep it, mark it ambiguous
        warnings.push(`${where}: conflicts with line ${prev.line} (${prev.br} vs ${br} bedrooms) - marked ambiguous`);
        prev.row[2] = [...new Set((prev.br + '/' + br).split('/'))].sort().join('/');
        prev.row[4] = 'ambiguous';
        prev.br = prev.row[2];
      }
      return;
    }
    if (!sizesOf.get(project).has(+size)) warnings.push(`${where}: no URA sale at exactly this size, so it changes nothing`);
    const row = [project, +size, br, get('layout_type'), conf, get('source_url')];
    seen.set(key, { line, br, row });
    rows.push(row);
  });

  if (errors.length) {
    console.error(`Not written: ${errors.length} invalid row(s) in ${mapFile}`);
    errors.forEach(e => console.error('  ' + e));
    process.exit(1);
  }
  warnings.forEach(w => console.warn('  warning: ' + w));

  rows.sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1]);
  const lookup = new Map(rows.map(r => [r[0] + '|' + r[1], r]));
  const floors = buildFloorRules(ura, lookup);
  const floorLookup = new Map(floors.map(r => [r[0] + '|' + r[1] + '|' + r[2], r]));
  const rentals = buildRentalCounts(ura, lookup);
  const rentLookup = new Map(rentals.rows.map(r => [r[0] + '|' + r[1], r]));
  const estimate = fitSizeEstimate(ura, lookup, rentLookup);
  let matched = 0, changed = 0, byFloor = 0, byRent = 0;
  for (const r of ura.rows) {
    const k = r.project + '|' + r.size, m = lookup.get(k), f = floorLookup.get(k + '|' + r.floor);
    let b;
    if (m && m[4] !== 'ambiguous') b = m[2];
    else if (f) { b = f[3]; byFloor++; }
    else if (rentLookup.has(k)) { b = rentLookup.get(k)[2]; byRent++; }
    else continue;
    matched++;
    const br = +b === 0 ? 'Studio' : `${b}-Bedroom`;
    if (br !== r.br) changed++;
  }

  const updated = new Date().toISOString().slice(0, 10);
  const payload = { updated, cols: COLS, rows, floors: { cols: FLOOR_COLS, rows: floors },
    rent: { cols: RENT_COLS, rows: rentals.rows, accuracy: rentals.accuracy },
    estimate: { cuts: estimate.cuts, accuracy: estimate.accuracy } };
  fs.writeFileSync(out,
    `// Bedroom map - ${updated} - ${rows.length} rows. Generated by bedroom-data/bedroom_data.js; edit bedroom_map.csv, not this file.\n` +
    `window.BEDROOM_MAP=${JSON.stringify(payload)};\n`);
  console.log(`Wrote ${rows.length} rows -> ${out}`);
  console.log(`Sales with a known bedroom count: ${matched.toLocaleString()} of ${ura.rows.length.toLocaleString()} (${(100 * matched / ura.rows.length).toFixed(2)}%), of which ${changed.toLocaleString()} differ from the size rule.`);
  if (floors.length) console.log(`  ${byFloor.toLocaleString()} of those come from ${floors.length} floor-range rules.`);
  if (rentals.rows.length) console.log(`  ${byRent.toLocaleString()} come from rental contracts (${rentals.rows.length} sizes), which match floor plans for ${(100 * rentals.accuracy).toFixed(1)}% of sales where both exist.`);
  console.log(`Size estimate for the rest: right for ${(100 * estimate.accuracy).toFixed(1)}% of sales in developments held out of the fit (the old fixed bands: ${(100 * estimate.old).toFixed(1)}%).`);
}

// Bedroom counts from URA rental contracts. Each contract states the bedrooms and a
// 100 sq ft size band. A size takes the count its development's contracts agree on:
// 3+ contracts with at least 80% the same, or 2 that both agree. Floor plans always
// win, and a size with disputed plans is settled only if the contracts back one of
// the disputed counts.
const RENT_COLS = ['project', 'size_sqft', 'bedrooms', 'contracts', 'agree_pct'];
const UNNAMED = /housing development|^residential apartments?$/i;
function buildRentalCounts(ura, lookup) {
  const file = arg('rentals', path.join(HERE, '..', 'FetchURA', 'ura_rentals.js'));
  if (!fs.existsSync(file)) { console.warn('  warning: no ura_rentals.js, so no counts from rental contracts'); return { rows: [], accuracy: null }; }
  const box = {};
  new Function('window', fs.readFileSync(file, 'utf8'))(box);
  const d = box.URA_RENTALS, ix = Object.fromEntries(d.cols.map((c, i) => [c, i]));
  const votes = new Map();
  for (const r of d.rows) {
    if (!/^[1-6]$/.test(r[ix.bedrooms]) || !/^(Non-landed|Executive)/.test(r[ix.propertyType])) continue;
    const k = r[ix.project] + '|' + parseInt(r[ix.sizeSqftRange], 10);
    if (!votes.has(k)) votes.set(k, {});
    const v = votes.get(k); v[r[ix.bedrooms]] = (v[r[ix.bedrooms]] || 0) + 1;
  }
  const count = (project, size) => {
    const v = votes.get(project + '|' + Math.floor(size / 100) * 100); if (!v) return null;
    const e = Object.entries(v).sort((a, b) => b[1] - a[1]), n = e.reduce((s, x) => s + x[1], 0), share = e[0][1] / n;
    return (n >= 3 && share >= 0.8) || (n === 2 && share === 1) ? { br: e[0][0], n, share } : null;
  };
  const sizes = new Map();
  for (const r of ura.rows) { const k = r.project + '|' + r.size; const s = sizes.get(k); if (s) s.w++; else sizes.set(k, { project: r.project, size: r.size, w: 1 }); }
  const rows = []; let right = 0, tested = 0;
  for (const [k, s] of sizes) {
    if (UNNAMED.test(s.project) || GENERIC.test(s.project)) continue;
    const c = count(s.project, s.size); if (!c) continue;
    const m = lookup.get(k);
    if (m && m[4] !== 'ambiguous') {
      if (m[4] !== 'estimated') { tested += s.w; if (m[2] === c.br) right += s.w; }
      continue;
    }
    if (m && m[2] && !String(m[2]).split('/').includes(c.br)) continue;
    rows.push([s.project, s.size, c.br, c.n, Math.round(c.share * 100)]);
  }
  rows.sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1]);
  return { rows, accuracy: tested ? right / tested : null };
}

// Size estimate for homes with no plan and no agreeing contracts: the size cut-offs
// between 1, 2, 3, 4 and 5 bedrooms that best fit the known homes, by lease start.
// Newer homes are smaller, so one set of cut-offs for every age is often wrong.
const eraOf = t => { const m = /from\s+(\d{4})/i.exec(t || ''); return !m ? 'other' : +m[1] < 2000 ? 'before2000' : +m[1] < 2010 ? '2000s' : 'from2010'; };
const byCuts = (size, cuts) => { let i = 0; while (i < cuts.length && size > cuts[i]) i++; return i + 1; };
function fitSizeEstimate(ura, lookup, rentLookup) {
  const known = new Map(), cap = b => Math.max(1, Math.min(5, +b));
  for (const r of ura.rows) {
    const k = r.project + '|' + r.size;
    if (known.has(k)) { known.get(k).w++; continue; }
    const m = lookup.get(k), b = m && ['verified', 'high'].includes(m[4]) ? m[2] : rentLookup.has(k) ? rentLookup.get(k)[2] : null;
    if (b != null) known.set(k, { project: r.project, size: r.size, b: cap(b), era: eraOf(r.tenure), w: 1 });
  }
  const all = [...known.values()], eras = ['other', 'before2000', '2000s', 'from2010'];
  const fit = list => {
    let cuts = [620, 900, 1250, 1900];
    const miss = c => list.reduce((s, x) => s + (byCuts(x.size, c) === x.b ? 0 : x.w), 0);
    let best = miss(cuts);
    for (let pass = 0; pass < 6; pass++) for (let j = 0; j < 4; j++) for (let v = 400; v <= 3600; v += 10) {
      const c = cuts.slice(); c[j] = v;
      if (c.some((x, i) => i && x <= c[i - 1])) continue;
      const e = miss(c); if (e < best) { best = e; cuts = c; }
    }
    return cuts;
  };
  const fold = p => { let h = 0; for (const c of p) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 5; };
  let right = 0, old = 0, total = 0;
  for (let f = 0; f < 5; f++) for (const era of eras) {
    const mine = all.filter(x => x.era === era), cuts = fit(mine.filter(x => fold(x.project) !== f));
    for (const x of mine) if (fold(x.project) === f) {
      total += x.w;
      if (byCuts(x.size, cuts) === x.b) right += x.w;
      const o = sizeRule(x.size); if ((o === 'Studio' ? 1 : parseInt(o) || 5) === x.b) old += x.w;
    }
  }
  return { cuts: Object.fromEntries(eras.map(e => [e, fit(all.filter(x => x.era === e))])), accuracy: right / total, old: old / total };
}

// Optional floor-range rules (bedroom_floor_ranges.csv): where one size has
// different layouts on different floors, a rule gives the count for one URA
// floor band (e.g. "11-15"). Used only where the size-only map has no single
// count, so a rule never overrides a resolved size.
const FLOOR_COLS = ['project', 'size_sqft', 'floor_range', 'bedrooms', 'layout_type', 'confidence', 'source_url'];
function buildFloorRules(ura, lookup) {
  const file = arg('floors', path.join(HERE, 'bedroom_floor_ranges.csv'));
  if (!fs.existsSync(file)) return [];
  const table = parseCsv(fs.readFileSync(file, 'utf8'));
  const head = table.shift().map(h => h.trim().toLowerCase());
  const at = {};
  for (const c of FLOOR_COLS) {
    at[c] = head.indexOf(c);
    if (at[c] < 0) throw new Error(`${file} is missing the ${c} column`);
  }
  const bands = new Set(ura.rows.map(r => r.project + '|' + r.size + '|' + r.floor));
  const errors = [], out = [], seen = new Map();
  table.forEach((cells, i) => {
    const get = c => (cells[at[c]] || '').trim();
    const [project, size, band, br, conf] = ['project', 'size_sqft', 'floor_range', 'bedrooms', 'confidence'].map(get);
    const where = `${path.basename(file)} line ${i + 2} (${project} ${size} sqft, floors ${band})`;
    if (!/^[0-6]$/.test(br)) return errors.push(`${where}: bedrooms must be one number 0-6`);
    if (!['verified', 'high', 'estimated'].includes(conf.toLowerCase())) return errors.push(`${where}: confidence must be verified, high or estimated`);
    if (!/^https?:\/\//.test(get('source_url'))) return errors.push(`${where}: source_url is required`);
    const key = project + '|' + size + '|' + band;
    if (seen.has(key)) { if (seen.get(key) !== br) errors.push(`${where}: duplicate rule with a different count`); return; }
    seen.set(key, br);
    if (!bands.has(key)) { console.warn(`  warning: ${where}: no URA sale on this floor band, so it changes nothing`); return; }
    const m = lookup.get(project + '|' + size);
    if (m && m[4] !== 'ambiguous') { console.warn(`  warning: ${where}: the size map already gives ${m[2]} bedrooms; rule ignored`); return; }
    if (m && m[2] && !String(m[2]).split('/').includes(br)) console.warn(`  warning: ${where}: ${br} is not one of the size map's candidates (${m[2]})`);
    out.push([project, +size, band, br, get('layout_type'), conf.toLowerCase(), get('source_url')]);
  });
  if (errors.length) {
    console.error(`Not written: ${errors.length} invalid floor-range rule(s)`);
    errors.forEach(e => console.error('  ' + e));
    process.exit(1);
  }
  return out.sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1] || a[2].localeCompare(b[2]));
}

const cmd = process.argv[2];
if (cmd === 'worklist') worklist();
else if (cmd === 'build') build();
else {
  console.log('Usage: node bedroom_data.js worklist|build [options]  (see the top of this file)');
  process.exit(cmd ? 1 : 0);
}
