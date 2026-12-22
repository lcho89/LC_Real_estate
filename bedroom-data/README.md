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

## In the dashboard

A sale whose project and exact size are in the lookup takes the floor-plan bedroom count,
and the table marks it `plan` or `listing`. Hover over the label to see the layout and what
the size estimate had said. Sizes where sources disagree are marked `?` and keep the size
estimate, unless a floor-range rule covers that sale's floor band. The **Bedroom Count From** filter limits any view to floor-plan counts. The banner
shows coverage. Without `bedroom_map.js` the dashboard behaves exactly as before.

## Review notes, 21 December 2026

Five rows from the reviewer's `bedroom_map_top260.csv` were changed to `ambiguous` because the
size is unusual for the count given (Q Bay Residences 1119 sqft as 1BR, Kingsford . Hillview Peak
1109/1119 as 1BR, The Garden Residences 904/969 as 4BR). Their layout notes say "recheck". The
previous map is kept as `bedroom_map_round2_2026-12-21.csv`.
