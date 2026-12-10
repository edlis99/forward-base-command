/**
 * The sun on the water.
 *
 * The lakes' clearcoat reflects the sun in a very narrow lobe, and with the view turned towards the sun the far
 * half of a lake, or a whole stream, went flat white, like ice, with the ripples only a few greys in it. A real
 * lake does glitter, but its dull water is dark and the glitter is a sparkle on it, so the brightest light is
 * rolled off towards a pale silver instead of clipping: light below the knee is not touched, above it the light
 * bends over smoothly towards the ceiling and never passes it. (The ripples still show in the silver.)
 */

/** Light below this (the brightest of red, green and blue, before tone mapping) is left alone: that is all of the dull water. */
export const GLARE_KNEE = 0.3;
/** What the brightest light tends to, however strong the sun on the water: after tone mapping about 205 of 255, silver and not white. */
export const GLARE_CEILING = 0.62;

/** The roll-off the shader applies, as a plain function: the same curve, for the test and for anyone who wants the number. */
export function glareLimit(light: number): number {
  if (light <= GLARE_KNEE) return light;
  const room = GLARE_CEILING - GLARE_KNEE;
  return GLARE_KNEE + room * (1 - Math.exp(-(light - GLARE_KNEE) / room));
}

/** The fragment shader code that does it, for just before the colour is written. It scales red, green and blue together, so the hue stays. */
export function glareShader(): string {
  const f = (n: number) => n.toFixed(3);
  return `
        float lakeTop = max(outgoingLight.r, max(outgoingLight.g, outgoingLight.b));
        if (lakeTop > ${f(GLARE_KNEE)}) {
          outgoingLight *= (${f(GLARE_KNEE)} + ${f(GLARE_CEILING - GLARE_KNEE)} * (1.0 - exp(-(lakeTop - ${f(GLARE_KNEE)}) / ${f(GLARE_CEILING - GLARE_KNEE)}))) / lakeTop;
        }
        `;
}
