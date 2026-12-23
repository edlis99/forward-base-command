# Fictional factions and model credits

All runtime files are bundled locally. No account, model CDN or external request is required while playing.

| File | Original work and creator | License | Changes |
| --- | --- | --- | --- |
| coalition-rifleman.glb | [Soldier by KolosStudios](https://poly.pizza/m/XT8jgwSesV) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Original GLB; runtime scales, rotates and recolours uniforms for Aster. Existing M4-shaped rifle retained. |
| tank-hull.glb | [Tank by KolosStudios](https://poly.pizza/m/egcLMSGiuA) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Original GLB; runtime scales and recolours both factions. Aster adds an angular turret bustle and side armour; Vostran retains the compact rounded turret. |
| union-rifleman.glb | [SWAT by Quaternius](https://poly.pizza/m/Btfn3G5Xv4) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | Original GLB; runtime scales, rotates, recolours field kit, plays supplied gun-ready/run clips and adds an original AK-shaped rifle. |
| aster-rifleman-detailed.glb | [FREE [Military Soldier] RIGGED by BAMEN](https://sketchfab.com/3d-models/free-military-soldier-rigged-e9c56308a67d4a3db62e914fafa4d198) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Rigged, retinted military soldier converted from original FBX by [AetherRadar/operation-steel-tide](https://github.com/AetherRadar/operation-steel-tide/blob/main/assets/models/bamen_military_soldier/LICENSE.md). This optimized GLB has no animation clips: the Quaternius SWAT clips (CC0) are retargeted onto its Mixamo skeleton at load time (`src/scene3d/retargetClips.ts`). Retained for comparison and legacy rig tests. |
| ranger.glb | [Military tactical suit (LowPolyGameReady) by DanlyVostok (1799danly)](https://sketchfab.com/3d-models/military-tactical-suit-lowpolygameready-ef698ce36b1545a78ce592dd3db4c7ed) via [cktang88/3d-fps](https://github.com/cktang88/3d-fps/blob/main/public/assets/models/characters/soldier_tac.glb) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | The intermediate asset uses merged meshes and WebP textures. Combat Zone restores the bind pose, renames joints and meshes, adjusts cap and headset placement and adds alternate headgear, faces, uniform tints and animation at runtime. |
| field-heads.glb | [MakeHuman community MPFB base mesh and targets](https://github.com/makehumancommunity/mpfb2/tree/30c159e4632ce72a6c0c6ec9650987cf432608cc/src/mpfb/data) | [CC0 assets](https://github.com/makehumancommunity/mpfb2/blob/30c159e4632ce72a6c0c6ec9650987cf432608cc/LICENSE.md) | Six adult heads with custom shape blends, vertex colours, eyes and reduced geometry. Bound at runtime to the Ranger skeleton with original headgear. |
| scarl.glb | [Quaternius Ultimate Guns Pack](https://poly.pizza/bundle/Ultimate-Guns-Pack-cpgUfI4t2F) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | Unmodified pack model under source repository name `scarl.glb`; optional rifle model for Aster infantry. |
| ak74.glb | [Quaternius Ultimate Guns Pack](https://poly.pizza/bundle/Ultimate-Guns-Pack-cpgUfI4t2F) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | Unmodified pack model under source repository name `ak74.glb`; optional rifle model for Vostran infantry. |

License and source pages were checked when imported. The original downloads retain their model contents. The locally built heads use only the CC0 base mesh and shape data. This file is included in the game distribution. No endorsement by the original creators is implied.

## Art direction and balance

- **Aster Defence Coalition:** fictional western-inspired equipment; Ranger infantry, Bastion MBT, high-cabin Lynx 8×8 APC, Kestrel helicopter with skids.
- **Vostran Union:** fictional eastern-inspired equipment; Motor Rifle infantry, Volk MBT, low boat-hull Bars 8×8 APC, winged Korshun helicopter with wheels.
- These are lightweight low-poly representations for the RTS camera, not exact replicas of real armed forces or photorealistic finished vehicle assets. The source tank hull is shared; faction armour additions provide different silhouettes. APCs, helicopters, added rifle and armour are original procedural meshes in `FactionModels.tsx`.
- Both factions use identical existing unit stats, costs, hitboxes, reinforcement timings and RAAS rules. Team colours remain blue for friendlies and red for enemies, independent of faction identity.
- Match state assigns factions per team. Initial units and all later reinforcements resolve models through their team, so the choice is preserved through respawns.
- Models cache source data and share geometry/materials; animated soldiers clone skeletons. Local procedural fallbacks keep units visible if a model fails to load. No scene-wide suspension is introduced.

Source download URLs:

- Soldier: https://static.poly.pizza/42b9173f-a91c-4abf-b6f5-b21a3965f61a.glb.br
- Tank: https://static.poly.pizza/ba4513d6-e5c6-4a4b-a027-2eb7097d6516.glb.br
- SWAT: https://static.poly.pizza/713f6535-f4f3-4367-a4c6-ced126ae0936.glb.br

## High-detail upgrade, October 2026

- **Aster infantry:** replace the previous very low-poly KolosStudios soldier with the more detailed BAMEN rigged GLB. The underlying skinned mesh is preserved; it is animated with the Quaternius clips retargeted to its skeleton (see below). The previous source remains retained in this repository as fallback/reference.
- **Vostran infantry:** retain Quaternius's animated soldier (to avoid discarding its supplied movement clips). Use a distinct CC0 AK-style rifle prop where its wrist attachment is available.
- **Equipment:** Quaternius weapon models are visually normalized in `FactionEnhancements.tsx` and do not change weapon damage or range.
- **Vehicles:** original, faction-specific procedural detail meshes add armour panels, ERA blocks, smoke dischargers, hatches, optics, external stores, APC doors and helicopter pods to the existing silhouettes. These are not the exact Sketchfab Bradley/BMP/Leopard files: those downloads were not accessible, so no attribution or imported-model claim is made for them.
- **Licensing:** BAMEN's CC BY 4.0 credit and Quaternius's CC0 provenance must be retained on redistribution. Credit text in Model Credits should be updated if the UI's text diverges from this document.
- **Performance:** these detail components are lightweight, but the 3D game has not been benchmarked here; runtime scale and visual inspection remain necessary.

## Animation upgrade, November 2026

- **Both factions' infantry** run one animation state machine over the Quaternius clip set (`FactionModels.tsx`): relaxed carry, aiming at a target, single shots when standing, firing on the move, walking or running by speed (leg speed follows ground speed), a flinch when hit, a held prone pose (a frame of the combat roll) when pinned or in cover, and the death fall. Fallen soldiers stay on the ground for 14 s of game time, then sink away.
- **Aster soldier:** the clips are baked onto the BAMEN Mixamo skeleton by world-space rotation deltas with a rest-pose correction (the two rigs rest in slightly different A-poses). Tested: limb directions match the source within 14 degrees across clips (`src/test/unit-animation.test.ts`).
- **Rifles** are held in the right hand (they used to be fixed to the body, or missing: GLTFLoader strips ':' and '.' from bone names, so the old `Wrist.R` / `mixamorig:` lookups found nothing).
- **Tank:** the one-piece KolosStudios mesh is split at load time into hull and turret pieces (`src/scene3d/turretSplit.ts`, geometry unchanged, nothing added). The turret traverses towards the target, each shot kicks it back and rocks the hull; turret-mounted details turn with it.
- **APC** wheels roll with speed and its weapon station tracks targets; the **helicopter** dips its nose in forward flight, banks into turns and bobs in the hover; tanks and APCs pitch and roll with the ground.
- **Wrecks:** destroyed vehicles stay as burnt hulks with smoke and, at first, flames for the simulation's 90 s wreckage time. All battlefield animation follows the game clock and freezes while paused.

## Field uniforms and transport, December 2026

The earlier preview used the detailed BAMEN soldier credited above with separate camouflage, headgear, equipment and rifles. The runtime merges skinned parts, adds field gear and retargets the Quaternius motion clips onto the shared rig. The Quaternius SWAT model supplies animation data. The original source GLBs are unchanged. The hinged ramp and its motion are original procedural work.

## Infantry appearance

Both factions use the Ranger model in this preview. Each has eight combinations of six uncovered faces or a balaclava, hats, headsets and fabric tints. A unit's persistent ID determines its appearance. The appearance has no gameplay effects. The original source heads are replaced when assembling the uniform in memory.

To rebuild the bundled heads in Blender 4.3, put `src/mpfb/data/3dobjs/base.obj` and the target files named by `scripts/field-heads.py` in a single input directory. Use the pinned MPFB revision linked above. The target files are under `src/mpfb/data/targets/` in `macrodetails`, `head`, `chin`, `mouth` and `nose`. Run `blender -b --factory-startup -P scripts/field-heads.py -- INPUT_DIRECTORY` from the repository root. No Blender add-on is needed.
