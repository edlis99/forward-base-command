import { Box3, Camera, Frustum, Matrix4, Vector3 } from 'three';
import { MAP_SECTIONS, type MapSection } from './mapSections';

function bounds(section: MapSection, pad: number) {
  const { x, y, width, height } = section;
  return new Box3(new Vector3(x - pad, -5, y - pad), new Vector3(x + width + pad, 7, y + height + pad));
}
const ground = MAP_SECTIONS.map(s => bounds(s, 0));
const preload = MAP_SECTIONS.map(s => bounds(s, 8));

/** Per battle. The camera requests its next view before exposing the new ground.
 * A request is only fulfilled when the matching sections commit in the scene. */
export class TerrainStream {
  ready: ReadonlySet<MapSection> = new Set();
  readonly requested = new Matrix4();
  private view = new Matrix4();
  private frustum = new Frustum();

  sections() {
    this.frustum.setFromProjectionMatrix(this.requested);
    return MAP_SECTIONS.filter((_, i) => this.frustum.intersectsBox(preload[i]));
  }

  private covered(matrix: Matrix4) {
    this.frustum.setFromProjectionMatrix(matrix);
    for (let i = 0; i < MAP_SECTIONS.length; i++) {
      if (!this.ready.has(MAP_SECTIONS[i]) && this.frustum.intersectsBox(ground[i])) return false;
    }
    return true;
  }

  /** Keep normal wheel easing within the preloaded strip. On a large scroll,
   * walk only to its edge while React prepares the next strip. The requested
   * view must stay ahead even if the displayed camera has to stand still. */
  position(camera: Camera, before: number, desired: number, place: (distance: number, progress: number) => void, tilting = false) {
    // Limit a single jump's work to roughly one new ring of tiles.
    const next = this.ready.size === MAP_SECTIONS.length ? desired : Math.min(desired, before + 24);
    place(next, 1);
    this.requested.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if ((!tilting && next <= before) || this.covered(this.requested)) return next;
    // A lens change can also reveal ground at a fixed distance. Advance
    // both parts of the move together up to the last fully loaded view.
    const distance = (t: number) => before + (next - before) * t;
    let low = 0, high = 1;
    for (let i = 0; i < 6; i++) {
      const mid = (low + high) / 2;
      place(distance(mid), mid);
      if (this.covered(this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))) low = mid;
      else high = mid;
    }
    place(distance(low), low);
    return distance(low);
  }
}
