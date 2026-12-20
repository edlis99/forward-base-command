import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BoxGeometry, Color, Frustum, InstancedMesh, Matrix4, MeshBasicMaterial,
  OrthographicCamera, Texture, TextureLoader,
} from 'three';
import { instanceWindow } from '../scene3d/instanceWindow';
import { GROUND_MAP_COUNT, preloadGroundTextures } from '../scene3d/groundTextures';
import { finishes, surfaces } from '../scene3d/buildingMaterials';

describe('settlement rendering', () => {
  it('keeps colours paired with visible instances across pans, detail changes and a return trip', () => {
    const mesh = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial(), 3);
    [5, 65, 6].forEach((x, i) => {
      mesh.setMatrixAt(i, new Matrix4().makeTranslation(x, 0, 0));
      mesh.setColorAt(i, new Color(['red', 'green', 'blue'][i]));
    });
    const camera = new OrthographicCamera(-8, 8, 8, -8, .1, 100);
    const refresh = instanceWindow(mesh);
    const visible = (x: number, limit = 3) => {
      camera.position.set(x, 0, 10);
      camera.updateMatrixWorld();
      refresh(new Frustum().setFromProjectionMatrix(
        new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)), limit);
      return Array.from({ length: mesh.count }, (_, i) => {
        const m = new Matrix4(), color = new Color();
        mesh.getMatrixAt(i, m);
        mesh.getColorAt(i, color);
        return [m.elements[12], color.getHexString()];
      });
    };
    const original = [[5, 'ff0000'], [6, '0000ff']];
    expect(visible(5)).toEqual(original);
    const version = mesh.instanceMatrix.version;
    expect(visible(5.1)).toEqual(original);
    expect(mesh.instanceMatrix.version).toBe(version);
    expect(visible(65)).toEqual([[65, '008000']]);
    expect(visible(5, 0)).toEqual([]);
    expect(visible(5, 2)).toEqual([original[0]]);
    expect(visible(5)).toEqual(original);
  });

  it('requests each sampled map once and ships all the matching surface files', async () => {
    const requests: string[] = [];
    const loader = vi.spyOn(TextureLoader.prototype, 'load').mockImplementation((path, onLoad) => {
      const texture = new Texture();
      requests.push(path.slice(path.indexOf('assets/')));
      queueMicrotask(() => onLoad?.(texture));
      return texture;
    });
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue({ fillRect() {} } as unknown as CanvasRenderingContext2D);
    try {
      const progress = vi.fn();
      await preloadGroundTextures(progress);
      await preloadGroundTextures();
      expect(progress).toHaveBeenCalledTimes(GROUND_MAP_COUNT);
      expect(requests).toHaveLength(GROUND_MAP_COUNT);
      expect(new Set(requests).size).toBe(GROUND_MAP_COUNT);
      expect(requests.filter(p => p.endsWith('/roughness.jpg'))).toEqual(['assets/textures/dirt/roughness.jpg']);
      expect(requests).toEqual(expect.arrayContaining([
        'assets/textures/paving.jpg', 'assets/textures/verge.jpg',
        ...finishes.map(key => 'assets/buildings/' + surfaces[key] + '_normal.jpg'),
      ]));
      for (const file of requests) {
        expect(readFileSync(join(process.cwd(), 'public', file)).readUInt16BE(0), file).toBe(0xffd8);
      }
    } finally {
      loader.mockRestore();
      canvas.mockRestore();
    }
  });
});
