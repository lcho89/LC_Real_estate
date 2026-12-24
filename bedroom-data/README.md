# bedroom-data

Bedroom counts from floor plans, by project and exact size, for the dashboard in
`../FetchURA/`.

| File | What it is |
|---|---|
| `bedroom_map.csv` | The lookup, by project and exact size. Edit this. Covers the 260 largest developments (21 Dec 2026). |
| `bedroom_floor_ranges.csv` | Optional rules for sizes whose layout depends on the floor: project, size and URA floor band (e.g. `11-15`). Used only where `bedroom_map.csv` has no single count. |
| `bedroom_data.js` | `worklist` lists sizes to research; `build` checks the CSV and writes `../FetchURA/bedroom_map.js`. |
| `worklist.csv` | Every transacted size in the 20 largest developments, ready to fill in. |
| `COLLECTING.md` | Instructions for whoever collects the data. |

## Workflow

1. `node bedroom_data.js worklist` (optional `--top 50`) after each URA refresh.
2. The collector returns a filled-in CSV (see `COLLECTING.md`).
3. Review it, merge the rows into `bedroom_map.csv`, then run `node bedroom_data.js build`.
   It refuses to write if any row is invalid.
4. Test the dashboard locally, then publish `../FetchURA/` (`bedroom_map.js` is one of its files).

## Where a count comes from (in this order)

1. **Floor plan or listing**: `bedroom_map.csv`, or a floor-range rule.
2. **URA rental contracts**: `build` reads `../FetchURA/ura_rentals.js`. Contracts state the
   bedrooms and a 100 sq ft size band. A size takes the count when 3 or more contracts are at
   least 80% the same, or 2 contracts agree. Sizes with disputed plans are settled only if the
   contracts back one of the disputed counts.
3. **Size estimate**: cut-offs fitted to the known homes by lease start, for the rest.

`build` prints how often 2 matches the floor plans and how often 3 is right on developments
held out of the fit. On 23 December 2026: 91.2% of sales had a known count (61.3% before
rental contracts), 2 matched plans for 98.3% of sales, and 3 was right for 81.6% (the old fixed
bands: 62.9%). The output holds counts only, not the contracts.

## In the dashboard

Hover over a bedroom count to see where it came from. Sizes where sources disagree keep the size estimate. **Bedroom count from** in Find a home limits a search to floor plans, or to plans and contracts. The banner shows coverage. Without `bedroom_map.js` every count is a guess from fixed size bands.

## Review notes, 21 December 2026

Five rows from the reviewer's `bedroom_map_top260.csv` were changed to `ambiguous` because the
size is unusual for the count given (Q Bay Residences 1119 sqft as 1BR, Kingsford . Hillview Peak
1109/1119 as 1BR, The Garden Residences 904/969 as 4BR). Their layout notes say "recheck". The
previous map is kept as `bedroom_map_round2_2026-12-21.csv`.
