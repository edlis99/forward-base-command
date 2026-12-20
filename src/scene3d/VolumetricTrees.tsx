import { visibleGround } from './visibleGround';
import { instanceWindow } from './instanceWindow';
import { prepareColourMap } from './materials';
import React, { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useLoader, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { PendingScenery } from './StartupGate';
import { canopyMaterial } from './canopyReveal';
import { clusterMap, crownShadow, distCrown, middleTree, forestGeometry, type ForestSpecies, type ForestDetail } from './ForestMeshes';
import { ImportedPines } from './ImportedPines';
import { ambienceUniforms } from './ambienceUniforms';
import { viewFocus } from './viewFocus';
import { distribute, speciesOrder, treeMatrix, treeTint, type TreePlacement } from './treePlacement';
import { drawInShadowPassOnly, shadowOnlyMaterial } from './shadowOnly';
import { useCloseMode, useDistForest } from './viewLod';

export type { TreePlacement } from './treePlacement';
export type TreeSpecies = ForestSpecies;

const ROOT = `${import.meta.env.BASE_URL}assets/nature`;
const texturePaths = [
  'pine/Textures/pine_bark.png', 'trees/pine_leaves.png',
  'trees/spruce_bark.svg', 'trees/spruce_leaves.png',
  'trees/birch_bark.svg', 'trees/birch_leaves.png',
  'trees/oak_bark.svg', 'trees/oak_leaves.png',
  'trees/alder_bark.svg', 'trees/alder_leaves.png',
  // Fruit trees: dark bark, rounded dark leaves.
  'trees/oak_bark.svg', 'trees/alder_leaves.png',
].map(p => `${ROOT}/${p}`);

interface TreeMaterials { wood: THREE.MeshStandardMaterial; foliage: THREE.MeshStandardMaterial; }
type Materials = Record<ForestSpecies, TreeMaterials>;

// The moving crown stays anchored at the trunk. Phase follows the land,
// so adjacent trees bend with the same gust while small branches flutter.
function crownWind(shader: THREE.WebGLProgramParametersWithUniforms) {
  shader.uniforms.uCrownTime = ambienceUniforms.uTime;
  shader.vertexShader = 'uniform float uCrownTime;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
    #include <begin_vertex>
    #ifdef USE_INSTANCING
      float phase = dot(instanceMatrix[3].xz, vec2(.83, .56)) - uCrownTime * 1.6;
      float sway = .009 * sin(phase) + .004 * sin(phase * 2.1 + position.z * 5.);
      transformed.xz += vec2(.83, .56) * sway * smoothstep(.34,1.,position.y);
    #endif
  `);
}

function useForestMaterials(): Materials {
  const textures = useLoader(THREE.TextureLoader, texturePaths);
  const result = useMemo(() => {
    const materials = {} as Materials;
    speciesOrder.forEach((species, index) => {
      const bark = textures[index * 2], foliage = textures[index * 2 + 1];
      prepareColourMap(bark, true, 8);
      prepareColourMap(foliage, false, 8);
      const wood = new THREE.MeshStandardMaterial({
        map: bark, bumpMap: bark, bumpScale: .014, roughness: .96, metalness: 0,
        side: THREE.FrontSide, vertexColors: true,
      });
      const leaves = canopyMaterial();
      leaves.map = foliage;
      leaves.color.setRGB(.73, .81, .86);
      leaves.alphaTest = .32;
      // Light both faces as part of the crown, so every tilted spray doesn't
      // swap from sunlit to black when orbiting the camera.
      const reveal = leaves.onBeforeCompile;
      leaves.onBeforeCompile = (shader, renderer) => {
        reveal.call(leaves, shader, renderer);
        crownWind(shader);
        shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>',
          '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
      };
      leaves.customProgramCacheKey = () => 'leaf-sprays-v1';
      leaves.side = THREE.DoubleSide;
      leaves.vertexColors = true;
      leaves.depthWrite = true;
      leaves.transparent = false;
      leaves.roughness = .94;
      // A faint lift keeps needle mats from going black under the strong sun;
      // more than this flattened the crown shading into one even green.
      leaves.emissive.set('#354b32');
      leaves.emissiveIntensity = .05;
      leaves.needsUpdate = true;
      materials[species] = { wood, foliage: leaves };
    });
    return materials;
  }, [textures]);
  useEffect(() => () => {
    Object.values(result).forEach(({ wood, foliage }) => { wood.dispose(); foliage.dispose(); });
  }, [result]);
  return result;
}

// The shared geometry and material are constructor arguments, not children.
// Let R3F dispose the mesh itself to release the per-section instance buffers.
function InstanceGeometry({ trees, geometry, material, wood, casts }: {
  trees: TreePlacement[];
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  wood: boolean;
  /** Whether it casts the sun's shadow. */
  casts: boolean;
}) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const compact = useRef<ReturnType<typeof instanceWindow>>();
  useFrame(() => { compact.current?.(visibleGround.frustum); });
  useLayoutEffect(() => {
    if (!mesh.current) return;
    const dummy = new THREE.Object3D(), tint = new THREE.Color();
    trees.forEach((tree, i) => {
      // The botanical meshes are normalized to one unit tall; the width is
      // independent so a broad oak crown never looks like a tall conifer.
      mesh.current!.setMatrixAt(i, treeMatrix(tree, dummy));
      // Foliage varies a little in hue from tree to tree (yellower / bluer),
      // so a wood is not one flat green; bark only varies in brightness.
      mesh.current!.setColorAt(i, treeTint(tree, wood, tint));
    });
    mesh.current.instanceMatrix.needsUpdate = true;
    if (mesh.current.instanceColor) mesh.current.instanceColor.needsUpdate = true;
    // A previous pan may have compacted this same mesh. When equally sized
    // near/far groups exchange trees, rebuild from the whole group.
    mesh.current.count = trees.length;
    mesh.current.computeBoundingSphere();
    compact.current = trees.length >= 32 ? instanceWindow(mesh.current) : undefined;
  }, [trees, wood, geometry, material]);
  if (!trees.length) return null;
  return <instancedMesh ref={mesh} args={[geometry, material, trees.length]}
    castShadow={casts} receiveShadow frustumCulled raycast={() => null} />;
}

/**
 * Thirty triangles per tree for the shadow pass. Cutouts at the branch tips
 * break up the silhouette. The camera never sees the shadow geometry.
 */
const shadowLeaves = shadowOnlyMaterial.clone();
shadowLeaves.map = clusterMap;
shadowLeaves.alphaTest = .50;
shadowLeaves.side = THREE.DoubleSide;

function CrownShadows({ trees, geometry }: { trees: TreePlacement[]; geometry: THREE.BufferGeometry }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = mesh.current;
    if (!m) return;
    const dummy = new THREE.Object3D();
    trees.forEach((tree, i) => m.setMatrixAt(i, treeMatrix(tree, dummy)));
    m.instanceMatrix.needsUpdate = true;
    return drawInShadowPassOnly(m, trees.length);
  }, [trees]);
  if (!trees.length) return null;
  return <instancedMesh ref={mesh} args={[crownShadow(geometry), shadowLeaves, trees.length]}
    castShadow receiveShadow={false} frustumCulled raycast={() => null} />;
}

const middleMaterial = canopyMaterial();
const revealMiddle = middleMaterial.onBeforeCompile;
middleMaterial.onBeforeCompile = (shader, renderer) => {
  revealMiddle.call(middleMaterial, shader, renderer);
  crownWind(shader);
  // Avoid dark flat patches when the camera sees the back of a spray.
  // Keep the cutout around individual leaves for one more mip level.
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);')
    .replace('#include <map_fragment>', 'diffuseColor *= texture2D(map, vMapUv, -.72);');
};
middleMaterial.customProgramCacheKey = () => 'middle-crowns-wind';
middleMaterial.map = clusterMap;
middleMaterial.side = THREE.DoubleSide;
middleMaterial.alphaTest = .46;
middleMaterial.vertexColors = true;
middleMaterial.emissive.set('#324937');
middleMaterial.emissiveIntensity = .1;

function MeshBatch({ species, detail, variant, trees, materials, leafShadows }: {
  species: ForestSpecies;
  detail: ForestDetail;
  variant: number;
  trees: TreePlacement[];
  materials: TreeMaterials;
  leafShadows: boolean;
}) {
  const mesh = forestGeometry(species, variant, detail);
  if (!trees.length) return null;
  const near = detail === 'near';
  return <group name={`${species}-${detail}-mesh-${variant}`}>
    <InstanceGeometry geometry={mesh.wood} material={materials.wood} trees={trees} wood casts={near} />
    <InstanceGeometry geometry={mesh.leaves} material={materials.foliage} trees={trees} wood={false} casts={near && leafShadows} />
    {!near && leafShadows && <CrownShadows geometry={distCrown(species)} trees={trees} />}
  </group>;
}

function LoadedForest({ pine, broadleaf, highQuality }: {
  pine: TreePlacement[]; broadleaf: TreePlacement[]; highQuality: boolean;
}) {
  const materials = useForestMaterials();
  const { camera } = useThree();
  const groups = useMemo(() => distribute(pine, broadleaf), [pine, broadleaf]);
  // Zoomed far out the whole map's trees are drawn by one light layer (DistForest.tsx), and these meshes are
  // hidden. A section that comes into view then builds none of them until the trees are wanted again.
  const dist = useDistForest();
  const close = useCloseMode();
  const [wanted, setWanted] = useState(!dist);
  if (!dist && !wanted) setWanted(true);
  const [nearKeys, setNearKeys] = useState<string[]>([]);
  // Nearest few pines that use the 25k-triangle imported model (per section).
  const [importKeys, setImportKeys] = useState<string[]>([]);
  const pineKeys = useMemo(() => new Set(groups.pine.map(item => item.key)), [groups]);
  const checkTimer = useRef(.8), focus = useRef({ x: 0, z: 0 });
  const lastKeys = useRef('');
  useFrame((_, delta) => {
    if (dist || !close) return;
    checkTimer.current += Math.min(.1, delta);
    if (checkTimer.current < .45) return;
    checkTimer.current = 0;
    const selected: Array<{ key: string; distance: number }> = [];
    const { x, z } = viewFocus(camera, focus.current);
    if (camera.position.y - (camera.userData.focusY ?? 0) < (highQuality ? 18 : 12)) {
      speciesOrder.forEach(species => groups[species].forEach(({ tree, key }) => {
        const distance = Math.hypot(tree.x - x, tree.z - z);
        if (distance < (highQuality ? 9 : 6))
          selected.push({ key, distance });
      }));
    }
    // Detailed trees only right round the view centre; every section runs
    // this, so generous limits multiplied into hundreds of heavy trees.
    const nearest = selected.sort((a, b) => a.distance - b.distance).slice(0, highQuality ? 24 : 10);
    const next = nearest.map(item => item.key).sort();
    const imported = highQuality ? nearest.filter(item => item.distance < 7 && pineKeys.has(item.key)).slice(0, 4).map(item => item.key).sort() : [];
    const signature = next.join('/') + '|' + imported.join('/');
    if (signature !== lastKeys.current) { lastKeys.current = signature; setNearKeys(next); setImportKeys(imported); }
  });
  const batches = useMemo(() => {
    const nearSet = new Set(nearKeys);
    const results: Array<{ species: ForestSpecies; detail: ForestDetail; variant: number; trees: TreePlacement[] }> = [];
    for (const species of speciesOrder) {
      const far: TreePlacement[] = [], near: [TreePlacement[], TreePlacement[]] = [[], []];
      for (const { tree, key } of groups[species]) {
        if (close && nearSet.has(key)) near[tree.rank < .5 ? 0 : 1].push(tree);
        else far.push(tree);
      }
      results.push({ species, detail: 'far', variant: 0, trees: far });
      results.push({ species, detail: 'near', variant: 0, trees: near[0] });
      results.push({ species, detail: 'near', variant: 1, trees: near[1] });
    }
    return results;
  }, [groups, nearKeys, close]);
  const importSet = useMemo(() => new Set(importKeys), [importKeys]);
  const isImported = (tree: TreePlacement) => groups.pine.some(({ tree: t, key }) => t === tree && importSet.has(key));
  const nearPines = batches.filter(batch => batch.species === 'pine' && batch.detail === 'near')
    .map(batch => ({ ...batch, trees: batch.trees.filter(isImported) }));
  const naturalPines = nearPines.flatMap(batch => batch.trees);
  const pineFallback = <group name="imported-pine-fallback">
    {nearPines.filter(batch => batch.trees.length).map(batch =>
      <MeshBatch key={`pine-fallback-${batch.variant}`} {...batch} materials={materials.pine} leafShadows={highQuality} />)}
  </group>;
  // Near pines beyond the imported few use the procedural near mesh.
  const drawn = batches.map(batch => batch.species === 'pine' && batch.detail === 'near'
    ? { ...batch, trees: batch.trees.filter(tree => !isImported(tree)) } : batch);
  if (!wanted) return null;
  return <group name="botanical-3d-forest-with-branch-meshes" visible={!dist}>
    {/* Low-cost closed crowns let Standard keep contact with the ground
        without shadowing every leaf, even when the close meshes are shown. */}
    {!highQuality && pine.length > 0 && <CrownShadows geometry={distCrown('pine')} trees={pine} />}
    {!highQuality && broadleaf.length > 0 && <CrownShadows geometry={distCrown('oak')} trees={broadleaf} />}
    {drawn.filter(batch => batch.trees.length > 0)
      .map(batch => !close ?
        <group key={batch.species}>
          <InstanceGeometry geometry={middleTree(batch.species)} material={middleMaterial} trees={batch.trees} wood={false} casts={false} />
          {highQuality && <CrownShadows geometry={distCrown(batch.species)} trees={batch.trees} />}
        </group> :
        <MeshBatch key={`${batch.species}-${batch.detail}-${batch.variant}`}
          {...batch} materials={materials[batch.species]} leafShadows={highQuality} />)}
    {/* Only the nearest pines use the actual licensed 3D OBJ; the rest of the
        forest uses lighter branching 3D LODs, never full-tree billboards. */}
    {highQuality && naturalPines.length > 0
      ? <ImportedPines trees={naturalPines} materials={materials.pine} fallback={pineFallback} />
      : pineFallback}
  </group>;
}

/** No low-poly tree placeholders: foliage only appears once the real botanical textures load. */
export function VolumetricTrees(props: {
  pine: TreePlacement[]; broadleaf: TreePlacement[]; highQuality: boolean;
}) {
  return <Suspense fallback={<PendingScenery />}><LoadedForest {...props} /></Suspense>;
}
