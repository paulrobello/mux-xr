import { keepAbove, OVERLAY_RENDER_ORDER } from '@par/xr-workspace';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

describe('keepAbove', () => {
  it('raises every nested group and leaves meshes alone', () => {
    const root = new THREE.Group();
    const inner = new THREE.Group();
    const mesh = new THREE.Mesh();
    inner.add(mesh);
    root.add(inner);
    keepAbove(root);
    expect(root.renderOrder).toBe(OVERLAY_RENDER_ORDER);
    expect(inner.renderOrder).toBe(OVERLAY_RENDER_ORDER);
    expect(mesh.renderOrder).toBe(0);
  });

  it('raises groups added later, at any depth', () => {
    const root = new THREE.Group();
    keepAbove(root);
    const later = new THREE.Group();
    root.add(later);
    const deeper = new THREE.Group();
    later.add(deeper);
    expect(later.renderOrder).toBe(OVERLAY_RENDER_ORDER);
    expect(deeper.renderOrder).toBe(OVERLAY_RENDER_ORDER);
  });

  it('keeps tracking a subtree that is removed and re-added', () => {
    const root = new THREE.Group();
    keepAbove(root);
    const row = new THREE.Group();
    root.add(row);
    root.remove(row);
    root.add(row);
    const child = new THREE.Group();
    row.add(child);
    expect(child.renderOrder).toBe(OVERLAY_RENDER_ORDER);
  });

  it('stops tracking additions after the disposer runs', () => {
    const root = new THREE.Group();
    const stop = keepAbove(root);
    stop();
    const later = new THREE.Group();
    root.add(later);
    expect(later.renderOrder).toBe(0);
  });

  it('uses a custom order', () => {
    const root = new THREE.Group();
    keepAbove(root, 42);
    const later = new THREE.Group();
    root.add(later);
    expect(root.renderOrder).toBe(42);
    expect(later.renderOrder).toBe(42);
  });

  it('raises a mesh root and its direct children, such as a scalable label', () => {
    const label = new THREE.Mesh();
    const text = new THREE.Mesh();
    label.add(text);
    keepAbove(label);
    expect(label.renderOrder).toBe(OVERLAY_RENDER_ORDER);
    expect(text.renderOrder).toBe(OVERLAY_RENDER_ORDER);
    const later = new THREE.Line();
    label.add(later);
    expect(later.renderOrder).toBe(OVERLAY_RENDER_ORDER);
  });

  it('keeps a higher order already set on an ungrouped object', () => {
    const root = new THREE.Mesh();
    const dot = new THREE.Mesh();
    dot.renderOrder = OVERLAY_RENDER_ORDER + 1;
    root.add(dot);
    keepAbove(root);
    expect(dot.renderOrder).toBe(OVERLAY_RENDER_ORDER + 1);
  });

  it('forgets removed subtrees so repeated remounts do not accumulate listeners', () => {
    const root = new THREE.Group();
    keepAbove(root);
    const listeners = (object: THREE.Object3D, type: string): number =>
      ((object as unknown as { _listeners?: Record<string, unknown[]> })._listeners?.[type] ?? [])
        .length;
    for (let index = 0; index < 5; index += 1) {
      const label = new THREE.Mesh();
      label.add(new THREE.Mesh());
      root.add(label);
      expect(listeners(label, 'childadded')).toBe(1);
      root.remove(label);
      expect(listeners(label, 'childadded')).toBe(0);
      expect(listeners(label, 'childremoved')).toBe(0);
      expect(listeners(label.children[0] as THREE.Object3D, 'childadded')).toBe(0);
    }
    expect(listeners(root, 'childadded')).toBe(1);
  });
});
