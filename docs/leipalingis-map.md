# Leipalingis map

## Current map: the real Leipalingis area, adapted for play

Run `python3 scripts/generate-leipalingis-map.py` then `npm test`. The generator combines the regional snapshot in `src/game/maps/leipalingis-osm.json` with `scripts/seirijai-osm.json` and writes `src/game/maps/leipalingis-map.json` offline. Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL 1.0.

To refresh Seirijai, save the [OSM XML extract](https://api.openstreetmap.org/api/0.6/map?bbox=23.793,54.221,23.829,54.246) and run `python3 scripts/import-seirijai.py seirijai.osm YYYY-MM-DD` with its acquisition date. Review the selected way IDs and connecting roads if geometry changes, then regenerate the regional map. The inset uses a common scale of 44 source metres per gameplay cell on both axes. Models keep the local 16 m scale. Multiple real buildings can share one representative plot. The links at the edge join the compressed regional network.

- **Real geography**: real roads, lakes, woods, fields, villages and farmsteads (farmsteads thinned to about 40%).
- **Roads repaired**: road ends within 4 cells of another road are joined; isolated fragments removed. Main roads never dead-end inside the playable area (tested); remaining dead ends are farm/forest tracks and cul-de-sacs (under 15% of road ends, tested).
- **Two large towns**. Leipalingis has the larger footprint. Seirijai uses the measured junctions along Algirdo and Vytauto, the western 180 bypass, the southern roundabout and three small lakes.
- **River** west-east between the towns; bridges where roads cross, muddy fords where farm tracks cross.
- **Hills** from a coarse height map (valleys along the river and lakes). Ridges block line of sight, high ground sees 20% further and hits harder (tested).
- **Woods**: wood-edge cells give the best cover and concealment; deep woods hide well. Villages sit in clearings (no forest in a village core, tested).
- **Buildings**: houses, brick houses, apartment blocks (large towns), barns, workshops, churches. Every village and town house stands on a street (within 2 cells) and is turned to face the road segment nearest to it, so rows follow curved streets; no house within one cell of water; lone farmsteads keep a free cell round them (all tested).
- **Town layout**. Shared footprints in `townPlan.ts` carry the same building through the simulation, tactical map and 3D view. Homes line the approaches, with denser rows in town and short groups on larger village streets. The 18 village plans vary their roadside facilities and orchard shares. Objectives, market paths and public courtyards stay open.
- **Water**: each lake has one flat surface just below its shore; the river follows its banks (tested; lakes used to sit 2-3 units down in pits).
- **Roads** are drawn at house-scale widths (main road 0.7 cells, village street 0.42). Corners of the coarse map polylines are rounded into arcs (radius ~3 cells on main roads, less on streets and tracks); junction points never move (tested). Main and secondary roads carry edge lines and a dashed centre line (cleared at junctions); gravel roads show wheel ruts, farm tracks are drawn as light lanes with a grassy middle strip. A village or town house gets a driveway only when a street is right in front of its door: the drive runs straight from the door to the road edge, never sideways, through another house or over water (texture only, no gameplay effect; tested).
- **Bridges**: only where a road's centre line crosses water with water on both sides of it (roads that merely run along a bank or brush a lake stay on an embankment). Road pieces split at the river are joined into one route first. Each crossing is one straight span from land to land, sloped so both ends sit flush on the road, with railings over the water, abutments at the banks and piers on long spans; concrete on paved roads, timber on gravel roads. The water keeps flowing beside and under the deck; deck cells (`cell.bridge`) are still road/gravel for movement, units stand on the deck (`surfaceY`). A side road that the map data joined onto a main road in mid-river is rerouted over land to the bridge's end, so two bridges never meet over the water (tested). Badly skewed crossings on side roads and tracks are rebuilt square to the river where that makes the bridge at least 28% shorter: the road bends on land a few cells before the bank (gentle S-curves, as far out as the land allows) onto a straight span along the river's normal; highways keep their alignment (skew bridges), which also keeps the measured fairness of the two mains. Abutments and piers run parallel to the river banks, concrete bridges have kerbs and a girder, timber bridges plank seams, and trees and hedges are cleared beside each deck and its approaches. Fords on farm tracks are unchanged.
- **Shores**: land within two cells of water blends to damp, muddy-sandy bank, with reed clumps on cells at the water's edge.
- **Not mirrored. Fair by measurement**: mains west (34, 119) and east (392, 149) were chosen by a travel-time search (equal time to Leipalingis, Seirijai within ~5%, tanks within ~4%); the 16 RAAS lanes in `src/game/maps/raasLeipalingis.ts` were chosen the same way and are re-checked in `src/test/leipalingis-raas.test.ts`.

## Earlier versions (superseded)

### Mirrored designed map (superseded)

The map is no longer a direct OpenStreetMap import. It is generated by `scripts/generate-raas-map.py` into `src/game/maps/leipalingis-map.json`, in the same format the game already reads, so terrain, roads, buildings, labels and the 3D view work unchanged. Running the script twice gives identical output.

- **Mirrored north vs south** across the east-west centre line: every settlement, road, wood and lake on one side has a twin on the other. Measured: routes from each main to every objective differ by under 5% in length (tested), mirrored settlements within 12% in building count.
- **13 places with real Leipalingis-area names**, kept in roughly their real directions: Leipalingis (centre, three sectors) · towns Smarliūnai ↔ Barčiai, Stračiūnai ↔ Snaigupė · villages Jovaišiai ↔ Didžiasalis, Šadžiūnai ↔ Varnėnai, Guobiniai ↔ Veršiai · hamlets Mažonys ↔ Vilkanastrai. Positions, roads and woods are designed for play, not surveyed.
- **Connected roads:** route 180 spine through both mains and Leipalingis, lateral roads 133 / 134 edge to edge, west road 2505 and an east road crossing the centre, three exits from each main, ring streets in every settlement, forest tracks as covered flanks. Every road ends on another road, closes on itself or leaves the map (tested). Every settlement has at least two roads in (tested).
- **Board edge:** a scenery border (woods and fields) outside the playable rectangle; units cannot enter it, the camera stays over the playable area, ground continues beyond the board and distance haze scales with zoom. Beyond the board the ground is the board's own carried on (`outerGround.ts`: the same heights and soil at the edge, easing into gently rolling pasture), with a patchwork of fields (pasture, crops, hay, plough, rape, fallow, with rows and hedges) and woods drawn per pixel over it (`farmland.ts`): the first thirty cells are plain pasture, then whole fields come in one by one, out to 640 cells, past the furthest the camera can see. Roads that leave the map carry on across it (`outerRoads.ts`: strips laid over the outer ground in the ground's own road surface, the centre line's dashes in step): main roads a long way out into the haze, country roads a long way, village streets turning into lanes and then farm tracks that fade into the fields.
- **Woods** are medium patches with gaps, none over a village or town core (tested), so fights are not buried under one canopy.
- **Countryside (v2):** street villages (houses along the through road, curved back lanes behind the gardens; two lanes in towns), strip fields with hedgerows around every settlement and tree-lined fields elsewhere (hedgerows block sight and vehicles, with gaps every few cells), a meandering stream in each half crossed by road bridges and four muddy fords, about 20 farmsteads per side with their own farm lanes, and an open church square in Leipalingis. A hedgerow cell is drawn as seven bushes (`hedgerowBushes.ts`) that swell, thin and lean along the hedge, with a taller tree in about one cell in seven; the bushes and the scrub scattered on open fields share one lumpy, mottled foliage material (`foliageMaterial.ts`); a soldier of yours standing in or beside a hedge gets a small window in the leaves between him and the camera, so he is not lost under it (as the tree canopies thin out over soldiers in a wood). That is looks only: cover, sight and movement come from the cell.
- **Mirrored where it matters, varied where it doesn't:** roads, settlements, hedgerows, crop fields and streams are exact mirror images (measured: mirrored settlements within one building, routes within 3%); wood outlines and farmstead positions differ between the halves so the map does not look copied.
- **RAAS:** six authored chains (`src/game/maps/raasLeipalingis.ts`), each its own mirror image: West road, East road, Route 180, Western woods, Eastern lakes, Wide east. Start it from the menu: "RAAS · Leipalingis (vs AI)".

To change the layout, edit the script and run `python3 scripts/generate-raas-map.py`, then `npm test`.

## Earlier map: OpenStreetMap import (kept for reference)


The campaign uses a bundled OpenStreetMap snapshot around Leipalingis instead of the previous fictional radial roads and circular forests. It runs offline after the app loads.

## Geographic source and scale

- Source: [OpenStreetMap API](https://wiki.openstreetmap.org/wiki/API_v0.6), downloaded 2026-09-21.
- Bounds: west 23.710°, south 54.025°, east 24.020°, north 54.160°; approximately 20 × 15 geographic kilometres, projected north-up onto the 440 × 320 gameplay grid.
- Imported features: primary/secondary/local road and longer track centre lines, complete forest/field/water polygons including multipolygon holes, building centres and settlement coordinates. Roads 180, 133, 134 and 2505 retain their real topology.
- This is a **compressed tactical adaptation**, not a survey-scale digital twin. Road widths are exaggerated for vehicle clearance. Buildings are representative models, thinned and moved by up to two cells when necessary. Staging clearings, fighting positions, field vegetation and cover props are gameplay additions. Some small features and incomplete multipolygons are omitted. Heights are procedural, not surveyed elevation data.
- Jovaišiai is north of Leipalingis; Didžiasalis is south; Veršiai is south-east; Stračiūnai is north-east. Seirijai is outside the crop, so the fifth deployment is labelled **Seirijų kryptis**, on the northern route 180 approach.
- Deployment and gameplay use the same mission seed. Displayed distances are approximate geographic separation, not the length of a computed gameplay route.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), licensed under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The derived database is `src/game/maps/leipalingis-osm.json`; that licence applies to the geographic data. The interface also displays attribution.

To refresh the source with Python 3, using a persistent download cache:

```sh
python scripts/import-leipalingis.py /tmp/fbc-osm-cache
```

The importer uses 12 bounded API requests, at most two concurrently. Raw responses stay in the specified cache. It strips contributor account metadata and emits only map features. Review regenerated data and run tests before replacing the bundled snapshot.

## Movement, exposure and cover

| Surface/object | Gameplay effect |
| --- | --- |
| Asphalt | Base movement ×1.46 (`traction / movementCost`), fatigue accumulation ×0.70, detection accumulation ×1.50, no cover |
| Gravel track | Base movement ×0.89; narrow woodland tracks may only admit infantry |
| Grass shoulder | Ordinary off-road movement; wide vehicular road corridors remain clear of blocking props |
| Mixed woodland | Slower infantry movement, concealment, impassable to ground vehicles |
| Timber stack / stone wall / field boulder | Occupy and hold; reduces incoming accuracy and improves infantry cover (the older skirmish maps also scatter trucks and barricades) |
| Hay bales | More concealment, less ballistic protection than stone walls |
| Farmhouse / courtyard | Occupy and hold; can fire from the occupied cell, but buildings between shooter and target block LOS |
| Trench | Existing strong infantry cover; vehicles route around it |

Speed figures describe terrain alone; fatigue, suppression, turning and formation cohesion still affect actual speed. Pathfinding minimises travel time. Its heuristic and smoothing preserve worthwhile road detours rather than replacing them with straight field crossings. Paths still respect diagonal obstacles and vehicle footprints.

Select infantry and **right-click a cover object** to assign separate reachable positions near it. Infantry hold their positions on arrival. If there are fewer available positions than selected troops, the remaining units receive an ordinary nearby move. Shift+right-click retains waypoint queuing; Ctrl+right-click retains attack-move. A new order cancels the hold-on-arrival intent. Props currently provide cover, not supplies or destructibility.

## Settlements and scale

The first expansion doubles both gameplay dimensions from 220 × 160 to **440 × 320**: 140,800 cells and four times the playable area, with the same geographic bounds. Soldiers, vehicles, houses, road widths and local combat ranges retain their scale. Travel distances grow; movement speeds are not globally doubled. The source JSON remains in its original projection (`grid: [220,160]`); `geography.ts` reprojects roads, polygons/holes, building centres and places together at runtime.

With mission seed 1917, the expanded generator places 217 buildings in Leipalingis, 86 in Jovaišiai, 80 in Didžiasalis, 33 in Veršiai and 83 in Stračiūnai, plus 168 rural buildings. There are 178 adjacent gardens, orchards and service yards. Buildings are representative, not one-for-one real footprints. Added yards remain traversable and do not replace road cells; nearby walls and farm props retain the occupy/hold interactions.

The landscape is divided into 140 sections of up to 32 × 32 cells. Only sections intersecting the camera view plus a margin allocate terrain, vegetation, buildings, water and road textures. All units continue simulating globally. Road textures have matching gutters and global dash coordinates at section borders, with a maximum tile size of 576 × 576 instead of one large map texture. Heights and tint noise use global coordinates. Sections release resources when removed from view. A* reuses indexed search storage and limits shortcut lookahead for longer orders; it remains grid routing, not a new hierarchical navigation system.


The shared settlement definitions preserve five built-up centres: Leipalingis, Jovaišiai, Didžiasalis, Veršiai and Stračiūnai. Representative buildings cluster around imported streets, with sparser farms between villages. Roof/wall palettes and church, civic, farm or workshop landmarks distinguish them. These are stylised identities, not surveyed architectural claims. Settlement ellipses describe tactical extents, not administrative borders.

Deployments now start on nearby approach roads outside the centres. Building generation no longer clears out the villages for spawning. The deployment map, in-game clickable regional map and projected world names share settlement coordinates. Click the regional map to focus the camera; Home returns to the force.

Soldiers, vehicle models, selection rings and cover props have been rescaled relative to houses. Houses have lower rural proportions. Vehicle routing admits single-cell streets while continuous hull checks and route smoothing prevent wall clipping. This is a compressed tactical scale; movement/exposure still use terrain cells and are approximate at road edges.

See [game direction](game-direction.md) for the agreed Broken Arrow presentation and future Squad-inspired pace/modes. This change does not implement Invasion or multiplayer.

## Visual changes

- A single terrain-composited road texture joins asphalt and shoulders without stacked meshes or depth fighting. Centre dashes stop around junctions. Narrower imported roads share their geometry with both tactical maps.
- Mixed pine, broadleaf and birch trees, variable crowns, pale birch trunks, undergrowth and meadow blades replace uniform cone forests.
- Batched farmhouses have pitched roofs, chimneys, windows, steps and fences; five kinds of cover have distinct models and open firing slots.
- Procedural grain adds local ground/asphalt detail without external texture downloads.
- High/Standard graphics controls pixel density and shadow resolution. Shadows concentrate on the camera view for sharper local detail.
- Initial camera focuses the deployed force. **Home** focuses selected troops, or the remaining army if nothing is selected.

## Watching an APC transfer

Select the APC and nearby infantry, then press **U** to board. With only the loaded APC selected, press **U** to unload. **V** opens a close view over the rear corner. Use **Q/E** to orbit, the wheel to zoom, and **V** or **Esc** to return. **Z** follows the whole selection instead.

To check a cancelled climb, select a single boarding soldier and give a move order while he is on the incline. He backs down before moving off. Passengers stay protected until they cross the sill. Shots directed at the unloading group prompt a run towards a free spot screened by the hull when one is reachable. The protection depends on the angle of fire and ends as soon as the vehicle moves clear.

## Run and check this branch

```sh
git fetch origin
git switch feat/expanded-leipalingis
npm ci
npm run dev
```

Open the local URL printed by Vite. Proceed to deployment, choose a starting location and deploy.

1. Compare the deployment road network with [OpenStreetMap around Leipalingis](https://www.openstreetmap.org/#map=12/54.0920/23.8598).
2. Pause with Space. Box-select infantry, right-click a timber stack or stone wall, then resume. The log should report taking cover; units should occupy different nearby positions and hold.
3. Select a unit on asphalt. Its HUD/readout shows the speed/exposure tradeoff. Compare with an off-road move; a worthwhile road detour should remain in the route.
4. Pan/zoom through a forest edge and a village. Check road bends, roofs, tree variety, cover props and shadows. Toggle High/Standard and use Home to return to the force.
5. Try a tank/APC route from each deployment to the objective. Forest and water crossings must follow passable lanes.

Automated checks: `npm test`, `npx tsc -p tsconfig.app.json --noEmit`, `npm run build`. The map regression suite covers road travel time, route smoothing, detection exposure, blocked destinations, cover occupancy/hold, ballistic cover, building LOS, geography, expanded town density, yard access, section coverage, and actual infantry/tank/APC travel from all five staging areas without vehicle hull clipping. The expansion browser check covers deployment, initial rendering, pause, and camera travel from staging to Leipalingis and back to Jovaišiai. At the default close view it loaded 12–13 of the 140 sections, with no JavaScript or shader errors. This is a visibility/resource check, not a hardware FPS benchmark. Full hardware FPS benchmarking and a complete mission playthrough remain manual checks.
