import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { drawAsOverlay, overlayDrawOrder, viewpoints } from './helpers/widget-stack';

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
  createClockWidget,
  createStickyNoteWidget,
  createTimerWidget,
  type SpatialWidget,
  stackOrder,
} from '@par/xr-workspace';

type Stack = { make: () => SpatialWidget; parts: string[] };

// Each list is back to front. Parts a host draws as a label, such as buttons and readouts, are
// not listed: a host keeps those above the widget by their own order.
const STACKS: Record<string, Stack> = {
  clock: {
    make: () => createClockWidget('analog-clock'),
    parts: [
      'clock-body',
      'clock-face',
      'clock-markers',
      'clock-hour-hand',
      'clock-minute-hand',
      'clock-second-hand',
    ],
  },
  timer: {
    make: () => createTimerWidget(),
    parts: ['timer-body', 'timer-face', 'timer-display-plate', 'timer-flash'],
  },
  note: {
    make: () => createStickyNoteWidget(null, { id: 'a', text: 'a note' }),
    parts: ['sticky-note-body', 'sticky-note-face', 'sticky-note-strip'],
  },
};

const named = (root: THREE.Object3D, name: string): THREE.Mesh => {
  const object = root.getObjectByName(name);
  if (!(object as unknown as { isMesh?: boolean }).isMesh) throw new Error(`${name} missing`);
  return object as THREE.Mesh;
};

/** The listed parts back to front, by where each sits along the widget's own normal. */
function backToFront(widget: SpatialWidget, parts: string[]): string[] {
  widget.root.updateMatrixWorld(true);
  const inverse = widget.root.matrixWorld.clone().invert();
  return parts
    .map((name) => {
      const mesh = named(widget.root, name);
      if (mesh.geometry.boundingSphere === null) mesh.geometry.computeBoundingSphere();
      const depth = mesh.geometry.boundingSphere?.center
        .clone()
        .applyMatrix4(mesh.matrixWorld)
        .applyMatrix4(inverse).z;
      return { name, depth };
    })
    .sort((a, b) => (a.depth ?? 0) - (b.depth ?? 0))
    .map((part) => part.name);
}

describe.each(Object.entries(STACKS))('%s stacked parts', (_name, { make, parts }) => {
  it('draw back to front from every viewing direction without a depth test', () => {
    const widget = make();
    // A part shown only in some states, such as the timer's end flash, must layer when it shows.
    for (const name of parts) named(widget.root, name).visible = true;
    drawAsOverlay(widget.root);
    widget.root.position.set(0.55, 0.25, -1.6);
    widget.root.rotation.set(-0.3, 0, 0.1);
    widget.root.updateMatrixWorld(true);
    const expected = backToFront(widget, parts).join(' < ');
    const kept = new Set(parts);
    const wrong: string[] = [];
    for (const camera of viewpoints(widget.root)) {
      const order = overlayDrawOrder(widget.root, camera, (name) => kept.has(name)).join(' < ');
      if (order !== expected) wrong.push(order);
    }
    expect(wrong.slice(0, 3)).toEqual([]);
    expect(wrong).toHaveLength(0);
    widget.dispose();
  });

  it('keep every stacked part below the label and text layers a host draws above 0', () => {
    const widget = make();
    for (const name of parts) expect(named(widget.root, name).renderOrder, name).toBeLessThan(0);
    widget.dispose();
  });
});

describe('stackOrder', () => {
  it('numbers a stack back to front, all below the label and text layers', () => {
    expect([0, 1, 5].map(stackOrder)).toEqual([-6, -5, -1]);
  });

  it('refuses a depth it could not keep below zero', () => {
    expect(() => stackOrder(6)).toThrow(RangeError);
    expect(() => stackOrder(-1)).toThrow(RangeError);
  });
});
