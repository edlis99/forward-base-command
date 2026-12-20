# Project direction — agreed with Edvinas, 2026-09-22

The reference for presentation and strategic control is **Broken Arrow**, initially with substantially simpler graphics and mechanics. The longer-term reference for match pace, objectives and modes is **Squad**, translated into a strategy game rather than first-person play.

Settlements are central to this direction. They must read as separate places in both deployment and the playable world: recognisable built-up centres, street networks, entrances, yards and defensive positions, separated by fields, woodland and travel corridors. Names or icons alone are not sufficient. The map must support fighting for an actual place and moving between places.

Current priorities

- Correct the relationships between soldiers, vehicles, buildings and road widths.
- Build continuous road surfaces and junctions; avoid independently overlapping asphalt patches.
- Preserve town centres instead of clearing them to spawn troops. Stage forces on settlement outskirts.
- Use one set of settlement locations/boundaries for terrain generation, deployment, world labels and tactical navigation.
- Keep real Leipalingis-area geography as the spatial reference, with explicitly documented tactical compression and stylised architecture.

Later direction, not an implementation claim:

- Slower, more deliberate squad-based pacing and combined-arms decisions.
- Invasion and other Squad-inspired modes, controlled through a Broken Arrow-like strategy interface.
- Meaningful settlement sectors, approaches, staging, supply/reinforcement decisions and transitions between objectives.
- Decide detailed mode rules, tickets, logistics, multiplayer and balance in later work. The current scope remains the single-player campaign.

Use original assets and UI. These games are design references, not assets to copy. Future work should consult this document before changing map structure, unit scale, pacing or modes.

## First map expansion

The accepted next step is 440 × 320 gameplay cells over the same Leipalingis region (twice each dimension, four times the playable area). Increase actual settlement content and preserve local unit/building scale. Sectional rendering is the foundation for evaluating a later 880 × 640 target; that larger version is not yet implemented or performance-certified.

## Leipalingis street plan

The designed town covers a larger area than Seirijai. The market, school and long residential buildings follow individual streets. Each apartment block occupies two or three cells and has one continuous facade. Its courtyard, access paths and parking remain traversable. Detached houses face the street and have private gardens where space allows. These layouts are designed for play and do not reproduce the cadastral map.

The local model scale is 16 metres per cell. A standing soldier measures about 1.84 m, a tank about 8 m long and an apartment entrance 2.15 m tall. Inspect the southern street at (226, 171) to compare them.

Leipalingis has three to nine storeys in its apartment quarters. The eastern courtyard at (229, 162) has the highest roofline. Seirijai has three to five storeys and keeps the church visible over the market. These heights are an artistic choice for the game. Village houses use a mix of one and two storeys with compact variants for tight plots.

Ground observers can detect a tank or APC behind a single building within 45% of their usual spotting range. Detection builds more slowly there. A second building, a wall or a ridge still masks the contact. Firing requires a clear line of sight. Infantry behind buildings retain their previous concealment.

## Seirijai and the villages

Seirijai follows the street and lake plan of a separate OpenStreetMap extract. The school and sports ground sit on opposite sides of Algirdo. Vytauto passes the church and market, with three small lakes to the west. The southern roundabout connects the western bypass to the regional roads. Inspect the school grounds at (225, 47) and the market at (233, 54) to see the two central objectives used in different matches.

The other 18 villages follow their regional roads, with village-specific combinations of forecourts, trees, bus shelters, wells and gardens. A repair yard in Stračiūnai, the school in Barčiai and orchards in Varnėnai give players different reference points. These are design choices for the game. Building types, individual plots and amenities are approximate.

## Tactical troop control

Selection uses a consistent screen-space anchor for friendly map badges, hover and drag selection. Shift-click toggles a unit; Shift-drag adds; Ctrl-drag removes. Double-click selects visible units of the same type. Ctrl+A selects all living, dismounted friendly units; Escape clears selection. The bottom roster retains the original selection while type filters and +/− controls choose a subset. Click a roster card to isolate a unit, Shift-click to toggle it, or double-click to focus the camera. Reinforcements remain available in the panel's menu.

New movement orders default to **Move together**. Ground units share an attainable speed after terrain, fatigue, suppression and morale penalties, with leaders slowing or waiting for stragglers. Aircraft travel separately. Auto formation puts armour ahead on open approaches, infantry ahead in built-up/restricted ground, and APCs behind. Local avoidance, slow vehicle reversing and stopping to turn resolve congestion without changing the assigned destination. Queued legs retain facing and attack-move intent and start together once the group finishes the previous leg. **Move independently** affects subsequent orders, allowing each unit its own speed; it does not change orders already in progress.

Right-click a cover object to occupy separate infantry positions, or use **Take cover / C** to seek nearby cover. Field rocks provide hard cover; brush primarily provides concealment. Existing hay, logs, low walls, wrecks, barricades, buildings, woodland, hedges, rubble and trenches remain useful. An amber shield shows an approach to cover; a green shield, **In cover** status and crouched pose indicate a stationary soldier benefiting from cover. Roads still trade faster travel for exposure. Shift/Ctrl+right-click keep waypoint/attack-move semantics.

This remains an abstract tactical model: cover bonuses are per terrain cell, not directional per-projectile geometry; there are no building interiors, infantry squads represented by multiple animated soldiers, or full vehicle drivetrain physics yet. Those are future systems, not implied by these controls.

## Combat engagement and reaction to fire

How units behave once shooting starts (implemented in `src/game/units.ts`, tuned in `constants.ts`):

- **Attack-move stands and fights.** A player unit on `attack_move` halts when it has a visible target in range, keeps its destination and queued legs, and resumes the advance when the contact is over. After `MAX_ENGAGE_TIME` of stalemate it pushes on for `DISENGAGE_GRACE` seconds so a stand-off cannot freeze an advance. Plain `move` orders never halt: that is how a unit deliberately runs the gauntlet. Enemy AI orders are unchanged.
- **Soldiers shoot on the move.** Infantry and helicopters turn to their target while walking (with the existing moving-accuracy penalty); only hulls steer by heading. Retreating units run and do not aim.
- **Targets are scored, not just nearest.** `scoreTarget` weighs proximity, threat by unit type (`TARGET_THREAT`), weapon effectiveness against armour, whether the enemy is firing at this unit, and how wounded it is. The current target is kept unless a rival beats it by `RETARGET_HYSTERESIS`; re-evaluation happens every `RETARGET_INTERVAL`. A target that leaves range or sight is dropped, so being hit by a long-range unit no longer blinds a unit to nearer enemies. The enemy AI uses the same selection.
- **Ordered attacks pursue.** An explicit attack order closes to `CHASE_STANDOFF` x weapon range with a clear line of fire, stops and fires, follows a moving target, searches the last known position when it is lost, and lapses after `TARGET_LOST_TIMEOUT` or when the target dies.
- **Suppression depends on the weapon.** `suppressionScale` makes small arms barely rattle armour and aircraft (`SUPPRESSION_RESIST`, `SMALL_ARMS_VS_VEHICLE`); only infantry go prone and become pinned.

Open balance questions: whether a squad should wait for a pinned member or push on (currently waits, covered by a test), and whether capturing should require clearing the garrison, since a straight rush to a point is now very reliable.

## Combat effects (2026-12)

Gunfire, blasts and wrecks are drawn as soft sprites rather than solid meshes (`src/scene3d/CombatFx.tsx`; the logic is in `combatFx.ts` and `combatParticles.ts`, the generated sprite sheet in `fxAtlas.ts`):

- **A shot** makes a muzzle flash (a long flash, a lick of flame and gun smoke from a tank; a small spark from a rifle), a glowing tracer bolt that travels from the muzzle to the target over the round's flight (`Projectile.life`), and an impact where it lands: sparks on armour, a puff of earth on a miss or a soldier hit.
- **A destroyed unit** makes an explosion that says what it was (`Explosion.kind`): for a vehicle a fireball, a column of black smoke, a dust ring, debris, sparks and a burn mark that stays under the wreck; for a soldier a small puff of dirt. The wreck then burns for 25 s and smokes for 90 s (`WRECK_FLAMES`, `WRECK_SMOKE`). An enemy wreck that was never spotted does not smoke, the same rule that hides its model.
- The effects follow the game clock (they freeze while paused) and are enlarged when the camera is far away, so a battle stays readable zoomed out. All particles live in one pool of 900 allocated once, and are drawn in three draw calls (smoke, fire, tracers).

## Multiplayer foundations (player vs AI keeps working as before)

The simulation (`src/game`) is now organised so a server can run it and two browsers can play it. Nothing here adds networking yet.

- **Deterministic simulation.** All gameplay randomness goes through `random(state)` (`rng.ts`, seeded via `createInitialState(mission, ctx, { seed })`). Unit ids are per match. Same seed + same commands = same match, checked by `stateDigest` and by `replayMatch`. Single-player starts with a random seed (`GameUI.tsx`).
- **Commands are the only way to act.** `commands.ts` defines serializable commands (`move`, `attack`, `board`, `stance`, `hold`, `dig`, `disembark`) that name units by id. `applyCommand(state, team, cmd)` validates ownership, bounds, visibility and shape. The mouse/selection functions in `engine.ts` are thin wrappers that build these commands, so the UI is unchanged.
- **Authoritative match loop.** `match.ts`: `createMatch`, `submitCommand`, `stepMatch` (fixed 20 Hz), `replayMatch`, `snapshotFor(match, team)`. Snapshots enforce fog of war: own units in full, enemies only while spotted, no hidden fields.
- **Who controls a side.** `state.controllers` (`human` | `ai`). The built-in AI only plays a side with no human; the stop-and-fight rule applies to every human side.
- **Fair fights.** Combat resolves in a seeded random order each tick. Measured: the first-listed side won ~70% of symmetric 4v4 fights before, ~52% now.
- **Head-to-head rules.** `capture.ts` (symmetric capture) and `duel.ts` (`makeDuelMission`: points race, time limit, elimination). Not wired into the menu yet.

Not done yet: the network server and lobby; client interpolation of snapshots; a symmetric 1v1 map (`mirror()` reflects spawns through the map centre but terrain is not symmetric); commands for trench lines, reinforcements, fire support and formation preference (the latter can already be sent per `move`); the AI and squad brain still assume they play `'enemy'`; team ids `'player'`/`'enemy'` act as side A/B.

## RAAS mode

`src/game/raas.ts` implements the competitive RAAS variant from `docs/squad_gameplay_and_competitive_map_design.md`: one chain drawn from an authored pool before deployment (`pickChain`) and revealed to both sides; capture in sequence from each side's end, recapture in both directions (double neutral falls out of the rule); dismounted infantry only, minimum commitment (1 to capture neutral, 2 to neutralise), strict superiority, equal strength stalls, extra infantry speed capture up to 2x, abandoned attempts drain back; tickets for losses, lost points and a territorial lead of two or more. `updateRaasAi` plays any AI-controlled side through `applyCommand`, with the same information. Snapshots tell each side which objective it may attack and why progress is stalled, without revealing head counts. All numbers in `DEFAULT_RAAS_RULES` are first test values.

The briefing screen offers Advance & Secure (RAAS) and Operation Silver Birch (campaign). RAAS uses fixed starting areas. The campaign has five staging positions and a customisable force.

## RAAS update: spawning, tickets, unpredictable lanes (2026-10-28)

- **All objectives start neutral**, so the first point of a lane must be captured before the second (each side starts from its own end).
- **Progressive reveal:** each side only sees its own points and the next one it may attack, so the lane is discovered while playing.
- **24 mixed lanes** (`src/game/maps/raasLeipalingis.ts`): north end (Smarliūnai / Jovaišiai / Stračiūnai) → second point (Šadžiūnai / Jovaišiai / Mažonys / Guobiniai) → a Leipalingis sector → the mirror images. Lanes cross between west, centre and east; every lane is its own mirror image.
- **Radios and spawn points** (`src/game/fob.ts`): a stopped APC deploys a radio (key R), not within 10 cells of an objective or 30 cells of another friendly radio, max 2 per side. Within 12 cells of a radio, infantry lay out a spawn point (key B); two infantry on the site build it in 20 s while no enemy is within 8 cells. An enemy within 8 cells makes it unusable (overrun). Enemies standing on an undefended radio for 15 s destroy it and its spawn point (-20 tickets). Enemy radios are only shown while your troops can see them.
- **Reinforcements:** every loss costs tickets (infantry 5, APC 15, tank and helicopter 25) and returns after a delay (infantry 20 s, APC 60 s, tank 90 s) at the most forward usable spawn: infantry at a spawn point or the main, vehicles at the main. No tickets, no reinforcements.
- **Winning:** a side loses at 0 tickets, or when it has no units and none on the way. Losing a point costs 20 tickets; holding two points more than the enemy drains them; holding every objective drains them 1 ticket/s. After 30 minutes the side with more tickets wins.
- Measured in AI-versus-AI matches on the real map: both sides built radios and spawn points, about 45 respawns per match, matches decided by tickets around 29–30 minutes.


## Presentation and camera controls

- Open **Camera** above **Graphics** to choose Low (30°), Angled (35°, default), Classic (57°) or High (75°). Use the slider for single degrees or **[** and **]** for five-degree steps. The saved setting measures downward from the horizon. Lower views gradually lift to Classic as you zoom out and return automatically on the way in.
- Test the camera over (229, 165) with a vehicle selected. Turn across the roofs, change angle at a fixed distance and scroll out rapidly. Check the minimap outline, the vehicle badge and the edges of the terrain.

- **Z** or **Follow** on the roster frames the current selection. The camera follows the interpolated group centre. Turn with Q/E or adjust the zoom with the wheel. Pan, click the minimap or an objective, clear the selection, or press Z again to release the camera.
- **Home** still centres the view once. **M** toggles audio. The graphics preset and mute preference persist in local storage when available.
- Single player advances the simulation at 20 ticks per game second. Rendering blends positions and headings between ticks. A long frame catches up by at most three steps. Pausing and returning from a background tab discard the first elapsed interval.
- At tactical zoom the renderer groups each tree species into one instanced mesh per section. Close views retain the branch and leaf models. Distant views use the map-wide forest. The extra four hidden sections on short pans keep recently visited terrain ready for a reversal.
- To compare rendering changes, keep the same map, starting area, viewport, graphics level, camera and shadow pass. Check both factions at close range. Test a new order during a turn, a queued group move, a pause and resume, and a return to the menu.

## Landscape pass, December 2026

The current priority is a more convincing rural environment at normal playing height. The 440 × 320 map keeps the designed road network, towns, bridges and passable crossings. The fields, plots and garden details are a visual interpretation of the region.

- Inspect Leipalingis centre at (213, 161), the farms at (192, 87), the mixed forest at (174, 73) and the ford at (38.5, 112.5). Coordinates are in map cells.
- Compare Standard and High from the same camera. Field boundaries and tractor tracks should stay fixed as the camera moves. The upper grass layers sample the same parcel and road masks as the ground.
- Rotate over a curved street and follow each front path through its gate. Check that garage aprons do not create new junctions. Check a vehicle crossing at the ford and follow it back onto the bank.
- Zoom out over (171, 110) until individual cells measure under nine screen pixels. Distant trees share batches across two-by-two blocks of sections. Small building fittings, reeds and scrub return with the tactical view. For GPU comparisons, wait for the overview to finish loading and compare like shadow passes.
