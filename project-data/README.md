# project-data

Unit counts and completion years per development, for the dashboard's
**Development Scores** (liquidity and age).

| File | What it is |
|---|---|
| `project_facts.csv` | The facts: `total_units`, `completion_year` (`2028e` = expected). Edit this. |
| `facts.js` | `node facts.js build` checks the CSV against the URA sales and writes `../FetchURA/project_facts.js`. |

Values that fail a check are left out and printed: a unit count below the number
of new-sale transactions, or with more resales than 1.5× the units (implausible
turnover), and completion years that aren't a 4-digit year.

More facts are being collected in `collect/round-2/project_facts_more.csv`
(developments with 30+ sales, plus rechecks). Append the returned rows to
`project_facts.csv` and rebuild.

## How the scores use it

- **Liquidity**: resales and sub-sales a year ÷ `total_units`, ranked against other
  completed developments. Blank without a unit count.
- **Age**: years since `completion_year`. Without one, the dashboard estimates it from
  the lease start (+4 years), or the launch year, and marks it `~`.

The score formulas are described in `../FetchURA/index.html` (search for
`DEVELOPMENT SCORES`) and in the dashboard's "How scores work" panel.

## Rents (`rents.js`)

`node rents.js build` reads `../FetchURA/ura_rentals.js` (URA rental contracts; stays
on this computer) and writes `../FetchURA/rent_summary.js`: for each condo or EC,
the median monthly rent by bedroom count and the median rent per sq ft, over the
latest 12 months of contracts (24 if there are fewer than 3). The dashboard uses
them for rent estimates and gross yields in Finder, Compare and the calculators.

## Experimental layout score (`floorplan.js`)

`node floorplan.js build` writes `../FetchURA/floorplan_score.js` from the reviewer's
**filtered** floor-plan sheet (`collect/round-2/returned/floorplan_ratings_filtered_*.csv`).
The working sheet is read only to find rows measured with Property Ruler
(`dims_basis = scaled`); their measurements are not used, because Property Ruler's
terms do not allow its data on a site. The output holds only a 0–100 score per
development × bedroom count and plain words (e.g. "dumbbell layout"), never a
measurement. Never publish either ratings CSV.

## Rebuild order after a URA fetch

```
node facts.js build
node rents.js build
node floorplan.js build
```
