# MRT distances

Builds `FetchURA/mrt_distance.js`, which gives the dashboard each development's
nearest MRT station and its distance.

## How it works

- **Development locations** come from URA. `FetchUraData.ps1` saves the x/y that URA
  sends with every project to `ura_locations.js` (SVY21, in metres).
- **Station exits** come from LTA's *MRT Station Exit* dataset on data.gov.sg
  (`raw/mrt_exits.geojson`). LRT stations are left out.
- **New stations:** exits that LTA lists only by station code (e.g. `TE30`) are named
  from `collect/round-2/returned/mrt_stations_future.csv`. If that file says a station
  hasn't opened yet, the dashboard uses the nearest *open* station for the distance,
  and shows the new one separately with its expected opening date.
- **Distance** is a straight line to the nearest exit. Walking routes are usually
  20–40% longer. Real walking routes would need a OneMap account.

## Commands

Run from this folder.

```
node location_data.js selftest   # checks the lat/lon → SVY21 conversion
node location_data.js exits      # re-downloads LTA's station exits
node location_data.js build      # writes ../FetchURA/mrt_distance.js
```

## When to rebuild

- After each URA fetch, because new projects need locations.
- When LTA updates the exits dataset, such as after a new station opens.
- After a station's expected opening month has passed, so it counts as open.

## Schools and amenities

`node location_data.js amenities` downloads, once:

- OpenStreetMap schools, shopping malls, supermarkets and food centres for Singapore
  through the Overpass API (`raw/amenities_osm.json`). The query is for the whole
  country; nothing about the user is sent.
- MOE's school directory from data.gov.sg (`raw/moe_schools.csv`), which says which
  schools take primary pupils. Each is placed at the OpenStreetMap school with the
  same name, the same words in another order, or the same postal code
  (180 of 182 at the last build).

`node location_data.js build` then also writes `../FetchURA/amenity_distance.js`:
the nearest primary school and how many lie within 1 km and 2 km, and the nearest
mall, supermarket and hawker centre, all in a straight line. Food centres that
OpenStreetMap tags as malls count as hawker centres.
Rerun `amenities` once a year or so; schools and malls change slowly.
