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
- **Distance** is the walk to the nearest exit along OneMap's walking routes (see
  *Walking routes* below). The straight line is kept too. A development OneMap has no
  route for gets an estimate: straight line × the typical walk-to-line ratio, marked ~
  in the dashboard. With no routes at all, the dashboard falls back to straight lines.

## Commands

Run from this folder.

```
node location_data.js selftest   # checks the lat/lon → SVY21 conversion
node location_data.js exits      # re-downloads LTA's station exits
node location_data.js walk       # asks OneMap for walking routes (needs a token, see below)
node location_data.js build      # writes ../FetchURA/mrt_distance.js
```

## Walking routes (OneMap)

OneMap's routing service needs a free account
(https://www.onemap.gov.sg/apidocs/register) and a token that lasts 3 days.

1. `pwsh -File onemap_token.ps1` asks for the account's email and password and saves
   only the token, in `onemap_token.txt`. Git ignores that file; never publish it.
   (Or set the `ONEMAP_TOKEN` environment variable instead.)
2. `node location_data.js walk` asks for the walk from each development to its nearest
   exits, in straight-line order, stopping once no exit further away can be shorter
   (at most 5 tries, none past 2.5 km). It keeps to OneMap's limit of 250 calls a
   minute and caches every answer in `raw/onemap_walk.json`, so a rerun asks only for
   new developments, and an interrupted run picks up where it stopped.
   `--limit 50` does a trial on the first 50 developments.
3. `node location_data.js build` puts the cached walks in `mrt_distance.js`. It never
   calls OneMap, so it needs no token.

OneMap sometimes cannot connect an exit to the nearby footpaths, mostly at newer
stations, and returns a long detour (Costa Del Sol: 49 m in a straight line, 2.9 km
by OneMap). A route over 3 times the straight line and more than 500 m longer is set
aside and estimated instead (76 of 3,314 at the first build). The first full run took
about 4 hours, as OneMap answers each request slowly; reruns only ask for new developments.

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
mall, supermarket and hawker centre, all in a straight line. Schools are measured to
the edge of their grounds (OpenStreetMap outlines, `raw/schools_osm.json`), the way
MOE measures its 1 km and 2 km bands for P1 registration: 0 m if the development is
inside them. Other places are measured to their point. Food centres that
OpenStreetMap tags as malls count as hawker centres.
Rerun `amenities` once a year or so; schools and malls change slowly.
