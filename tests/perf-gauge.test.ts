import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

vi.mock('troika-three-text', async (importOriginal) => {
  const actual = await importOriginal<typeof import('troika-three-text')>();
  return {
    ...actual,
    Text: class MockText extends THREE.Mesh {
      sync(callback?: () => void): void {
        callback?.();
      }
      dispose(): void {
        /* test double */
      }
    },
    configureTextBuilder: vi.fn(),
  };
});

import {
  countsAsFrame,
  createFrameTimeHistory,
  createPerfGaugeWidget,
  formatFps,
  formatPanes,
  formatWorstFrame,
  fpsTone,
  frameTone,
  PERF_HISTORY,
  PERF_TONE_COLORS,
  sparklineHeights,
} from '@par/xr-workspace';

describe('perf gauge math', () => {
  it('tones FPS against the XR target', () => {
    expect(fpsTone(72, 72)).toBe('good');
    expect(fpsTone(69, 72)).toBe('good');
    expect(fpsTone(68, 72)).toBe('warn');
    expect(fpsTone(54, 72)).toBe('warn');
    expect(fpsTone(53, 72)).toBe('bad');
    expect(fpsTone(86, 90)).toBe('good');
    expect(fpsTone(72, 90)).toBe('warn');
    expect(fpsTone(null, 72)).toBe('unknown');
    expect(fpsTone(Number.NaN, 72)).toBe('unknown');
    expect(fpsTone(60, 0)).toBe('unknown');
  });

  it('tones a single frame time against the frame budget', () => {
    expect(frameTone(1000 / 72, 72)).toBe('good');
    expect(frameTone(14.5, 72)).toBe('good');
    expect(frameTone(16.7, 72)).toBe('warn');
    expect(frameTone(18.5, 72)).toBe('warn');
    expect(frameTone(19, 72)).toBe('bad');
    expect(frameTone(0, 72)).toBe('unknown');
  });

  it('treats long or hidden intervals as pauses, not frames', () => {
    expect(countsAsFrame(16.7, false, false)).toBe(true);
    expect(countsAsFrame(1500, false, false)).toBe(true);
    expect(countsAsFrame(5000, false, false)).toBe(true);
    expect(countsAsFrame(5001, false, false)).toBe(false);
    expect(countsAsFrame(16.7, true, false)).toBe(false);
    expect(countsAsFrame(16.7, false, true)).toBe(false);
    expect(countsAsFrame(Number.NaN, false, false)).toBe(false);
  });

  it('formats the readouts', () => {
    expect(formatFps(71.6, 72)).toBe('72 / 72 fps');
    expect(formatFps(60, 90)).toBe('60 / 90 fps');
    expect(formatFps(null, 72)).toBe('-- / 72 fps');
    expect(formatFps(null, 0)).toBe('-- / -- fps');
    expect(formatWorstFrame(13.889)).toBe('worst (20 s) 13.9 ms');
    expect(formatWorstFrame(250.4)).toBe('worst (20 s) 250 ms');
    expect(formatWorstFrame(0)).toBe('worst (20 s) -- ms');
    expect(formatPanes(1)).toBe('1 pane shown');
    expect(formatPanes(6)).toBe('6 panes shown');
  });

  it('keeps the newest samples in a fixed ring and reports their max', () => {
    const history = createFrameTimeHistory(3);
    expect(history.count).toBe(0);
    expect(history.max()).toBe(0);
    history.push(10);
    history.push(30);
    expect([history.at(0), history.at(1)]).toEqual([10, 30]);
    history.push(20);
    history.push(15);
    expect(history.count).toBe(3);
    expect([history.at(0), history.at(1), history.at(2)]).toEqual([30, 20, 15]);
    expect(history.max()).toBe(30);
    history.push(5);
    expect(history.max()).toBe(20);
    history.push(Number.NaN);
    expect(history.at(2)).toBe(0);
    expect(history.at(5)).toBe(0);
    history.clear();
    expect(history.count).toBe(0);
    expect(history.max()).toBe(0);
  });

  it('scales sparkline heights so the frame budget sits at mid-height', () => {
    const history = createFrameTimeHistory(4);
    for (const ms of [1000 / 72, 0, 1000 / 36, 100]) history.push(ms);
    const out = new Float32Array(4);
    expect(sparklineHeights(history, 72, out)).toBe(4);
    expect(Array.from(out)).toEqual([0.5, 0, 1, 1].map(Math.fround));
    const short = new Float32Array(2);
    expect(sparklineHeights(history, 72, short)).toBe(2);
    expect(Array.from(short)).toEqual([1, 1]);
  });
});

describe('perf gauge widget', () => {
  const sample = { fps: 72, worstFrameMs: 18.25, shownPanes: 6, targetHz: 72 };
  const named = (root: THREE.Object3D, name: string): THREE.Object3D => {
    const object = root.getObjectByName(name);
    if (!object) throw new Error(`${name} missing`);
    return object;
  };

  it('shows FPS, the worst recent frame and visible panes from each sample', () => {
    const widget = createPerfGaugeWidget(null);
    expect(named(widget.root, 'perf-gauge-fps').userData.labelText).toBe('-- / -- fps');
    widget.setPerfSample?.(sample);
    expect(named(widget.root, 'perf-gauge-fps').userData.labelText).toBe('72 / 72 fps');
    expect(named(widget.root, 'perf-gauge-worst').userData.labelText).toBe('worst (20 s) 18.3 ms');
    expect(named(widget.root, 'perf-gauge-panes').userData.labelText).toBe('6 panes shown');
    expect(named(widget.root, 'perf-gauge-warning').visible).toBe(false);
    const dot = named(widget.root, 'perf-gauge-tone') as THREE.Mesh<
      THREE.BufferGeometry,
      THREE.MeshBasicMaterial
    >;
    expect(dot.material.color.getHex()).toBe(PERF_TONE_COLORS.good);
    // The worst readout spans the history window, not just the latest sample.
    widget.setPerfSample?.({ ...sample, fps: 50, worstFrameMs: 9 });
    expect(named(widget.root, 'perf-gauge-worst').userData.labelText).toBe('worst (20 s) 18.3 ms');
    expect(dot.material.color.getHex()).toBe(PERF_TONE_COLORS.bad);
    // Below target the status is also a shape: the dot gives way to a warning triangle.
    expect(dot.visible).toBe(false);
    expect(named(widget.root, 'perf-gauge-warning').visible).toBe(true);
    widget.resetPerf?.();
    expect(named(widget.root, 'perf-gauge-worst').userData.labelText).toBe('worst (20 s) -- ms');
    widget.setPerfSample?.({ ...sample, worstFrameMs: 9 });
    expect(named(widget.root, 'perf-gauge-worst').userData.labelText).toBe('worst (20 s) 9.0 ms');
    widget.dispose();
  });

  it('updates the sparkline in place without reallocating its buffer', () => {
    const widget = createPerfGaugeWidget(null);
    const spark = named(widget.root, 'perf-gauge-sparkline') as THREE.Mesh;
    const position = spark.geometry.getAttribute('position') as THREE.BufferAttribute;
    const array = position.array;
    expect(spark.geometry.drawRange.count).toBe(0);
    widget.setPerfSample?.(sample);
    widget.setPerfSample?.(sample);
    expect(spark.geometry.drawRange).toMatchObject({ start: (PERF_HISTORY - 2) * 6, count: 12 });
    for (let index = 0; index < PERF_HISTORY + 5; index += 1) widget.setPerfSample?.(sample);
    expect(spark.geometry.drawRange).toMatchObject({ start: 0, count: PERF_HISTORY * 6 });
    expect(position.array).toBe(array);
    widget.dispose();
  });

  it('tints each bar by its own frame time, not by the current FPS', () => {
    const widget = createPerfGaugeWidget(null);
    const spark = named(widget.root, 'perf-gauge-sparkline') as THREE.Mesh;
    const color = spark.geometry.getAttribute('color') as THREE.BufferAttribute;
    widget.setPerfSample?.({ ...sample, fps: 72, worstFrameMs: 40 });
    widget.setPerfSample?.({ ...sample, fps: 40, worstFrameMs: 12 });
    const bar = (fromRight: number) =>
      new THREE.Color().fromBufferAttribute(color, (PERF_HISTORY - fromRight) * 4).getHex();
    expect(bar(2)).toBe(PERF_TONE_COLORS.bad);
    expect(bar(1)).toBe(PERF_TONE_COLORS.good);
    widget.dispose();
  });

  it('does no work in the per-frame update and ignores samples after dispose', () => {
    const widget = createPerfGaugeWidget(null);
    const fps = named(widget.root, 'perf-gauge-fps');
    widget.update(Date.now());
    expect(fps.userData.labelText).toBe('-- / -- fps');
    widget.dispose();
    expect(() => widget.setPerfSample?.(sample)).not.toThrow();
    expect(widget.root.children).toHaveLength(0);
  });
});

describe('perf gauge stacked parts', () => {
  const isMesh = (object: THREE.Object3D): object is THREE.Mesh =>
    Boolean((object as unknown as { isMesh?: boolean }).isMesh);

  /**
   * The order three.js draws one group's transparent objects in: ascending renderOrder, then the
   * farthest bounding-sphere centre first, then scene order (`reversePainterSortStable`).
   */
  const overlayDrawOrder = (root: THREE.Object3D, camera: THREE.Camera): string[] => {
    const projScreen = new THREE.Matrix4().multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    const centre = new THREE.Vector3();
    const entries: { name: string; renderOrder: number; z: number; id: number }[] = [];
    root.traverse((object) => {
      if (!isMesh(object) || !object.name.startsWith('perf-gauge-')) return;
      if (!object.visible || !(object.material as THREE.Material).visible) return;
      if (object.geometry.boundingSphere === null) object.geometry.computeBoundingSphere();
      entries.push({
        name: object.name,
        renderOrder: object.renderOrder,
        z: centre
          .copy(object.geometry.boundingSphere?.center ?? centre)
          .applyMatrix4(object.matrixWorld)
          .applyMatrix4(projScreen).z,
        id: object.id,
      });
    });
    return entries
      .sort((a, b) => a.renderOrder - b.renderOrder || b.z - a.z || a.id - b.id)
      .map((entry) => entry.name);
  };

  /** A host that draws its spatial overlay without a depth test, labels and text above plain meshes. */
  const drawAsOverlay = (root: THREE.Object3D): void => {
    root.traverse((object) => {
      if (!isMesh(object)) return;
      if (object.userData.labelTextObject) object.renderOrder = Math.max(object.renderOrder, 1);
      const material = object.material as THREE.Material;
      material.depthTest = false;
      material.depthWrite = false;
      material.transparent = true;
    });
  };

  const orbitingEyes = (radius: number): THREE.PerspectiveCamera[] => {
    const cameras: THREE.PerspectiveCamera[] = [];
    for (let pitch = -85; pitch <= 85; pitch += 5) {
      for (let yaw = -85; yaw <= 85; yaw += 5) {
        const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
        const a = THREE.MathUtils.degToRad(pitch);
        const b = THREE.MathUtils.degToRad(yaw);
        camera.position.set(
          radius * Math.cos(a) * Math.sin(b),
          radius * Math.sin(a),
          radius * Math.cos(a) * Math.cos(b),
        );
        camera.lookAt(0, 0, 0);
        camera.updateMatrixWorld();
        cameras.push(camera);
      }
    }
    return cameras;
  };

  const stacked = [
    ['perf-gauge-face', 'perf-gauge-body'],
    ['perf-gauge-plot', 'perf-gauge-face'],
    ['perf-gauge-sparkline', 'perf-gauge-plot'],
    ['perf-gauge-budget', 'perf-gauge-sparkline'],
    ['perf-gauge-tone', 'perf-gauge-face'],
    ['perf-gauge-warning', 'perf-gauge-face'],
    ['perf-gauge-close', 'perf-gauge-face'],
  ] as const;

  const misplaced = (order: string[]): string[] =>
    stacked
      .filter(([upper, lower]) => {
        const above = order.indexOf(upper);
        const below = order.indexOf(lower);
        return above !== -1 && below !== -1 && above < below;
      })
      .map(([upper, lower]) => `${upper} drawn before ${lower}`);

  it('layers its parts back to front from every viewing direction without a depth test', () => {
    const widget = createPerfGaugeWidget(null);
    widget.setPerfSample({ fps: 40, worstFrameMs: 30, shownPanes: 6, targetHz: 72 });
    drawAsOverlay(widget.root);
    widget.root.updateMatrixWorld(true);
    const failures: string[] = [];
    for (const radius of [0.6, 1.5, 4]) {
      for (const camera of orbitingEyes(radius)) {
        const order = overlayDrawOrder(widget.root, camera);
        const wrong = misplaced(order);
        if (wrong.length) {
          const { x, y, z } = camera.position;
          failures.push(
            `eye at (${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}): ${wrong.join(', ')}`,
          );
        }
      }
    }
    expect(failures.slice(0, 5)).toEqual([]);
    expect(failures).toHaveLength(0);
    widget.dispose();
  });

  it('keeps that order for a tilted widget seen off to the side of the view', () => {
    const widget = createPerfGaugeWidget(null);
    drawAsOverlay(widget.root);
    widget.root.position.set(0.55, 0.25, -1.6);
    widget.root.rotation.set(-0.3, 0, 0.1);
    widget.root.updateMatrixWorld(true);
    const failures: string[] = [];
    for (const dx of [-1.5, -0.75, 0, 0.75, 1.5]) {
      for (const dy of [-1.5, -0.75, -0.25, 0, 0.25, 0.75, 1.5]) {
        const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
        camera.position.set(dx, dy, 0);
        camera.lookAt(dx, dy, -1);
        camera.updateMatrixWorld();
        const wrong = misplaced(overlayDrawOrder(widget.root, camera));
        if (wrong.length) failures.push(`eye at (${dx}, ${dy}, 0): ${wrong.join(', ')}`);
      }
    }
    expect(failures.slice(0, 5)).toEqual([]);
    expect(failures).toHaveLength(0);
    widget.dispose();
  });
});
