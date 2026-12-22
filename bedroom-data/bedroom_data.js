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
  const P = ix('project'), D = ix('district'), S = ix('size'), B = ix('bedroomType'), T = ix('saleType'), F = ix('floorRange');
  if (d.meta) throw new Error('Compact ura_data.js (with meta lookups) is not supported here; use the FetchURA export.');
  return { fetchedAt: d.fetchedAt, rows: d.rows.map(r => ({ project: r[P], district: r[D], size: r[S], br: r[B], sale: r[T], floor: r[F] })) };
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
  let matched = 0, changed = 0, byFloor = 0;
  for (const r of ura.rows) {
    let m = lookup.get(r.project + '|' + r.size), b;
    if (m && m[4] !== 'ambiguous') b = m[2];
    else { const f = floorLookup.get(r.project + '|' + r.size + '|' + r.floor); if (!f) continue; b = f[3]; byFloor++; }
    matched++;
    const br = +b === 0 ? 'Studio' : `${b}-Bedroom`;
    if (br !== r.br) changed++;
  }

  const updated = new Date().toISOString().slice(0, 10);
  const payload = { updated, cols: COLS, rows, floors: { cols: FLOOR_COLS, rows: floors } };
  fs.writeFileSync(out,
    `// Bedroom map - ${updated} - ${rows.length} rows. Generated by bedroom-data/bedroom_data.js; edit bedroom_map.csv, not this file.\n` +
    `window.BEDROOM_MAP=${JSON.stringify(payload)};\n`);
  console.log(`Wrote ${rows.length} rows -> ${out}`);
  console.log(`Sales with a floor-plan bedroom count: ${matched.toLocaleString()} of ${ura.rows.length.toLocaleString()} (${(100 * matched / ura.rows.length).toFixed(2)}%), of which ${changed.toLocaleString()} differ from the size rule.`);
  if (floors.length) console.log(`  ${byFloor.toLocaleString()} of those come from ${floors.length} floor-range rules.`);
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
