import * as THREE from 'three';
import type { RoomSurface } from './room-scan';

export interface ArenaClimbEdge {
  readonly id: string;
  readonly start: THREE.Vector3; // surface-local XZ, Y=0
  readonly end: THREE.Vector3;
  readonly outwardNormal: THREE.Vector3; // points off table edge
  readonly length: number;
  readonly dropHeight: number; // metres to floorY
}

export interface ArenaSurfaceSpec {
  readonly surfaceKind: 'table' | 'floor' | 'virtual';
  readonly worldMatrix: THREE.Matrix4;
  readonly width: number;
  readonly depth: number;
  readonly polygonXZ: ReadonlyArray<{ x: number; z: number }>;
  readonly elevated: boolean; // true when elevationAboveFloor > 0.25 m
  readonly elevationAboveFloor: number;
  readonly climbEdges: ReadonlyArray<ArenaClimbEdge>;
}

export interface ExtractArenaOptions {
  minWidth?: number; // default 0.65 m
  minDepth?: number; // default 0.55 m
  maxWidth?: number; // default 2.4 m
  maxDepth?: number; // default 2.4 m
  elevatedThresholdMeters?: number; // default 0.25 m
}

interface PointXZ {
  readonly x: number;
  readonly z: number;
}

interface PolygonBounds {
  readonly width: number;
  readonly depth: number;
  readonly centerX: number;
  readonly centerZ: number;
}

const DEFAULT_MIN_WIDTH = 0.65;
const DEFAULT_MIN_DEPTH = 0.55;
const DEFAULT_MAX_WIDTH = 2.4;
const DEFAULT_MAX_DEPTH = 2.4;
const DEFAULT_ELEVATED_THRESHOLD_METERS = 0.25;
const MIN_WORLD_NORMAL_Y = 0.85;
const VERTEX_EPSILON = 1e-4;
const CENTER_EPSILON = 1e-7;
const AREA_EPSILON = 1e-6;
const MIN_CLIMB_EDGE_LENGTH = 0.15;

const PLAYABLE_KINDS: ReadonlySet<RoomSurface['kind']> = new Set([
  'table',
  'floor',
  'storage',
  'bed',
  'couch',
  'other',
]);

function cleanPolygonXZ(raw: readonly PointXZ[]): PointXZ[] {
  if (raw.length < 3) return [];
  const pts: PointXZ[] = [];
  for (const p of raw) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
    const prev = pts[pts.length - 1];
    if (prev && Math.hypot(p.x - prev.x, p.z - prev.z) < VERTEX_EPSILON) continue;
    pts.push({ x: p.x, z: p.z });
  }
  while (
    pts.length > 1 &&
    Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].z - pts[0].z) < VERTEX_EPSILON
  ) {
    pts.pop();
  }
  if (pts.length < 3) return [];

  let changed = true;
  while (changed && pts.length >= 3) {
    changed = false;
    for (let i = 0; i < pts.length; i++) {
      if (pts.length < 3) break;
      const prev = pts[(i - 1 + pts.length) % pts.length];
      const curr = pts[i];
      const next = pts[(i + 1) % pts.length];
      const dx1 = curr.x - prev.x;
      const dz1 = curr.z - prev.z;
      const dx2 = next.x - curr.x;
      const dz2 = next.z - curr.z;
      const len1 = Math.hypot(dx1, dz1);
      const len2 = Math.hypot(dx2, dz2);
      if (len1 < VERTEX_EPSILON) {
        pts.splice(i, 1);
        changed = true;
        break;
      }
      const ux = next.x - prev.x;
      const uz = next.z - prev.z;
      const uLen = Math.hypot(ux, uz);
      if (uLen < VERTEX_EPSILON) {
        pts.splice(i, 1);
        changed = true;
        break;
      }
      if (len2 >= VERTEX_EPSILON) {
        const perp = Math.abs(dx1 * uz - dz1 * ux) / uLen;
        const dot = dx1 * dx2 + dz1 * dz2;
        if (dot > 0 && perp < VERTEX_EPSILON) {
          pts.splice(i, 1);
          changed = true;
          break;
        }
      }
    }
  }
  return pts.length >= 3 ? pts : [];
}

function crossXZ(o: PointXZ, a: PointXZ, b: PointXZ): number {
  return (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
}

/** 2D convex hull in surface-local XZ using Andrew's monotone chain. */
function convexHullXZ(vertices: Float32Array): PointXZ[] {
  const raw: PointXZ[] = [];
  for (let i = 0; i + 2 < vertices.length; i += 3) {
    const x = vertices[i];
    const z = vertices[i + 2];
    if (Number.isFinite(x) && Number.isFinite(z)) raw.push({ x, z });
  }
  if (raw.length < 3) return [];
  raw.sort((a, b) => (a.x !== b.x ? a.x - b.x : a.z - b.z));

  const unique: PointXZ[] = [];
  for (const p of raw) {
    const prev = unique[unique.length - 1];
    if (prev && Math.hypot(p.x - prev.x, p.z - prev.z) < VERTEX_EPSILON) continue;
    unique.push(p);
  }
  if (unique.length < 3) return [];

  const lower: PointXZ[] = [];
  for (const p of unique) {
    while (lower.length >= 2 && crossXZ(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: PointXZ[] = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const p = unique[i];
    while (upper.length >= 2 && crossXZ(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return cleanPolygonXZ(lower.concat(upper));
}

function extractRawPolygonXZ(surface: RoomSurface): PointXZ[] {
  if (surface.type === 'plane') {
    if (surface.polygon.length < 3) return [];
    return cleanPolygonXZ(surface.polygon.map((p) => ({ x: p.x, z: p.z })));
  }
  if (surface.vertices.length < 9) return [];
  return convexHullXZ(surface.vertices);
}

function computeBounds(poly: readonly PointXZ[]): PolygonBounds {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of poly) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  return {
    width: maxX - minX,
    depth: maxZ - minZ,
    centerX: (minX + maxX) * 0.5,
    centerZ: (minZ + maxZ) * 0.5,
  };
}

function clipHalfPlane(
  poly: readonly PointXZ[],
  inside: (p: PointXZ) => boolean,
  intersect: (a: PointXZ, b: PointXZ) => PointXZ,
): PointXZ[] {
  if (poly.length < 3) return [];
  const out: PointXZ[] = [];
  let prev = poly[poly.length - 1];
  let prevInside = inside(prev);
  for (const curr of poly) {
    const currInside = inside(curr);
    if (currInside) {
      if (!prevInside) out.push(intersect(prev, curr));
      out.push(curr);
    } else if (prevInside) {
      out.push(intersect(prev, curr));
    }
    prev = curr;
    prevInside = currInside;
  }
  return out;
}

function intersectX(a: PointXZ, b: PointXZ, x: number): PointXZ {
  const dx = b.x - a.x;
  const t = Math.abs(dx) < 1e-12 ? 0 : (x - a.x) / dx;
  return { x, z: a.z + t * (b.z - a.z) };
}

function intersectZ(a: PointXZ, b: PointXZ, z: number): PointXZ {
  const dz = b.z - a.z;
  const t = Math.abs(dz) < 1e-12 ? 0 : (z - a.z) / dz;
  return { x: a.x + t * (b.x - a.x), z };
}

function clipPolygonToMaxExtents(
  poly: readonly PointXZ[],
  halfMaxW: number | null,
  halfMaxD: number | null,
): PointXZ[] {
  let clipped: PointXZ[] = poly.slice();
  if (halfMaxW !== null) {
    clipped = clipHalfPlane(
      clipped,
      (p) => p.x >= -halfMaxW,
      (a, b) => intersectX(a, b, -halfMaxW),
    );
    clipped = clipHalfPlane(
      clipped,
      (p) => p.x <= halfMaxW,
      (a, b) => intersectX(a, b, halfMaxW),
    );
  }
  if (halfMaxD !== null) {
    clipped = clipHalfPlane(
      clipped,
      (p) => p.z >= -halfMaxD,
      (a, b) => intersectZ(a, b, -halfMaxD),
    );
    clipped = clipHalfPlane(
      clipped,
      (p) => p.z <= halfMaxD,
      (a, b) => intersectZ(a, b, halfMaxD),
    );
  }
  return cleanPolygonXZ(clipped);
}

/** Double signed area in XZ: positive winding means (+dz, -dx) points strictly outward. */
function doubleSignedAreaXZ(poly: readonly PointXZ[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a.x * b.z - b.x * a.z;
  }
  return sum;
}

function ensureOutwardWinding(poly: readonly PointXZ[]): PointXZ[] | null {
  const area2 = doubleSignedAreaXZ(poly);
  if (Math.abs(area2) < AREA_EPSILON) return null;
  return area2 < 0 ? poly.slice().reverse() : poly.slice();
}

function buildClimbEdges(
  polygonXZ: readonly PointXZ[],
  dropHeight: number,
  elevated: boolean,
): ArenaClimbEdge[] {
  if (!elevated) return [];
  const edges: ArenaClimbEdge[] = [];
  for (let i = 0; i < polygonXZ.length; i++) {
    const a = polygonXZ[i];
    const b = polygonXZ[(i + 1) % polygonXZ.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    if (length < MIN_CLIMB_EDGE_LENGTH) continue;
    edges.push({
      id: `edge-${edges.length}`,
      start: new THREE.Vector3(a.x, 0, a.z),
      end: new THREE.Vector3(b.x, 0, b.z),
      outwardNormal: new THREE.Vector3(dz / length, 0, -dx / length),
      length,
      dropHeight,
    });
  }
  return edges;
}

function recenterPolygon(
  polygon: readonly PointXZ[],
  bounds: PolygonBounds,
  worldMatrix: THREE.Matrix4,
): { polygon: PointXZ[]; bounds: PolygonBounds } {
  if (Math.abs(bounds.centerX) <= CENTER_EPSILON && Math.abs(bounds.centerZ) <= CENTER_EPSILON) {
    return { polygon: polygon.slice(), bounds };
  }
  const shifted = polygon.map((p) => ({ x: p.x - bounds.centerX, z: p.z - bounds.centerZ }));
  worldMatrix.multiply(new THREE.Matrix4().makeTranslation(bounds.centerX, 0, bounds.centerZ));
  return { polygon: shifted, bounds: computeBounds(shifted) };
}

export function extractArenaSurface(
  surface: RoomSurface,
  floorY: number | null,
  options?: ExtractArenaOptions,
): ArenaSurfaceSpec | null {
  if (!surface.tracked) return null;
  if (!PLAYABLE_KINDS.has(surface.kind)) return null;

  const elements = surface.matrix.elements;
  const normalLen = Math.hypot(elements[4], elements[5], elements[6]);
  if (normalLen < 1e-6 || elements[5] / normalLen <= MIN_WORLD_NORMAL_Y) return null;

  const minWidth = options?.minWidth ?? DEFAULT_MIN_WIDTH;
  const minDepth = options?.minDepth ?? DEFAULT_MIN_DEPTH;
  const maxWidth = options?.maxWidth ?? DEFAULT_MAX_WIDTH;
  const maxDepth = options?.maxDepth ?? DEFAULT_MAX_DEPTH;
  const elevatedThresholdMeters =
    options?.elevatedThresholdMeters ?? DEFAULT_ELEVATED_THRESHOLD_METERS;

  let polygon = extractRawPolygonXZ(surface);
  if (polygon.length < 3) return null;

  let bounds = computeBounds(polygon);
  if (bounds.width < minWidth || bounds.depth < minDepth) return null;

  const worldMatrix = surface.matrix.clone();
  ({ polygon, bounds } = recenterPolygon(polygon, bounds, worldMatrix));

  if (bounds.width > maxWidth || bounds.depth > maxDepth) {
    const halfMaxW = bounds.width > maxWidth ? maxWidth * 0.5 : null;
    const halfMaxD = bounds.depth > maxDepth ? maxDepth * 0.5 : null;
    polygon = clipPolygonToMaxExtents(polygon, halfMaxW, halfMaxD);
    if (polygon.length < 3) return null;
    bounds = computeBounds(polygon);
    if (bounds.width < minWidth || bounds.depth < minDepth) return null;
    ({ polygon, bounds } = recenterPolygon(polygon, bounds, worldMatrix));
  }

  const wound = ensureOutwardWinding(polygon);
  if (!wound) return null;

  const isFloor = surface.kind === 'floor';
  const surfaceKind: ArenaSurfaceSpec['surfaceKind'] = isFloor ? 'floor' : 'table';
  const surfaceY = elements[13];
  const elevationAboveFloor = isFloor ? 0 : Math.max(0, surfaceY - (floorY ?? 0));
  const elevated = isFloor ? false : elevationAboveFloor > elevatedThresholdMeters;
  const climbEdges = buildClimbEdges(wound, elevationAboveFloor, elevated);

  return {
    surfaceKind,
    worldMatrix,
    width: bounds.width,
    depth: bounds.depth,
    polygonXZ: wound,
    elevated,
    elevationAboveFloor,
    climbEdges,
  };
}

export function createVirtualArenaSurface(
  width: number,
  depth: number,
  elevationMeters: number,
  worldOrigin: THREE.Vector3,
  yawRadians: number,
): ArenaSurfaceSpec {
  const safeWidth = Math.max(0, width);
  const safeDepth = Math.max(0, depth);
  const hw = safeWidth * 0.5;
  const hd = safeDepth * 0.5;
  const polygonXZ: ReadonlyArray<{ x: number; z: number }> = [
    { x: -hw, z: -hd },
    { x: hw, z: -hd },
    { x: hw, z: hd },
    { x: -hw, z: hd },
  ];
  const worldMatrix = new THREE.Matrix4().makeRotationY(yawRadians).setPosition(worldOrigin);
  const elevationAboveFloor = Math.max(0, elevationMeters);
  const elevated = elevationAboveFloor > DEFAULT_ELEVATED_THRESHOLD_METERS;
  const climbEdges = buildClimbEdges(polygonXZ, elevationAboveFloor, elevated);

  return {
    surfaceKind: 'virtual',
    worldMatrix,
    width: safeWidth,
    depth: safeDepth,
    polygonXZ,
    elevated,
    elevationAboveFloor,
    climbEdges,
  };
}
