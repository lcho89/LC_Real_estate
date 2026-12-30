# Singapore Condo Price Tracker

A dashboard of Singapore private condo and EC transactions from the URA Data Service API.

**Live:** https://singaporeproperty20-26.netlify.app

## Tabs

| Tab | What it does |
|---|---|
| Find a home | The opening tab. Search by budget, bedrooms, area, tenure, lease, age, size, MRT walk, school, yield and floor, as cards or a table. Each home has a valuation check (entry price, location and exit out of 10, with schools and layout beside it), a buy case (fair value, attractive entry price, exit potential, main risks, asking-price check), reasons it stands out and similar homes for less. Also a shortlist (file export and import) and a stay-or-move model. Browser only. |
| Market | KPIs, charts and every transaction, with multi-select filters (district, bedrooms, MRT distance, size, year, month, tenure, segment, sale type, property type, project). |
| Scores | Each development × bedroom type with 3+ sales in 24 months, scored 0–100 for value against similar sales, liquidity, age and MRT distance, plus an experimental layout score. |
| Compare | Up to 6 homes side by side, each as one exact size or all sizes of a bedroom type, on all floors or one floor band: valuation check, buy case, prices, rent, schools, amenities and a quarterly PSF chart. |
| Watchlist | Developments a visitor saves, and how their prices move after. Browser only. |
| Calculators | Buy-and-hold return (stamp duties, mortgage, seller's stamp duty), rental yield (property tax), sell or keep. |
| Backtest | Scores as they would have been at an earlier date (without MRT, as past station openings are not recorded) against later price moves, how close past fair values came to the resales that followed, and whether the valuation check pointed to better launches. |

## Files

The dashboard is `FetchURA/index.html` plus the data files next to it. (The `index.html` and `dashboards/` at the top are the original version.)

| File | Built by | From |
|---|---|---|
| `ura_data.js` | `FetchURA/FetchUraData.ps1` | URA private residential transactions. **Not in the repo** (18 MB; fetch your own). |
| `bedroom_map.js` | `bedroom-data/bedroom_data.js` | Bedroom counts by project and size: floor plans and listings (`bedroom-data/*.csv`), then URA rental contracts (counts only; the contracts are not in the repo). |
| `mrt_distance.js` | `location-data/location_data.js walk`, then `build` | URA project coordinates, LTA MRT exits (data.gov.sg), OneMap walking routes. |
| `amenity_distance.js` | same | OpenStreetMap (ODbL) and MOE's school directory (data.gov.sg). |
| `project_facts.js` | `project-data/facts.js` | Unit counts and completion years (`project-data/project_facts.csv`). |
| `rent_summary.js` | `project-data/rents.js` | URA rental contracts (fetched with the transactions; not in the repo). |
| `floorplan_score.js` | `project-data/floorplan.js` | Reviewed floor plans. The ratings sheets are not in the repo, and the output holds no measurements. |

Each folder's README explains its build. MRT distances are walks along OneMap's routes (a free OneMap account is needed to fetch them; see location-data/README.md). Schools are measured in a straight line to the edge of their grounds, as MOE does; malls, supermarkets and hawker centres in a straight line to their point.

## Refreshing the data

1. Register for a free URA Access Key at https://eservice.ura.gov.sg/maps/api/.
2. Run `pwsh -File FetchURA/FetchUraData.ps1 -Out FetchURA/ura_data.js` and enter the key when asked.
   It writes `ura_data.js`, `ura_rentals.js` and `ura_locations.js`. Never commit the key.
3. Rebuild the side files (Node.js 18+):
   ```
   cd bedroom-data;  node bedroom_data.js build
   cd ../location-data; node location_data.js build      # 'amenities' first to refresh schools and shops
   cd ../project-data;  node facts.js build; node rents.js build; node floorplan.js build
   ```
   The scripts read the URA files in `FetchURA/` and write their output there.
4. Open `FetchURA/index.html` in a browser, or serve that folder. To publish, deploy only `index.html` and the `.js` data files in it, not the rentals or locations files or the script.

## Notes

- Scores describe the data; they are not advice or forecasts. The Backtest tab shows how
  little they have predicted so far.
- Duty and tax rates in the calculators were checked against IRAS and MAS on 20 December 2026.
- URA data © Urban Redevelopment Authority. Map data © OpenStreetMap contributors (ODbL).
  LTA and MOE datasets from data.gov.sg under the Singapore Open Data Licence.
