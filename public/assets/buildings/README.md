# Dzūkija / Leipalingis architectural graphics pass

Forward Base Command uses seven **Poly Haven CC0** materials on original procedural buildings. Each 1K colour image listed below has a matching 512 × 512 OpenGL normal map with the suffix `_normal.jpg`. The mirrors in the table supplied the colour images.

## Materials
| Game file | Poly Haven material (CC0) | GitHub copy |
| --- | --- | --- |
| `wood_siding.jpg` | [Wood Plank Wall](https://polyhaven.com/a/wood_plank_wall) | [Veil-of-the-Locust](https://github.com/aidandavey/Veil-of-the-Locust) |
| `wood_weathered.jpg` | [Weathered Planks](https://polyhaven.com/a/weathered_planks) | [Veil-of-the-Locust](https://github.com/aidandavey/Veil-of-the-Locust) |
| `brick_red.jpg` | [Red Bricks 04](https://polyhaven.com/a/red_bricks_04) | [mgsx-dev/gdx-gltf](https://github.com/mgsx-dev/gdx-gltf) |
| `concrete.jpg` | [Concrete Floor](https://polyhaven.com/a/concrete_floor) | [Operation Steel Tide](https://github.com/AetherRadar/operation-steel-tide) |
| `roof_clay.jpg` | [Clay Roof Tiles](https://polyhaven.com/a/clay_roof_tiles) | [OpenRCsimulator](https://github.com/bultodepapas/OpenRCsimulator) |
| `roof_slate.jpg` | [Roof Slates 03](https://polyhaven.com/a/roof_slates_03) | [OpenRCsimulator](https://github.com/bultodepapas/OpenRCsimulator) |
| `roof_corrugated.jpg` | [Corrugated Iron](https://polyhaven.com/a/corrugated_iron) | [Operation Steel Tide](https://github.com/AetherRadar/operation-steel-tide) |

The normal maps come directly from the linked Poly Haven sets. Each source colour image matched its local counterpart byte for byte. The corresponding 1K `nor_gl` JPG was resized to 512 × 512 and saved as a quality 86 JPG with 4:4:4 sampling. Load normals as linear data and base colours as sRGB. See the [CC0 licence](https://polyhaven.com/license).

## Regional design reference

- [Dzūkija traditional architecture – Etninės kultūros globos taryba](https://www.ekgt.lt/etnografiniai-regionai/dzukija-dainava/tradicine-architektura.html)
- [Dzūkija cultural notes – Bank of Lithuania](https://www.lb.lt/en/flyers/dzukija-en)
- [Pirkia – Visuotinė lietuvių enciklopedija](https://www.vle.lt/straipsnis/pirkia/)
- [Traditional Lithuanian homesteads – Visuotinė lietuvių enciklopedija](https://www.vle.lt/straipsnis/lietuviu-tradicines-sodybos/)

The game uses *representative*, not survey-accurate, building footprints. The underlying geographic settlement anchors, imported roads and water are unchanged. Farmsteads add rear granaries/barns, accessible yards, picket fences, wells, gardens and small orchards. Villages emphasize timber cottages with broad gabled roofs, painted window trim, front porches and chimneys; the Leipalingis / Seirijai cores retain interwar masonry homes, workshops, church landmarks and a limited number of post-war apartment blocks.

## Implementation
- `src/game/maps/leipalingis.ts`: building style distribution, roadside alignment, homestead outbuilding grouping and yards placed behind dwellings.
- `src/scene3d/Environment.tsx`: instanced 3D buildings and farm props, material batches, roof UV mapping and reused 1K CC0 textures.
- `src/scene3d/Scene3D.tsx`: buildings load within a Suspense boundary without blocking the whole terrain.
- No unit movement, tactical cover/LOS definitions, mission IDs, roads or water shapes were intentionally changed.
- `src/scene3d/buildingMaterials.ts` controls the physical tile size for each material. Wall UVs follow the local face and roof UVs follow the slope. Windows share one material with per-room blinds and a view-dependent sky reflection.
