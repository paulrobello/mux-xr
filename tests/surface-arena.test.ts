import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { RoomSurface, SurfaceKind } from '../packages/xr-workspace/src/room-scan';
import {
  type ArenaClimbEdge,
  type ArenaSurfaceSpec,
  createVirtualArenaSurface,
  extractArenaSurface,
} from '../packages/xr-workspace/src/surface-arena';

function makePlaneSurface(options: {
  kind?: SurfaceKind;
  tracked?: boolean;
  matrix?: THREE.Matrix4;
  polygon?: Array<{ x: number; z: number }>;
}): RoomSurface {
  return {
    source: {} as XRPlane,
    type: 'plane',
    kind: options.kind ?? 'table',
    label: options.kind ?? 'table',
    inferred: false,
    matrix: options.matrix ?? new THREE.Matrix4(),
    polygon: (options.polygon ?? []).map((p) => new THREE.Vector3(p.x, 0, p.z)),
    vertices: new Float32Array(0),
    indices: new Uint32Array(0),
    tracked: options.tracked ?? true,
    poseFailed: false,
    lastChangedTime: 1,
  };
}

function makeMeshSurface(options: {
  kind?: SurfaceKind;
  tracked?: boolean;
  matrix?: THREE.Matrix4;
  vertices: number[];
}): RoomSurface {
  return {
    source: {} as XRMesh,
    type: 'mesh',
    kind: options.kind ?? 'table',
    label: options.kind ?? 'table',
    inferred: false,
    matrix: options.matrix ?? new THREE.Matrix4(),
    polygon: [],
    vertices: new Float32Array(options.vertices),
    indices: new Uint32Array(0),
    tracked: options.tracked ?? true,
    poseFailed: false,
    lastChangedTime: 1,
  };
}

function rectPolygon(width: number, depth: number, offsetX = 0, offsetZ = 0) {
  const hw = width * 0.5;
  const hd = depth * 0.5;
  return [
    { x: offsetX - hw, z: offsetZ - hd },
    { x: offsetX + hw, z: offsetZ - hd },
    { x: offsetX + hw, z: offsetZ + hd },
    { x: offsetX - hw, z: offsetZ + hd },
  ];
}

function pointInPolygonXZ(
  polygon: ReadonlyArray<{ x: number; z: number }>,
  x: number,
  z: number,
): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

function assertAllNormalsOutward(spec: ArenaSurfaceSpec): void {
  expect(spec.climbEdges.length).toBeGreaterThan(0);
  const step = 0.05;
  for (let i = 0; i < spec.climbEdges.length; i++) {
    const edge: ArenaClimbEdge = spec.climbEdges[i];
    expect(edge.id).toBe(`edge-${i}`);
    expect(edge.start.y).toBe(0);
    expect(edge.end.y).toBe(0);
    expect(edge.outwardNormal.y).toBe(0);
    expect(edge.outwardNormal.length()).toBeCloseTo(1, 5);
    expect(edge.length).toBeCloseTo(edge.start.distanceTo(edge.end), 5);
    expect(edge.length).toBeGreaterThanOrEqual(0.15);
    expect(edge.dropHeight).toBeCloseTo(spec.elevationAboveFloor, 5);

    const tangent = new THREE.Vector3().subVectors(edge.end, edge.start).normalize();
    expect(Math.abs(tangent.dot(edge.outwardNormal))).toBeLessThan(1e-5);

    const midX = (edge.start.x + edge.end.x) * 0.5;
    const midZ = (edge.start.z + edge.end.z) * 0.5;
    const outsideX = midX + edge.outwardNormal.x * step;
    const outsideZ = midZ + edge.outwardNormal.z * step;
    const insideX = midX - edge.outwardNormal.x * step;
    const insideZ = midZ - edge.outwardNormal.z * step;

    expect(pointInPolygonXZ(spec.polygonXZ, outsideX, outsideZ)).toBe(false);
    expect(pointInPolygonXZ(spec.polygonXZ, insideX, insideZ)).toBe(true);
  }
}

describe('extractArenaSurface', () => {
  it('extracts an elevated rectangular table with 4 outward climb edges', () => {
    const table = makePlaneSurface({
      kind: 'table',
      matrix: new THREE.Matrix4().makeTranslation(0.2, 0.78, -0.5),
      polygon: rectPolygon(1.2, 0.8),
    });

    const spec = extractArenaSurface(table, 0);
    expect(spec).not.toBeNull();
    if (!spec) return;

    expect(spec.surfaceKind).toBe('table');
    expect(spec.width).toBeCloseTo(1.2, 5);
    expect(spec.depth).toBeCloseTo(0.8, 5);
    expect(spec.elevated).toBe(true);
    expect(spec.elevationAboveFloor).toBeCloseTo(0.78, 5);
    expect(spec.polygonXZ).toHaveLength(4);
    expect(spec.climbEdges).toHaveLength(4);
    assertAllNormalsOutward(spec);
  });

  it('computes strictly outward climb-edge normals for non-convex L-shaped tables in both CW and CCW windings', () => {
    // L-shape in XZ: 1.6 m wide x 1.4 m deep, notch cut out at (+X, -Z)
    const lShape = [
      { x: -0.8, z: -0.7 },
      { x: -0.1, z: -0.7 },
      { x: -0.1, z: 0.0 },
      { x: 0.8, z: 0.0 },
      { x: 0.8, z: 0.7 },
      { x: -0.8, z: 0.7 },
    ];
    const reversed = lShape.slice().reverse();

    for (const winding of [lShape, reversed]) {
      const table = makePlaneSurface({
        kind: 'table',
        matrix: new THREE.Matrix4().makeTranslation(0, 0.8, 0),
        polygon: winding,
      });

      const spec = extractArenaSurface(table, 0);
      expect(spec).not.toBeNull();
      if (!spec) return;

      expect(spec.surfaceKind).toBe('table');
      expect(spec.width).toBeCloseTo(1.6, 5);
      expect(spec.depth).toBeCloseTo(1.4, 5);
      expect(spec.elevated).toBe(true);
      expect(spec.climbEdges).toHaveLength(6);
      assertAllNormalsOutward(spec);
    }
  });

  it('maps floor planes to floor kind with no climb edges and clamps large floors to maxWidth/maxDepth', () => {
    const floor = makePlaneSurface({
      kind: 'floor',
      matrix: new THREE.Matrix4().makeTranslation(0, 0, 0),
      polygon: rectPolygon(8.0, 6.0),
    });

    const spec = extractArenaSurface(floor, 0);
    expect(spec).not.toBeNull();
    if (!spec) return;

    expect(spec.surfaceKind).toBe('floor');
    expect(spec.elevated).toBe(false);
    expect(spec.elevationAboveFloor).toBe(0);
    expect(spec.climbEdges).toEqual([]);
    expect(spec.width).toBeCloseTo(2.4, 5);
    expect(spec.depth).toBeCloseTo(2.4, 5);
    expect(spec.polygonXZ).toHaveLength(4);
  });

  it('rejects shelves smaller than minWidth/minDepth and rejects wall or untracked surfaces', () => {
    const smallShelf = makePlaneSurface({
      kind: 'storage',
      matrix: new THREE.Matrix4().makeTranslation(0, 1.0, 0),
      polygon: rectPolygon(0.4, 0.3),
    });
    expect(extractArenaSurface(smallShelf, 0)).toBeNull();

    const wall = makePlaneSurface({
      kind: 'wall',
      matrix: new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, 1.2, -2),
      polygon: rectPolygon(2.0, 2.0),
    });
    expect(extractArenaSurface(wall, 0)).toBeNull();

    const upwardLabeledWall = makePlaneSurface({
      kind: 'wall',
      matrix: new THREE.Matrix4().makeTranslation(0, 0.8, 0),
      polygon: rectPolygon(1.2, 0.8),
    });
    expect(extractArenaSurface(upwardLabeledWall, 0)).toBeNull();

    const untrackedTable = makePlaneSurface({
      kind: 'table',
      tracked: false,
      matrix: new THREE.Matrix4().makeTranslation(0, 0.8, 0),
      polygon: rectPolygon(1.2, 0.8),
    });
    expect(extractArenaSurface(untrackedTable, 0)).toBeNull();
  });

  it('rejects non-upward surfaces and non-playable kinds while mapping playable furniture to table', () => {
    const tilted = new THREE.Matrix4().makeRotationX(Math.acos(0.84)).setPosition(0, 0.75, 0);
    expect(
      extractArenaSurface(
        makePlaneSurface({ kind: 'table', matrix: tilted, polygon: rectPolygon(1.2, 0.8) }),
        0,
      ),
    ).toBeNull();

    for (const badKind of ['ceiling', 'door', 'window', 'screen', 'global-mesh'] as const) {
      const surface = makePlaneSurface({
        kind: badKind,
        matrix: new THREE.Matrix4().makeTranslation(0, 0.8, 0),
        polygon: rectPolygon(1.2, 0.8),
      });
      expect(extractArenaSurface(surface, 0)).toBeNull();
    }

    for (const goodKind of ['storage', 'bed', 'couch', 'other'] as const) {
      const surface = makePlaneSurface({
        kind: goodKind,
        matrix: new THREE.Matrix4().makeTranslation(0, 0.6, 0),
        polygon: rectPolygon(1.2, 0.8),
      });
      const spec = extractArenaSurface(surface, 0);
      expect(spec?.surfaceKind).toBe('table');
      expect(spec?.elevated).toBe(true);
    }
  });

  it('computes 2D XZ convex hull for mesh surfaces using Andrews monotone chain', () => {
    // 3D table box + interior point at (0, 0, 0) + lower leg points
    const vertices = [
      -0.6,
      0.0,
      -0.45,
      0.6,
      0.0,
      -0.45,
      0.6,
      0.0,
      0.45,
      -0.6,
      0.0,
      0.45,
      0.0,
      0.0,
      0.0, // interior vertex ignored by hull
      -0.5,
      -0.75,
      -0.35, // leg interior in XZ
      0.5,
      -0.75,
      0.35,
      0.0,
      0.0,
      -0.45, // collinear edge midpoint
    ];
    const meshTable = makeMeshSurface({
      kind: 'table',
      matrix: new THREE.Matrix4().makeTranslation(0, 0.75, 0),
      vertices,
    });

    const spec = extractArenaSurface(meshTable, 0);
    expect(spec).not.toBeNull();
    if (!spec) return;

    expect(spec.surfaceKind).toBe('table');
    expect(spec.width).toBeCloseTo(1.2, 5);
    expect(spec.depth).toBeCloseTo(0.9, 5);
    expect(spec.polygonXZ).toHaveLength(4);
    expect(spec.climbEdges).toHaveLength(4);
    assertAllNormalsOutward(spec);
  });

  it('cleans collinear and duplicate vertices and skips climb edges shorter than 0.15 m', () => {
    // Rectangle 1.2 x 0.8 with a small 0.05m corner chamfer, duplicate vertex, and collinear midpoint
    const polygon = [
      { x: -0.6, z: -0.4 },
      { x: -0.6, z: -0.4 }, // duplicate
      { x: 0.0, z: -0.4 }, // collinear midpoint
      { x: 0.56, z: -0.4 },
      { x: 0.6, z: -0.36 }, // chamfer edge length ~0.0566 m (< 0.15 m)
      { x: 0.6, z: 0.4 },
      { x: -0.6, z: 0.4 },
      { x: -0.6, z: -0.4 }, // repeated closing vertex
    ];
    const table = makePlaneSurface({
      kind: 'table',
      matrix: new THREE.Matrix4().makeTranslation(0, 0.75, 0),
      polygon,
    });

    const spec = extractArenaSurface(table, 0);
    expect(spec).not.toBeNull();
    if (!spec) return;

    // Duplicate + collinear + closing repeat removed -> 5 vertices remain (4 long edges + 1 chamfer)
    expect(spec.polygonXZ).toHaveLength(5);
    // Chamfer edge is skipped, remaining 4 edges receive sequential deterministic IDs
    expect(spec.climbEdges).toHaveLength(4);
    assertAllNormalsOutward(spec);
  });

  it('centers off-center polygons while keeping worldMatrix vertex alignment intact', () => {
    const yaw = Math.PI / 6;
    const rawMatrix = new THREE.Matrix4().makeRotationY(yaw).setPosition(1.5, 0.9, -2.0);
    const offsetPoly = rectPolygon(1.2, 0.8, 0.5, -0.3);
    const table = makePlaneSurface({
      kind: 'table',
      matrix: rawMatrix,
      polygon: offsetPoly,
    });

    const spec = extractArenaSurface(table, 0.1);
    expect(spec).not.toBeNull();
    if (!spec) return;

    expect(spec.elevationAboveFloor).toBeCloseTo(0.8, 5);
    expect(spec.elevated).toBe(true);

    // Polygon bounds should be centered at (0, 0)
    const xs = spec.polygonXZ.map((p) => p.x);
    const zs = spec.polygonXZ.map((p) => p.z);
    expect((Math.min(...xs) + Math.max(...xs)) * 0.5).toBeCloseTo(0, 6);
    expect((Math.min(...zs) + Math.max(...zs)) * 0.5).toBeCloseTo(0, 6);

    // Every world-space vertex must match original matrix * original vertex
    const expectedWorld = offsetPoly.map((p) =>
      new THREE.Vector3(p.x, 0, p.z).applyMatrix4(rawMatrix),
    );
    for (const p of spec.polygonXZ) {
      const worldP = new THREE.Vector3(p.x, 0, p.z).applyMatrix4(spec.worldMatrix);
      const minDist = Math.min(...expectedWorld.map((ew) => ew.distanceTo(worldP)));
      expect(minDist).toBeCloseTo(0, 5);
    }
  });

  it('handles null floorY and low tables at or below the elevation threshold', () => {
    const lowTable = makePlaneSurface({
      kind: 'table',
      matrix: new THREE.Matrix4().makeTranslation(0, 0.25, 0),
      polygon: rectPolygon(1.0, 0.8),
    });
    const spec = extractArenaSurface(lowTable, null);
    expect(spec).not.toBeNull();
    if (!spec) return;

    expect(spec.surfaceKind).toBe('table');
    expect(spec.elevationAboveFloor).toBeCloseTo(0.25, 5);
    expect(spec.elevated).toBe(false);
    expect(spec.climbEdges).toEqual([]);
  });

  it('clips oversized non-convex L-shaped tables cleanly without breaking outward normals', () => {
    const hugeL = [
      { x: -1.8, z: -1.5 },
      { x: 0.0, z: -1.5 },
      { x: 0.0, z: 0.0 },
      { x: 1.8, z: 0.0 },
      { x: 1.8, z: 1.5 },
      { x: -1.8, z: 1.5 },
    ];
    const table = makePlaneSurface({
      kind: 'table',
      matrix: new THREE.Matrix4().makeTranslation(0, 0.8, 0),
      polygon: hugeL,
    });
    const spec = extractArenaSurface(table, 0);
    expect(spec).not.toBeNull();
    if (!spec) return;

    expect(spec.width).toBeCloseTo(2.4, 5);
    expect(spec.depth).toBeCloseTo(2.4, 5);
    expect(spec.climbEdges).toHaveLength(6);
    assertAllNormalsOutward(spec);
  });
});

describe('createVirtualArenaSurface', () => {
  it('builds a rotated virtual table arena with centered polygon and 4 outward climb edges', () => {
    const origin = new THREE.Vector3(1.2, 0.82, -0.6);
    const yaw = Math.PI / 4;
    const spec = createVirtualArenaSurface(1.4, 1.0, 0.82, origin, yaw);

    expect(spec.surfaceKind).toBe('virtual');
    expect(spec.width).toBe(1.4);
    expect(spec.depth).toBe(1.0);
    expect(spec.elevated).toBe(true);
    expect(spec.elevationAboveFloor).toBeCloseTo(0.82, 5);
    expect(spec.polygonXZ).toEqual([
      { x: -0.7, z: -0.5 },
      { x: 0.7, z: -0.5 },
      { x: 0.7, z: 0.5 },
      { x: -0.7, z: 0.5 },
    ]);

    const expectedMatrix = new THREE.Matrix4()
      .makeTranslation(origin.x, origin.y, origin.z)
      .multiply(new THREE.Matrix4().makeRotationY(yaw));
    for (let i = 0; i < 16; i++) {
      expect(spec.worldMatrix.elements[i]).toBeCloseTo(expectedMatrix.elements[i], 6);
    }

    const localCorner = new THREE.Vector3(0.7, 0, 0);
    const worldCorner = localCorner.clone().applyMatrix4(spec.worldMatrix);
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    expect(worldCorner.x).toBeCloseTo(origin.x + 0.7 * cos, 6);
    expect(worldCorner.y).toBeCloseTo(origin.y, 6);
    expect(worldCorner.z).toBeCloseTo(origin.z - 0.7 * sin, 6);

    expect(spec.climbEdges).toHaveLength(4);
    assertAllNormalsOutward(spec);
  });

  it('omits climb edges when virtual arena elevation is at or below 0.25 m', () => {
    const origin = new THREE.Vector3(0, 0.25, 0);
    const spec = createVirtualArenaSurface(1.2, 0.9, 0.25, origin, 0);

    expect(spec.surfaceKind).toBe('virtual');
    expect(spec.elevated).toBe(false);
    expect(spec.elevationAboveFloor).toBe(0.25);
    expect(spec.climbEdges).toEqual([]);

    const belowZero = createVirtualArenaSurface(1.2, 0.9, -0.2, origin, 0);
    expect(belowZero.elevated).toBe(false);
    expect(belowZero.elevationAboveFloor).toBe(0);
    expect(belowZero.climbEdges).toEqual([]);
  });
});
