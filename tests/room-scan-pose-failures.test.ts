import { createRoomScan } from '@par/xr-workspace';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

const reference = {} as XRReferenceSpace;
const point = (x: number, z: number) => ({ x, y: 0, z, w: 1 }) as DOMPointReadOnly;
const at = (x: number, y: number, z: number) => new THREE.Matrix4().makeTranslation(x, y, z);

function plane(label?: string): XRPlane {
  return {
    planeSpace: {} as XRSpace,
    orientation: 'horizontal',
    polygon: [point(-1, -1), point(1, -1), point(1, 1), point(-1, 1)],
    lastChangedTime: 1,
    semanticLabel: label,
  } as XRPlane;
}

const triangle = [0, 0, 0, 1, 0, 0, 0, 1, 0];

function mesh(vertices = triangle, time = 1): XRMesh {
  return {
    meshSpace: {} as XRSpace,
    vertices: new Float32Array(vertices),
    indices: new Uint32Array([0, 1, 2]),
    lastChangedTime: time,
  } as XRMesh;
}

interface FrameOptions {
  planes?: XRPlane[];
  meshes?: XRMesh[];
  poses?: Map<XRSpace, THREE.Matrix4>;
  /** Spaces whose pose read throws. */
  throwing?: readonly XRSpace[];
  enabledFeatures?: string[];
  /** The detected set whose read throws. */
  setThrows?: 'planes' | 'meshes';
}

function frame(options: FrameOptions): XRFrame {
  const source = {
    session: { enabledFeatures: options.enabledFeatures } as XRSession,
    detectedPlanes: options.planes && new Set(options.planes),
    detectedMeshes: options.meshes && new Set(options.meshes),
    getPose: vi.fn((space: XRSpace) => {
      if (options.throwing?.includes(space))
        throw new DOMException('not tracked', 'InvalidStateError');
      const matrix = options.poses?.get(space);
      return matrix
        ? ({ transform: { matrix: new Float32Array(matrix.elements) } } as XRPose)
        : undefined;
    }),
  } as unknown as XRFrame;
  if (options.setThrows)
    Object.defineProperty(
      source,
      options.setThrows === 'planes' ? 'detectedPlanes' : 'detectedMeshes',
      {
        get() {
          throw new DOMException('not allowed', 'SecurityError');
        },
      },
    );
  return source;
}

const tracked = (...spaces: XRSpace[]) =>
  new Map(spaces.map((space) => [space, at(0, 0, 0)] as [XRSpace, THREE.Matrix4]));

describe('room scan pose read failures', () => {
  it('reports a clean update as read with no failed pose', () => {
    const floor = plane('floor');
    const wall = mesh();
    const scan = createRoomScan();
    const result = scan.update(
      frame({
        planes: [floor],
        meshes: [wall],
        poses: tracked(floor.planeSpace, wall.meshSpace),
      }),
      reference,
    );
    expect(result).toEqual({ failedPoses: 0, planes: 'read', meshes: 'read' });
    expect(scan.surfaces.get(floor)?.poseFailed).toBe(false);
  });

  it('counts a throwing getPose and marks only the surface it belongs to', () => {
    const floor = plane('floor');
    const table = plane('table');
    const scan = createRoomScan();
    const result = scan.update(
      frame({
        planes: [floor, table],
        poses: tracked(floor.planeSpace),
        throwing: [table.planeSpace],
      }),
      reference,
    );
    expect(result.failedPoses).toBe(1);
    expect(result.planes).toBe('read');
    expect(scan.surfaces.get(floor)?.poseFailed).toBe(false);
    expect(scan.surfaces.get(floor)?.tracked).toBe(true);
    expect(scan.surfaces.get(table)?.poseFailed).toBe(true);
    expect(scan.surfaces.get(table)?.tracked).toBe(false);
  });

  it('tells a thrown pose from a missing one and clears the mark on the next update', () => {
    const floor = plane('floor');
    const scan = createRoomScan();
    expect(
      scan.update(frame({ planes: [floor], throwing: [floor.planeSpace] }), reference).failedPoses,
    ).toBe(1);
    const missing = scan.update(frame({ planes: [floor] }), reference);
    expect(missing.failedPoses).toBe(0);
    expect(scan.surfaces.get(floor)?.poseFailed).toBe(false);
    expect(scan.surfaces.get(floor)?.tracked).toBe(false);
    scan.update(frame({ planes: [floor], poses: tracked(floor.planeSpace) }), reference);
    expect(scan.surfaces.get(floor)?.tracked).toBe(true);
  });

  it('counts every thrown pose read in an update', () => {
    const a = plane();
    const b = plane();
    const c = mesh();
    const scan = createRoomScan();
    const result = scan.update(
      frame({
        planes: [a, b],
        meshes: [c],
        poses: tracked(b.planeSpace),
        throwing: [a.planeSpace, c.meshSpace],
      }),
      reference,
    );
    expect(result.failedPoses).toBe(2);
    expect(scan.surfaces.get(b)?.poseFailed).toBe(false);
    expect(scan.surfaces.get(c)?.poseFailed).toBe(true);
  });

  it('reports a set as skipped when its option is off or its feature is not enabled', () => {
    const floor = plane('floor');
    const scan = createRoomScan({ planes: false });
    expect(
      scan.update(
        frame({ planes: [floor], meshes: [], poses: tracked(floor.planeSpace) }),
        reference,
      ),
    ).toMatchObject({ planes: 'skipped', meshes: 'read' });
    expect(scan.surfaces.size).toBe(0);
    const features = createRoomScan();
    expect(
      features.update(
        frame({ planes: [floor], meshes: [], enabledFeatures: ['local'] }),
        reference,
      ),
    ).toMatchObject({ planes: 'skipped', meshes: 'skipped' });
  });

  it('reports a set as failed when reading the detected set throws', () => {
    const floor = plane('floor');
    const scan = createRoomScan();
    const source = frame({
      planes: [floor],
      meshes: [],
      poses: tracked(floor.planeSpace),
      setThrows: 'planes',
    });
    expect(scan.update(source, reference)).toEqual({
      failedPoses: 0,
      planes: 'failed',
      meshes: 'read',
    });
    expect(source.getPose).not.toHaveBeenCalled();
  });

  it('reuses one result object across updates and resets it on dispose', () => {
    const floor = plane('floor');
    const scan = createRoomScan();
    const first = scan.update(frame({ planes: [floor], throwing: [floor.planeSpace] }), reference);
    const second = scan.update(frame({ planes: [floor] }), reference);
    expect(second).toBe(first);
    scan.dispose();
    expect(first).toEqual({ failedPoses: 0, planes: 'skipped', meshes: 'skipped' });
  });
});

describe('room scan contracts', () => {
  it('keeps first-seen order with planes before meshes', () => {
    const a = plane();
    const b = plane();
    const m = mesh();
    const scan = createRoomScan();
    scan.update(frame({ planes: [b, a], poses: tracked(b.planeSpace, a.planeSpace) }), reference);
    scan.update(
      frame({
        planes: [a, b],
        meshes: [m],
        poses: tracked(a.planeSpace, b.planeSpace, m.meshSpace),
      }),
      reference,
    );
    expect([...scan.surfaces.keys()]).toEqual([b, a, m]);
  });

  it('keeps surface buffers until the mesh changes', () => {
    const m = mesh();
    const scan = createRoomScan();
    scan.update(frame({ meshes: [m], poses: tracked(m.meshSpace) }), reference);
    const surface = scan.surfaces.get(m);
    const vertices = surface?.vertices;
    const indices = surface?.indices;
    scan.update(frame({ meshes: [m], poses: tracked(m.meshSpace) }), reference);
    expect(scan.surfaces.get(m)).toBe(surface);
    expect(surface?.vertices).toBe(vertices);
    expect(surface?.indices).toBe(indices);
    const changed = m as unknown as { lastChangedTime: number };
    changed.lastChangedTime = 2;
    m.vertices.set([0, 0, 1, 1, 0, 1, 0, 1, 1]);
    scan.update(frame({ meshes: [m], poses: tracked(m.meshSpace) }), reference);
    expect(scan.surfaces.get(m)).toBe(surface);
    expect(surface?.vertices).not.toBe(vertices);
    expect([...(surface?.vertices ?? [])]).toEqual([0, 0, 1, 1, 0, 1, 0, 1, 1]);
    expect([...(surface?.indices ?? [])]).toEqual([0, 1, 2]);
  });
});
