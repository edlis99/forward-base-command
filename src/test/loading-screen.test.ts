import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

// The ground maps are real downloads: stand in for them, and for the images and models, so the preload can run.
vi.mock('../scene3d/groundTextures', () => ({
  GROUND_MAP_COUNT: 19,
  preloadGroundTextures: async (onEach?: () => void) => { for (let i = 0; i < 19; i++) onEach?.(); },
}));

describe('the loading screen', () => {
  it('shows at once from the page itself, before any script has run', () => {
    const html = read('index.html');
    const root = html.slice(html.indexOf('<div id="root">'), html.indexOf('<script type="module"'));
    expect(root).toContain('class="boot"');
    expect(root).toContain('FIELD COMMAND');
    // Plain CSS in the page: nothing to download first.
    expect(html).toContain('.boot {');
  });

  it('counts the first battle\'s files as they arrive, up to a hundred percent', async () => {
    const loaded: string[] = [];
    class FakeImage {
      onload: (() => void) | null = null; onerror: (() => void) | null = null;
      set src(path: string) { loaded.push(path); queueMicrotask(() => this.onload?.()); }
    }
    vi.stubGlobal('Image', FakeImage);
    vi.stubGlobal('fetch', vi.fn(async (path: string) => { loaded.push(path); return { ok: true, arrayBuffer: async () => new ArrayBuffer(0) }; }));
    const { preloadFirstBattleVisuals, preloadPercent } = await import('../scene3d/preloadVisuals');
    expect(preloadPercent()).toBe(0);
    const first = preloadFirstBattleVisuals();
    // Asked again, it is the same job (the menu starts it, the deploy button waits for it).
    expect(preloadFirstBattleVisuals()).toBe(first);
    await first;
    expect(preloadPercent()).toBe(100);
    // Every file the renderer needs for the first battle was asked for, and no unused ones.
    expect(loaded.some(p => p.endsWith('assets/nature/pine/pine.obj'))).toBe(true);
    expect(loaded.some(p => p.endsWith('assets/factions/union-rifleman.glb'))).toBe(true);
    expect(loaded.some(p => p.endsWith('assets/factions/field-heads.glb'))).toBe(true);
    expect(loaded.some(p => p.endsWith('trees/oak_leaves.png'))).toBe(true);
    expect(loaded.filter(p => /_foliage\.svg$/.test(p))).toEqual([]);
    vi.unstubAllGlobals();
  });

  it('is up from the click until the battlefield has drawn its first frames', () => {
    const ui = read('src/components/GameUI.tsx');
    // The files start arriving while the player is still in the menu.
    expect(ui).toMatch(/useEffect\(\(\) => \{\s*const id = setTimeout\(\(\) => \{ void preloadFirstBattleVisuals\(\); \}, \d+\);/);
    // The screen is painted before the long build begins, and stays until the scene says it is ready.
    expect(ui).toContain("setLoadStage('build');\n    await nextPaint();");
    expect(ui).toContain('onReady={sceneReady}');
    expect(ui.match(/<LoadingOverlay stage=\{loadStage\} \/>/g)?.length).toBe(3);
  });

  it('builds every shader before the first frame is drawn, and is never held by a browser that cannot say', () => {
    const scene = read('src/scene3d/Scene3D.tsx'), gate = read('src/scene3d/StartupGate.tsx');
    // The canvas starts with its loop off (the prop follows state: a prop left at "never" would stop the loop again).
    expect(scene).toContain("frameloop={started ? 'always' : 'never'}");
    expect(scene).toContain('<StartupGate onLinked={() => setStarted(true)} onReady={onReady} />');
    expect(gate).toContain('gl.compileAsync(scene, camera)');
    expect(gate).toMatch(/Promise\.race\(\[built, giveUp\]\)/);
    expect(gate).toContain('READY_AFTER_FRAMES');
  });
});
