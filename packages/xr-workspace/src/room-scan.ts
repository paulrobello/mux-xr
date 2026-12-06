import * as THREE from 'three';

export type SurfaceKind =
  | 'floor'
  | 'wall'
  | 'ceiling'
  | 'table'
  | 'couch'
  | 'door'
  | 'window'
  | 'screen'
  | 'storage'
  | 'bed'
  | 'global-mesh'
  | 'other';

export interface RoomSurface {
  readonly source: XRPlane | XRMesh;
  readonly type: 'plane' | 'mesh';
  kind: SurfaceKind;
  /** The runtime's semantic label as reported, or null when it sent none. */
  label: string | null;
  /** True when `kind` came from the plane's orientation because the runtime sent no label. */
  inferred: boolean;
  /** Surface space to reference space, refreshed from `getPose` every update. */
  readonly matrix: THREE.Matrix4;
  /** Planes: the boundary in surface space, on its XZ plane with +Y as the normal. Empty for meshes. */
  polygon: readonly THREE.Vector3[];
  /** Meshes: copies of the surface-space vertices and triangle indices. Empty for planes. */
  vertices: Float32Array;
  indices: Uint32Array;
  /** False while the runtime has no pose for the surface. `floorY` and `raycast` skip untracked surfaces. */
  tracked: boolean;
  /** True when the pose read threw in the last update, as opposed to returning no pose. */
  poseFailed: boolean;
  lastChangedTime: number;
  /** Present when the scan visualizes surfaces. */
  object?: THREE.Mesh;
}

export interface RoomHit {
  readonly point: THREE.Vector3;
  /** Faces the ray origin, whatever the source winding. */
  readonly normal: THREE.Vector3;
  distance: number;
  surface: RoomSurface;
}

export interface RoomSurfaceChange {
  readonly added: readonly RoomSurface[];
  readonly updated: readonly RoomSurface[];
  readonly removed: readonly RoomSurface[];
}

/** How one detected set fared in an update. */
export type RoomScanReadStatus = 'read' | 'skipped' | 'failed';

/** What one `update()` read. The object is reused; copy it to keep it past the next update. */
export interface RoomScanUpdate {
  /** Pose reads that threw during the update. A thrown read is not the same as a missing pose. */
  readonly failedPoses: number;
  /**
   * 'read' when the set was read, 'skipped' when its option is off or the session lacks its feature, and
   * 'failed' when reading the set itself threw.
   */
  readonly planes: RoomScanReadStatus;
  readonly meshes: RoomScanReadStatus;
}

type MutableRoomScanUpdate = { -readonly [Key in keyof RoomScanUpdate]: RoomScanUpdate[Key] };

export interface RoomScanOptions {
  /** Read `frame.detectedPlanes`. Defaults to true. */
  planes?: boolean;
  /** Read `frame.detectedMeshes`. Defaults to true. */
  meshes?: boolean;
  /** Build a mesh per surface under `root`. A material replaces the per-kind tinted defaults. */
  visualize?: boolean | { material?: THREE.Material };
}

export interface RoomRaycastOptions {
  /** Defaults to Infinity. */
  maxDistance?: number;
  kinds?: readonly SurfaceKind[];
}

export interface RoomScan {
  /** Visualization meshes, hidden unless the scan was created with `visualize`. */
  readonly root: THREE.Group;
  /** Reads the detected sets and returns what the reads did. A thrown pose read leaves its surface untracked and is reported; it is not the same as a missing pose. */
  update(frame: XRFrame, referenceSpace: XRReferenceSpace): RoomScanUpdate;
  readonly surfaces: ReadonlyMap<XRPlane | XRMesh, RoomSurface>;
  /** Height of the lowest labeled floor plane, else of the lowest upward-facing horizontal plane. */
  floorY(): number | null;
  /** Fills and returns `target` when given, so a caller can query every frame without allocating. */
  surfacesOfKind(kind: SurfaceKind, target?: RoomSurface[]): RoomSurface[];
  /** The nearest tracked hit. Without `target` the scan reuses one hit object across calls. */
  raycast(ray: THREE.Ray, options?: RoomRaycastOptions, target?: RoomHit): RoomHit | null;
  /** The change arrays are reused; copy them to keep them past the callback. */
  onChange(listener: (change: RoomSurfaceChange) => void): () => void;
  dispose(): void;
}

const LABEL_KINDS: Readonly<Record<string, SurfaceKind>> = {
  floor: 'floor',
  wall: 'wall',
  'wall-face': 'wall',
  'invisible-wall-face': 'wall',
  ceiling: 'ceiling',
  table: 'table',
  desk: 'table',
  couch: 'couch',
  sofa: 'couch',
  door: 'door',
  'door-frame': 'door',
  window: 'window',
  'window-frame': 'window',
  screen: 'screen',
  storage: 'storage',
  shelf: 'storage',
  cabinet: 'storage',
  bed: 'bed',
  'global-mesh': 'global-mesh',
};

/** Normalize a WebXR semantic label case- and separator-insensitively. Missing or blank labels give null. */
export function classifySemanticLabel(label: string | null | undefined): SurfaceKind | null {
  const normalized =
    label
      ?.trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, '-') ?? '';
  if (!normalized) return null;
  return LABEL_KINDS[normalized] ?? 'other';
}

/** Kind of an unlabeled plane from its orientation and the reference-space Y of its +Y normal. */
export function inferPlaneKind(
  orientation: XRPlaneOrientation | undefined,
  normalY: number,
): SurfaceKind {
  if (orientation === 'vertical' || Math.abs(normalY) < 0.5) return 'wall';
  return normalY < 0 ? 'ceiling' : 'floor';
}

const KIND_COLORS: Readonly<Record<SurfaceKind, number>> = {
  floor: 0x3fa7ff,
  wall: 0xf2c14e,
  ceiling: 0x9b8cff,
  table: 0x4cd38a,
  couch: 0xff8a5c,
  door: 0xd9775a,
  window: 0x7fe3ff,
  screen: 0xffffff,
  storage: 0xc49a6c,
  bed: 0xff6fae,
  'global-mesh': 0x8a8a8a,
  other: 0xb0b0b0,
};

const MAX_GRID_AXIS = 48;
const EPSILON = 1e-7;

interface TriangleGrid {
  readonly min: THREE.Vector3;
  readonly max: THREE.Vector3;
  readonly cell: THREE.Vector3;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly starts: Uint32Array;
  readonly items: Uint32Array;
  readonly stamps: Uint32Array;
  stamp: number;
}

interface SurfaceState extends RoomSurface {
  seen: number;
  poseVersion: number;
  inverseVersion: number;
  readonly inverse: THREE.Matrix4;
  grid: TriangleGrid | null;
  gridTime: number;
}

function buildGrid(vertices: Float32Array, indices: Uint32Array): TriangleGrid | null {
  const triangles = Math.floor(indices.length / 3);
  if (triangles === 0) return null;
  const min = new THREE.Vector3(Infinity, Infinity, Infinity);
  const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  for (let i = 0; i < triangles * 3; i++) {
    const v = indices[i] * 3;
    if (v + 2 >= vertices.length) return null;
    min.x = Math.min(min.x, vertices[v]);
    min.y = Math.min(min.y, vertices[v + 1]);
    min.z = Math.min(min.z, vertices[v + 2]);
    max.x = Math.max(max.x, vertices[v]);
    max.y = Math.max(max.y, vertices[v + 1]);
    max.z = Math.max(max.z, vertices[v + 2]);
  }
  min.subScalar(1e-4);
  max.addScalar(1e-4);
  const size = new THREE.Vector3().subVectors(max, min);
  const target =
    Math.cbrt((size.x * size.y * size.z) / triangles) || Math.max(size.x, size.y, size.z) / 8;
  const axis = (extent: number): number =>
    Math.max(1, Math.min(MAX_GRID_AXIS, Math.round(extent / Math.max(target, 1e-3))));
  const nx = axis(size.x);
  const ny = axis(size.y);
  const nz = axis(size.z);
  const cell = new THREE.Vector3(size.x / nx, size.y / ny, size.z / nz);
  const counts = new Uint32Array(nx * ny * nz + 1);
  const ranges = new Int32Array(triangles * 6);
  const clampCell = (value: number, lo: number, step: number, n: number): number =>
    Math.min(n - 1, Math.max(0, Math.floor((value - lo) / step)));
  for (let t = 0; t < triangles; t++) {
    let x0 = Infinity,
      y0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity,
      z1 = -Infinity;
    for (let k = 0; k < 3; k++) {
      const v = indices[t * 3 + k] * 3;
      x0 = Math.min(x0, vertices[v]);
      y0 = Math.min(y0, vertices[v + 1]);
      z0 = Math.min(z0, vertices[v + 2]);
      x1 = Math.max(x1, vertices[v]);
      y1 = Math.max(y1, vertices[v + 1]);
      z1 = Math.max(z1, vertices[v + 2]);
    }
    const r = t * 6;
    ranges[r] = clampCell(x0, min.x, cell.x, nx);
    ranges[r + 1] = clampCell(x1, min.x, cell.x, nx);
    ranges[r + 2] = clampCell(y0, min.y, cell.y, ny);
    ranges[r + 3] = clampCell(y1, min.y, cell.y, ny);
    ranges[r + 4] = clampCell(z0, min.z, cell.z, nz);
    ranges[r + 5] = clampCell(z1, min.z, cell.z, nz);
    for (let x = ranges[r]; x <= ranges[r + 1]; x++)
      for (let y = ranges[r + 2]; y <= ranges[r + 3]; y++)
        for (let z = ranges[r + 4]; z <= ranges[r + 5]; z++) counts[(z * ny + y) * nx + x + 1]++;
  }
  for (let i = 1; i < counts.length; i++) counts[i] += counts[i - 1];
  const starts = counts;
  const fill = starts.slice(0, starts.length - 1);
  const items = new Uint32Array(starts[starts.length - 1]);
  for (let t = 0; t < triangles; t++) {
    const r = t * 6;
    for (let x = ranges[r]; x <= ranges[r + 1]; x++)
      for (let y = ranges[r + 2]; y <= ranges[r + 3]; y++)
        for (let z = ranges[r + 4]; z <= ranges[r + 5]; z++)
          items[fill[(z * ny + y) * nx + x]++] = t;
  }
  return {
    min,
    max,
    cell,
    nx,
    ny,
    nz,
    starts,
    items,
    stamps: new Uint32Array(triangles),
    stamp: 0,
  };
}

const _origin = new THREE.Vector3();
const _direction = new THREE.Vector3();
const _normal = new THREE.Vector3();

/** Möller–Trumbore, double-sided. Writes the unnormalized face normal into _normal. */
function intersectTriangle(
  vertices: Float32Array,
  indices: Uint32Array,
  triangle: number,
  o: THREE.Vector3,
  d: THREE.Vector3,
): number {
  const a = indices[triangle * 3] * 3;
  const b = indices[triangle * 3 + 1] * 3;
  const c = indices[triangle * 3 + 2] * 3;
  const ax = vertices[a],
    ay = vertices[a + 1],
    az = vertices[a + 2];
  const e1x = vertices[b] - ax,
    e1y = vertices[b + 1] - ay,
    e1z = vertices[b + 2] - az;
  const e2x = vertices[c] - ax,
    e2y = vertices[c + 1] - ay,
    e2z = vertices[c + 2] - az;
  const px = d.y * e2z - d.z * e2y,
    py = d.z * e2x - d.x * e2z,
    pz = d.x * e2y - d.y * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < EPSILON) return Infinity;
  const inv = 1 / det;
  const tx = o.x - ax,
    ty = o.y - ay,
    tz = o.z - az;
  const u = (tx * px + ty * py + tz * pz) * inv;
  if (u < 0 || u > 1) return Infinity;
  const qx = ty * e1z - tz * e1y,
    qy = tz * e1x - tx * e1z,
    qz = tx * e1y - ty * e1x;
  const v = (d.x * qx + d.y * qy + d.z * qz) * inv;
  if (v < 0 || u + v > 1) return Infinity;
  const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
  if (t < 0) return Infinity;
  _normal.set(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x);
  return t;
}

const _bestNormal = new THREE.Vector3();
const _cellIndex = new Int32Array(3);
const _cellStep = new Int32Array(3);
const _cellCount = new Int32Array(3);
const _tMax = new Float64Array(3);
const _tDelta = new Float64Array(3);

/** Nearest triangle along a surface-space ray through the grid, by 3D DDA. Writes its normal to _bestNormal. */
function raycastGrid(
  grid: TriangleGrid,
  vertices: Float32Array,
  indices: Uint32Array,
  o: THREE.Vector3,
  d: THREE.Vector3,
  limit: number,
): number {
  let t0 = 0;
  let t1 = limit;
  for (let axis = 0; axis < 3; axis++) {
    const origin = o.getComponent(axis);
    const dir = d.getComponent(axis);
    const lo = grid.min.getComponent(axis);
    const hi = grid.max.getComponent(axis);
    if (Math.abs(dir) < EPSILON) {
      if (origin < lo || origin > hi) return Infinity;
      continue;
    }
    const a = (lo - origin) / dir;
    const b = (hi - origin) / dir;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
    if (t0 > t1) return Infinity;
  }
  const { nx, ny, nz, cell, min, starts, items, stamps } = grid;
  grid.stamp = (grid.stamp + 1) >>> 0;
  if (grid.stamp === 0) {
    stamps.fill(0);
    grid.stamp = 1;
  }
  const n = _cellCount;
  const index = _cellIndex;
  const step = _cellStep;
  const tMax = _tMax;
  const tDelta = _tDelta;
  n[0] = nx;
  n[1] = ny;
  n[2] = nz;
  for (let axis = 0; axis < 3; axis++) {
    step[axis] = 0;
    tMax[axis] = Infinity;
    tDelta[axis] = Infinity;
    const size = cell.getComponent(axis);
    const lo = min.getComponent(axis);
    const p = o.getComponent(axis) + d.getComponent(axis) * t0;
    const dir = d.getComponent(axis);
    index[axis] = Math.min(n[axis] - 1, Math.max(0, Math.floor((p - lo) / size)));
    if (dir > EPSILON) {
      step[axis] = 1;
      tMax[axis] = (lo + (index[axis] + 1) * size - o.getComponent(axis)) / dir;
      tDelta[axis] = size / dir;
    } else if (dir < -EPSILON) {
      step[axis] = -1;
      tMax[axis] = (lo + index[axis] * size - o.getComponent(axis)) / dir;
      tDelta[axis] = -size / dir;
    }
  }
  let best = Infinity;
  for (;;) {
    const c = (index[2] * ny + index[1]) * nx + index[0];
    for (let i = starts[c]; i < starts[c + 1]; i++) {
      const triangle = items[i];
      if (stamps[triangle] === grid.stamp) continue;
      stamps[triangle] = grid.stamp;
      const t = intersectTriangle(vertices, indices, triangle, o, d);
      if (t < best && t <= limit) {
        best = t;
        _bestNormal.copy(_normal);
      }
    }
    const axis = tMax[0] < tMax[1] ? (tMax[0] < tMax[2] ? 0 : 2) : tMax[1] < tMax[2] ? 1 : 2;
    if (best <= tMax[axis] || tMax[axis] > t1) break;
    index[axis] += step[axis];
    if (index[axis] < 0 || index[axis] >= n[axis]) break;
    tMax[axis] += tDelta[axis];
  }
  return best;
}

function insidePolygon(polygon: readonly THREE.Vector3[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

function surfaceGeometry(surface: RoomSurface): THREE.BufferGeometry | null {
  if (surface.type === 'plane') {
    if (surface.polygon.length < 3) return null;
    const shape = new THREE.Shape(surface.polygon.map((p) => new THREE.Vector2(p.x, -p.z)));
    return new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
  }
  if (surface.indices.length < 3) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(surface.vertices, 3));
  geometry.setIndex(new THREE.BufferAttribute(surface.indices, 1));
  geometry.computeVertexNormals();
  return geometry;
}

function isPlane(source: XRPlane | XRMesh): source is XRPlane {
  return 'planeSpace' in source;
}

export function createRoomScan(options: RoomScanOptions = {}): RoomScan {
  const readPlanes = options.planes !== false;
  const readMeshes = options.meshes !== false;
  const visualize = options.visualize !== undefined && options.visualize !== false;
  const customMaterial =
    typeof options.visualize === 'object' ? (options.visualize.material ?? null) : null;
  const root = new THREE.Group();
  root.name = 'room-scan';
  root.visible = visualize;
  const surfaces = new Map<XRPlane | XRMesh, SurfaceState>();
  const list: SurfaceState[] = [];
  const listeners = new Set<(change: RoomSurfaceChange) => void>();
  const ownedMaterials = new Map<SurfaceKind, THREE.Material>();
  const added: RoomSurface[] = [];
  const updated: RoomSurface[] = [];
  const removed: RoomSurface[] = [];
  const change: RoomSurfaceChange = { added, updated, removed };
  const result: MutableRoomScanUpdate = { failedPoses: 0, planes: 'skipped', meshes: 'skipped' };
  const sharedHit: RoomHit = {
    point: new THREE.Vector3(),
    normal: new THREE.Vector3(),
    distance: 0,
    surface: null as unknown as RoomSurface,
  };
  let stamp = 0;
  let poseVersion = 0;
  let disposed = false;
  let currentFrame: XRFrame | null = null;
  let currentSpace: XRReferenceSpace | null = null;

  function materialFor(kind: SurfaceKind): THREE.Material {
    if (customMaterial) return customMaterial;
    let material = ownedMaterials.get(kind);
    if (!material) {
      material = new THREE.MeshBasicMaterial({
        color: KIND_COLORS[kind],
        transparent: true,
        opacity: 0.25,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      ownedMaterials.set(kind, material);
    }
    return material;
  }

  function releaseObject(surface: SurfaceState): void {
    if (!surface.object) return;
    root.remove(surface.object);
    surface.object.geometry.dispose();
    surface.object = undefined;
  }

  function rebuild(surface: SurfaceState): void {
    const source = surface.source;
    surface.lastChangedTime = source.lastChangedTime;
    surface.label = source.semanticLabel ?? null;
    const labelled = classifySemanticLabel(surface.label);
    if (isPlane(source)) {
      surface.polygon = source.polygon.map((p) => new THREE.Vector3(p.x, 0, p.z));
      surface.inferred = labelled === null;
      surface.kind = labelled ?? inferPlaneKind(source.orientation, surface.matrix.elements[5]);
    } else {
      surface.vertices = source.vertices.slice();
      surface.indices = source.indices.slice();
      surface.inferred = false;
      surface.kind = labelled ?? 'other';
      surface.grid = null;
      surface.gridTime = -1;
    }
    releaseObject(surface);
    if (!visualize) return;
    const geometry = surfaceGeometry(surface);
    if (!geometry) return;
    const object = new THREE.Mesh(geometry, materialFor(surface.kind));
    object.name = `room-${surface.kind}`;
    object.matrixAutoUpdate = false;
    object.userData.roomSurface = surface;
    surface.object = object;
    root.add(object);
  }

  function visit(source: XRPlane | XRMesh): void {
    const frame = currentFrame as XRFrame;
    let surface = surfaces.get(source);
    const fresh = !surface;
    if (!surface) {
      surface = {
        source,
        type: isPlane(source) ? 'plane' : 'mesh',
        kind: 'other',
        label: null,
        inferred: false,
        matrix: new THREE.Matrix4(),
        polygon: [],
        vertices: new Float32Array(0),
        indices: new Uint32Array(0),
        tracked: false,
        poseFailed: false,
        lastChangedTime: Number.NaN,
        seen: 0,
        poseVersion: 0,
        inverseVersion: -1,
        inverse: new THREE.Matrix4(),
        grid: null,
        gridTime: -1,
      };
      surfaces.set(source, surface);
      list.push(surface);
    }
    surface.seen = stamp;
    surface.poseFailed = false;
    let pose: XRPose | undefined;
    try {
      pose = frame.getPose(
        isPlane(source) ? source.planeSpace : source.meshSpace,
        currentSpace as XRReferenceSpace,
      );
    } catch {
      pose = undefined;
      surface.poseFailed = true;
      result.failedPoses++;
    }
    const wasTracked = surface.tracked;
    surface.tracked = pose !== undefined && pose !== null;
    if (pose) {
      surface.matrix.fromArray(pose.transform.matrix);
      surface.poseVersion = ++poseVersion;
    }
    if (fresh) {
      rebuild(surface);
      added.push(surface);
    } else if (surface.lastChangedTime !== source.lastChangedTime) {
      rebuild(surface);
      updated.push(surface);
    } else if (surface.inferred && surface.tracked && !wasTracked && isPlane(source)) {
      surface.kind = inferPlaneKind(source.orientation, surface.matrix.elements[5]);
    }
    const object = surface.object;
    if (object) {
      object.visible = surface.tracked;
      object.matrix.copy(surface.matrix);
      object.matrixWorldNeedsUpdate = true;
    }
  }

  let sweepPlanes = false;
  let sweepMeshes = false;
  function sweep(): void {
    for (let i = list.length - 1; i >= 0; i--) {
      const surface = list[i];
      if (surface.seen === stamp) continue;
      if (surface.type === 'plane' ? !sweepPlanes : !sweepMeshes) continue;
      releaseObject(surface);
      surface.tracked = false;
      surfaces.delete(surface.source);
      list.splice(i, 1);
      removed.push(surface);
    }
  }

  function read<K extends 'detectedPlanes' | 'detectedMeshes'>(
    frame: XRFrame,
    key: K,
    feature: string,
    set: 'planes' | 'meshes',
  ): XRFrame[K] | undefined {
    const features = frame.session?.enabledFeatures;
    if (features && !features.includes(feature)) return undefined;
    result[set] = 'read';
    try {
      return frame[key];
    } catch {
      result[set] = 'failed';
      return undefined;
    }
  }

  function inverseOf(surface: SurfaceState): THREE.Matrix4 {
    if (surface.inverseVersion !== surface.poseVersion) {
      surface.inverse.copy(surface.matrix).invert();
      surface.inverseVersion = surface.poseVersion;
    }
    return surface.inverse;
  }

  function hitSurface(surface: SurfaceState, ray: THREE.Ray, limit: number): number {
    const inverse = inverseOf(surface);
    _origin.copy(ray.origin).applyMatrix4(inverse);
    _direction.copy(ray.direction).transformDirection(inverse);
    if (surface.type === 'plane') {
      if (Math.abs(_direction.y) < EPSILON) return Infinity;
      const t = -_origin.y / _direction.y;
      if (t < 0 || t > limit) return Infinity;
      const x = _origin.x + _direction.x * t;
      const z = _origin.z + _direction.z * t;
      if (!insidePolygon(surface.polygon, x, z)) return Infinity;
      _bestNormal.set(0, 1, 0);
      return t;
    }
    if (surface.gridTime !== surface.lastChangedTime) {
      surface.grid = buildGrid(surface.vertices, surface.indices);
      surface.gridTime = surface.lastChangedTime;
    }
    if (!surface.grid) return Infinity;
    return raycastGrid(surface.grid, surface.vertices, surface.indices, _origin, _direction, limit);
  }

  return {
    root,
    surfaces,
    update(frame, referenceSpace) {
      if (disposed) return result;
      stamp++;
      added.length = 0;
      updated.length = 0;
      removed.length = 0;
      result.failedPoses = 0;
      result.planes = 'skipped';
      result.meshes = 'skipped';
      currentFrame = frame;
      currentSpace = referenceSpace;
      const planes = readPlanes
        ? read(frame, 'detectedPlanes', 'plane-detection', 'planes')
        : undefined;
      const meshes = readMeshes
        ? read(frame, 'detectedMeshes', 'mesh-detection', 'meshes')
        : undefined;
      planes?.forEach(visit);
      meshes?.forEach(visit);
      sweepPlanes = planes !== undefined;
      sweepMeshes = meshes !== undefined;
      sweep();
      currentFrame = null;
      currentSpace = null;
      if (added.length || updated.length || removed.length)
        for (const listener of listeners) listener(change);
      return result;
    },
    floorY() {
      let labelled = Infinity;
      let horizontal = Infinity;
      for (const surface of list) {
        if (!surface.tracked || surface.type !== 'plane') continue;
        const y = surface.matrix.elements[13];
        if (surface.kind === 'floor' && !surface.inferred) labelled = Math.min(labelled, y);
        if (surface.matrix.elements[5] > 0.9) horizontal = Math.min(horizontal, y);
      }
      if (labelled !== Infinity) return labelled;
      return horizontal !== Infinity ? horizontal : null;
    },
    surfacesOfKind(kind, target = []) {
      target.length = 0;
      for (const surface of list) if (surface.kind === kind) target.push(surface);
      return target;
    },
    raycast(ray, raycastOptions, target = sharedHit) {
      const kinds = raycastOptions?.kinds;
      let limit = raycastOptions?.maxDistance ?? Infinity;
      let nearest: SurfaceState | null = null;
      for (let i = 0; i < list.length; i++) {
        const surface = list[i];
        if (!surface.tracked || (kinds && !kinds.includes(surface.kind))) continue;
        const t = hitSurface(surface, ray, limit);
        if (t > limit || t === Infinity) continue;
        limit = t;
        nearest = surface;
        target.normal.copy(_bestNormal);
        if (target.normal.dot(_direction) > 0) target.normal.negate();
      }
      if (!nearest) return null;
      target.normal.transformDirection(nearest.matrix);
      target.distance = limit;
      target.surface = nearest;
      target.point.copy(ray.direction).normalize().multiplyScalar(limit).add(ray.origin);
      return target;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const surface of list) releaseObject(surface);
      surfaces.clear();
      list.length = 0;
      listeners.clear();
      for (const material of ownedMaterials.values()) material.dispose();
      ownedMaterials.clear();
      root.removeFromParent();
      result.failedPoses = 0;
      result.planes = 'skipped';
      result.meshes = 'skipped';
    },
  };
}
