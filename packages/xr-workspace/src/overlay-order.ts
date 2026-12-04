import type * as THREE from 'three';

export const OVERLAY_RENDER_ORDER = 1000;

/**
 * Draws everything under `root` after the rest of the scene, including objects added later.
 * Groups take `order` (three.js sorts their descendants by it first, keeping their own relative
 * orders); objects with no group between them and `root`, such as a label mesh passed as `root`,
 * are raised to at least `order`. Removed subtrees are forgotten. Returns a function that stops
 * tracking; orders already set are left as they are.
 */
export function keepAbove(root: THREE.Object3D, order = OVERLAY_RENDER_ORDER): () => void {
  const tracked = new Set<THREE.Object3D>();
  const onChildAdded = (event: { child: THREE.Object3D }): void => raise(event.child);
  const onChildRemoved = (event: { child: THREE.Object3D }): void => forget(event.child);
  const groupedBelowRoot = (node: THREE.Object3D): boolean => {
    for (let current: THREE.Object3D | null = node; current; current = current.parent) {
      if ((current as THREE.Group).isGroup) return true;
      if (current === root) return false;
    }
    return false;
  };
  const raise = (object: THREE.Object3D): void => {
    object.traverse((node) => {
      if ((node as THREE.Group).isGroup) node.renderOrder = order;
      else if (!groupedBelowRoot(node)) node.renderOrder = Math.max(node.renderOrder, order);
      if (tracked.has(node)) return;
      tracked.add(node);
      node.addEventListener('childadded', onChildAdded);
      node.addEventListener('childremoved', onChildRemoved);
    });
  };
  const unlisten = (node: THREE.Object3D): void => {
    node.removeEventListener('childadded', onChildAdded);
    node.removeEventListener('childremoved', onChildRemoved);
  };
  const forget = (object: THREE.Object3D): void => {
    object.traverse((node) => {
      if (!tracked.delete(node)) return;
      unlisten(node);
    });
  };
  raise(root);
  return () => {
    for (const node of tracked) unlisten(node);
    tracked.clear();
  };
}
