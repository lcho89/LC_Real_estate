# Collecting bedroom counts by project and size

The Singapore Condo Price Tracker is a general-purpose dashboard of URA private
residential sales. URA records each unit's floor area but not its bedrooms, so the
dashboard guesses bedrooms from size, and that guess is wrong for many layouts. This
lookup replaces the guess with the count from the published floor plan.

## What to fill in

`worklist.csv` lists every size that has sold in the 20 developments with the most
sales: 471 sizes, about 14% of all sales. Each row is one project and one exact size,
as URA records it.

| Column | Filled in already | Meaning |
|---|---|---|
| project, district | yes | Exact URA spelling. Do not change it. |
| size_sqft | yes | Exact URA size. Do not round or change it. |
| approx_sqm, transactions, size_rule_says | yes | For reference: the floor area, how many sales, and what the dashboard guesses now. Work on the rows with the most sales first. |
| bedrooms | **you** | A whole number. 0 for a studio. A study does not count as a bedroom. |
| layout_type | **you** | The developer's type code and anything notable, e.g. `C2`, `B4B + study`, `3BR + study, 20 m2 void`. |
| confidence | **you** | One of the values below. |
| source_url | **you** | The floor plan or listing page this came from. A PDF page anchor like `#page=23` helps. |

### Confidence

- `verified`: the floor plan ties this exact size to one bedroom count, and no other
  layout in the development has the same size.
- `high`: a published floor plan or developer brochure shows this size with this
  bedroom count.
- `estimated`: a listing only, with no floor plan.
- `ambiguous`: two layouts share this size with different bedroom counts. Put both
  counts in `bedrooms`, e.g. `2/3`, and the dashboard keeps its size estimate.

Leave a row blank if you could not find it. Blank rows are ignored, so a partly filled
worklist is fine to return.

## Rules

- Match sizes exactly. Brochures give square metres: multiply by 10.7639 and round,
  then use the worklist row whose `size_sqft` matches. If no row matches, the size
  never sold and does not need an entry.
- Each row needs a source. The build rejects a row without one.
- Record facts only. Do not copy floor-plan images or PDFs. Link to them.
- This is a general dataset. Do not add notes about any buyer, budget or
  property someone owns or wants.
- To add a project that is not in the worklist, add rows in the same columns using
  the exact URA project name. The build rejects names that are not in the URA data.

## Returning it

Save the filled-in file as `bedroom_map.csv` next to this file, and list anything you
could not resolve in `NOTES.md`. It is checked and built into the dashboard with:

    node bedroom_data.js build --map <path to the returned bedroom_map.csv>

The build refuses the whole file if any row is invalid, and says which line and why.
