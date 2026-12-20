import type { WebGLProgramParametersWithUniforms } from 'three';
import type { Finish } from './streetBuildings';
import { METRE } from './worldScale';

export const surfaces = {
  timber: 'wood_siding', weathered: 'wood_weathered', brick: 'brick_red', plaster: 'concrete',
  clay: 'roof_clay', slate: 'roof_slate', metal: 'roof_corrugated',
} satisfies Record<Exclude<Finish, 'plain' | 'glass'>, string>;
export type Cladding = keyof typeof surfaces;
export const finishes = Object.keys(surfaces) as Cladding[];

// Physical metres per seamless tile. A brick course or a row of tiles
// stays the same size on a garden shed and on a whole terrace.
export const tileMetres: Record<Cladding, number> = {
  timber: 2.45, weathered: 2.85, brick: 3.2, plaster: 4.5, clay: 4.8, slate: 3.6, metal: 4.2,
};

export function metricBuildingUV(shader: WebGLProgramParametersWithUniforms, finish: Cladding, roof: boolean) {
  shader.uniforms.uRepeats = { value: 1 / (METRE * tileMetres[finish]) };
  // UVs follow the local face before the building is turned to the road.
  // Pitched roofs use the sloped run from eave to ridge, including hips.
  const extent = roof ? `
    vec2 span = abs(normal.x) > abs(normal.z) ? metres.zx : metres.xz;
    span.y = length(vec2(metres.y, span.y * .5));
    if (normal.y == 0.) span.y = metres.y;` : `
    vec2 span = abs(normal.y) > .9 ? metres.xz : (abs(normal.x) > abs(normal.z) ? metres.zy : metres.xy);`;
  shader.vertexShader = 'varying float vShelter;\nuniform float uRepeats;\n' + shader.vertexShader.replace('#include <uv_vertex>', `
    #include <uv_vertex>
    vec3 metres = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)) * uRepeats;
    ${extent}
    // Eaves cast a narrow line of shade. Damp, weathered wall bases
    // and slightly darker roof edges give the facade a sense of depth.
    vShelter = ${roof ? 'mix(.83, 1., uv.y)' : 'mix(.74, 1., uv.y) + .08 * abs(normal.y)'};
    vec2 repeatUV = uv * span;
    vMapUv = repeatUV;
    vNormalMapUv = repeatUV;
  `);
  shader.fragmentShader = 'varying float vShelter;\n' + shader.fragmentShader.replace('#include <map_fragment>', `
    #include <map_fragment>
    diffuseColor.rgb *= vShelter;
  `);
}

/** The whole district shares one opaque glazing batch. Vary the drawn
 * blinds per room, fading the fine detail below a few pixels per pane. */
export function windowGlass(shader: WebGLProgramParametersWithUniforms) {
  const declaration = 'varying vec3 vPane;\n';
  shader.vertexShader = declaration + shader.vertexShader.replace('#include <uv_vertex>', `
    #include <uv_vertex>
    vec3 address = instanceMatrix[3].xyz;
    vPane = vec3(uv, fract(dot(address, vec3(17.37, 2.85, 23.71))));
  `);
  shader.fragmentShader = declaration + shader.fragmentShader.replace('#include <color_fragment>', `
    #include <color_fragment>
    vec2 pane = vPane.xy;
    float detail = 1. - smoothstep(.10,.29, fwidth(pane.y));
    float blind = step(.67, vPane.z) * smoothstep(.39,.46, pane.y + (vPane.z - .91));
    float jamb = smoothstep(.0,.08,min(pane.x,1.-pane.x));
    float light = mix(.62,1.31, pane.y);
    vec3 room = mix(diffuseColor.rgb, vec3(.34,.32,.26), blind * detail);
    diffuseColor.rgb = room * light * mix(1.,.58+.42*jamb,detail);
  `).replace('#include <emissivemap_fragment>', `
    #include <emissivemap_fragment>
    float rim = 1. - clamp(dot(normalize(vViewPosition),normal),0.,1.);
    totalEmissiveRadiance += vec3(.075,.124,.172) * (.13 + rim*rim) * (.42 + vPane.y);
  `);
}
