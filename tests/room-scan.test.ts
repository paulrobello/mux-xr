import { classifySemanticLabel, createRoomScan, inferPlaneKind } from '@par/xr-workspace';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

const point = (x: number, z: number) => ({ x, y: 0, z, w: 1 }) as DOMPointReadOnly;

function plane(options: {
  label?: string;
  orientation?: XRPlaneOrientation;
  polygon?: DOMPointReadOnly[];
  time?: number;
}): XRPlane {
  return {
    planeSpace: {} as XRSpace,
    orientation: options.orientation ?? 'horizontal',
    polygon: options.polygon ?? [point(-1, -1), point(1, -1), point(1, 1), point(-1, 1)],
    lastChangedTime: options.time ?? 1,
    semanticLabel: options.label,
  } as XRPlane;
}

function mesh(vertices: number[], indices: number[], label?: string, time = 1): XRMesh {
  return {
    meshSpace: {} as XRSpace,
    vertices: new Float32Array(vertices),
    indices: new Uint32Array(indices),
    lastChangedTime: time,
    semanticLabel: label,
  } as XRMesh;
}

/** A frame whose poses come from a per-space matrix; missing spaces have no pose. */
function frame(
  planes: XRPlane[] | undefined,
  meshes: XRMesh[] | undefined,
  poses: Map<XRSpace, THREE.Matrix4>,
  enabledFeatures?: string[],
): XRFrame {
  return {
    session: { enabledFeatures } as XRSession,
    detectedPlanes: planes && new Set(planes),
    detectedMeshes: meshes && new Set(meshes),
    getPose: vi.fn((space: XRSpace) => {
      const matrix = poses.get(space);
      return matrix
        ? ({ transform: { matrix: new Float32Array(matrix.elements) } } as XRPose)
        : undefined;
    }),
  } as unknown as XRFrame;
}

const reference = {} as XRReferenceSpace;
const at = (x: number, y: number, z: number) => new THREE.Matrix4().makeTranslation(x, y, z);

describe('semantic labels', () => {
  it('normalizes case and separators', () => {
    expect(classifySemanticLabel('Floor')).toBe('floor');
    expect(classifySemanticLabel('global mesh')).toBe('global-mesh');
    expect(classifySemanticLabel('GLOBAL_MESH')).toBe('global-mesh');
    expect(classifySemanticLabel('door frame')).toBe('door');
    expect(classifySemanticLabel('window_frame')).toBe('window');
    expect(classifySemanticLabel('desk')).toBe('table');
    expect(classifySemanticLabel('invisible wall face')).toBe('wall');
    expect(classifySemanticLabel('wall_art')).toBe('other');
    expect(classifySemanticLabel('  ')).toBeNull();
    expect(classifySemanticLabel(undefined)).toBeNull();
  });

  it('infers unlabeled planes from orientation', () => {
    expect(inferPlaneKind('vertical', 0)).toBe('wall');
    expect(inferPlaneKind('horizontal', 1)).toBe('floor');
    expect(inferPlaneKind('horizontal', -1)).toBe('ceiling');
  });
});

describe('createRoomScan', () => {
  it('no-ops when the frame has no detected sets', () => {
    const scan = createRoomScan();
    scan.update(frame(undefined, undefined, new Map()), reference);
    expect(scan.surfaces.size).toBe(0);
    expect(scan.floorY()).toBeNull();
  });

  it('skips sets whose feature the session did not enable', () => {
    const floor = plane({ label: 'floor' });
    const scan = createRoomScan();
    scan.update(
      frame([floor], undefined, new Map([[floor.planeSpace, at(0, 0, 0)]]), ['local']),
      reference,
    );
    expect(scan.surfaces.size).toBe(0);
  });

  it('tracks, re-poses, rebuilds only on change and removes vanished surfaces', () => {
    const floor = plane({ label: 'floor' });
    const poses = new Map([[floor.planeSpace, at(0, 0.1, 0)]]);
    const scan = createRoomScan({ visualize: true });
    const changes: string[] = [];
    scan.onChange(({ added, updated, removed }) =>
      changes.push(`${added.length}/${updated.length}/${removed.length}`),
    );
    scan.update(frame([floor], [], poses), reference);
    const surface = scan.surfaces.get(floor);
    expect(surface?.kind).toBe('floor');
    expect(surface?.matrix.elements[13]).toBeCloseTo(0.1);
    const geometry = surface?.object?.geometry;
    expect(scan.root.children).toHaveLength(1);

    poses.set(floor.planeSpace, at(0, 0.2, 0));
    scan.update(frame([floor], [], poses), reference);
    expect(surface?.matrix.elements[13]).toBeCloseTo(0.2);
    expect(surface?.object?.geometry).toBe(geometry);
    expect(surface?.object?.matrix.elements[13]).toBeCloseTo(0.2);

    floor.lastChangedTime = 2;
    scan.update(frame([floor], [], poses), reference);
    expect(surface?.object?.geometry).not.toBe(geometry);

    scan.update(frame([], [], poses), reference);
    expect(scan.surfaces.size).toBe(0);
    expect(scan.root.children).toHaveLength(0);
    expect(changes).toEqual(['1/0/0', '0/1/0', '0/0/1']);
    scan.dispose();
  });

  it('keeps surfaces when their set is missing on a frame', () => {
    const floor = plane({ label: 'floor' });
    const poses = new Map([[floor.planeSpace, at(0, 0, 0)]]);
    const scan = createRoomScan();
    scan.update(frame([floor], undefined, poses), reference);
    scan.update(frame(undefined, undefined, poses), reference);
    expect(scan.surfaces.size).toBe(1);
  });

  it('marks surfaces without a pose untracked and hides their objects', () => {
    const floor = plane({ label: 'floor' });
    const scan = createRoomScan({ visualize: true });
    scan.update(frame([floor], [], new Map()), reference);
    const surface = scan.surfaces.get(floor);
    expect(surface?.tracked).toBe(false);
    expect(surface?.object?.visible).toBe(false);
    expect(
      scan.raycast(new THREE.Ray(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0))),
    ).toBeNull();
  });

  it('infers unlabeled planes and prefers labeled floors for floorY', () => {
    const table = plane({});
    const ceiling = plane({});
    const floor = plane({ label: 'floor' });
    const raisedCopy = plane({ label: 'floor' });
    const flipped = new THREE.Matrix4().makeRotationX(Math.PI).setPosition(0, 2.5, 0);
    const poses = new Map([
      [table.planeSpace, at(0, 0.7, 0)],
      [ceiling.planeSpace, flipped],
      [floor.planeSpace, at(0, 0.02, 0)],
      [raisedCopy.planeSpace, at(0, 0.1, 0)],
    ]);
    const scan = createRoomScan();
    scan.update(frame([table, ceiling], [], poses), reference);
    expect(scan.surfaces.get(table)?.kind).toBe('floor');
    expect(scan.surfaces.get(table)?.inferred).toBe(true);
    expect(scan.surfaces.get(ceiling)?.kind).toBe('ceiling');
    expect(scan.floorY()).toBeCloseTo(0.7);
    scan.update(frame([table, ceiling, floor, raisedCopy], [], poses), reference);
    expect(scan.floorY()).toBeCloseTo(0.02);
    expect(scan.surfacesOfKind('ceiling')).toEqual([scan.surfaces.get(ceiling)]);
    const target = [scan.surfaces.get(ceiling) as never];
    expect(scan.surfacesOfKind('floor', target)).toBe(target);
    expect(target).toHaveLength(3);
  });

  it('raycasts planes inside their polygon and turns normals toward the ray', () => {
    const floor = plane({ label: 'floor' });
    const scan = createRoomScan();
    scan.update(frame([floor], [], new Map([[floor.planeSpace, at(0, 0.5, 0)]])), reference);
    const down = new THREE.Ray(new THREE.Vector3(0.2, 2, 0.3), new THREE.Vector3(0, -2, 0));
    const hit = scan.raycast(down);
    expect(hit?.distance).toBeCloseTo(1.5);
    expect(hit?.point.toArray().map((v) => +v.toFixed(5))).toEqual([0.2, 0.5, 0.3]);
    expect(hit?.normal.y).toBeCloseTo(1);
    const up = scan.raycast(new THREE.Ray(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 1, 0)));
    expect(up?.normal.y).toBeCloseTo(-1);
    expect(
      scan.raycast(new THREE.Ray(new THREE.Vector3(3, 2, 0), new THREE.Vector3(0, -1, 0))),
    ).toBeNull();
    expect(scan.raycast(down, { maxDistance: 1 })).toBeNull();
    expect(scan.raycast(down, { kinds: ['wall'] })).toBeNull();
  });

  it('raycasts meshes through the grid, nearest first, with reversed windings facing the ray', () => {
    const quads: number[] = [];
    const indices: number[] = [];
    // A 10 x 10 grid of quads on z = 0 wound so the face normal is -Z, plus a far quad on z = -2.
    for (let i = 0; i < 10; i++)
      for (let j = 0; j < 10; j++) {
        const base = quads.length / 3;
        quads.push(
          i * 0.2 - 1,
          j * 0.2 - 1,
          0,
          i * 0.2 - 0.8,
          j * 0.2 - 1,
          0,
          i * 0.2 - 0.8,
          j * 0.2 - 0.8,
          0,
          i * 0.2 - 1,
          j * 0.2 - 0.8,
          0,
        );
        indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
      }
    const base = quads.length / 3;
    quads.push(-1, -1, -2, 1, -1, -2, 1, 1, -2, -1, 1, -2);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    const wall = mesh(quads, indices, 'global mesh');
    const scan = createRoomScan();
    scan.update(frame([], [wall], new Map([[wall.meshSpace, at(0, 1, 0)]])), reference);
    expect(scan.surfaces.get(wall)?.kind).toBe('global-mesh');
    const ray = new THREE.Ray(new THREE.Vector3(0.13, 1.37, 3), new THREE.Vector3(0, 0, -1));
    const hit = scan.raycast(ray);
    expect(hit?.distance).toBeCloseTo(3);
    expect(hit?.point.y).toBeCloseTo(1.37);
    expect(hit?.normal.z).toBeCloseTo(1);
    const behind = scan.raycast(
      new THREE.Ray(new THREE.Vector3(0, 1, -1), new THREE.Vector3(0, 0, -1)),
    );
    expect(behind?.distance).toBeCloseTo(1);
    expect(behind?.normal.z).toBeCloseTo(1);
    const target = {
      point: new THREE.Vector3(),
      normal: new THREE.Vector3(),
      distance: 0,
      surface: null as never,
    };
    expect(scan.raycast(ray, {}, target)).toBe(target);
    expect(
      scan.raycast(new THREE.Ray(new THREE.Vector3(5, 1, 3), new THREE.Vector3(0, 0, -1))),
    ).toBeNull();
  });

  it('matches a brute-force raycast on a random mesh', () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const vertices: number[] = [];
    const indices: number[] = [];
    for (let t = 0; t < 200; t++) {
      const cx = random() * 4 - 2,
        cy = random() * 4 - 2,
        cz = random() * 4 - 2;
      for (let k = 0; k < 3; k++)
        vertices.push(
          cx + random() * 0.6 - 0.3,
          cy + random() * 0.6 - 0.3,
          cz + random() * 0.6 - 0.3,
        );
      indices.push(t * 3, t * 3 + 1, t * 3 + 2);
    }
    const room = mesh(vertices, indices);
    const scan = createRoomScan();
    scan.update(frame([], [room], new Map([[room.meshSpace, new THREE.Matrix4()]])), reference);
    const a = new THREE.Vector3(),
      b = new THREE.Vector3(),
      c = new THREE.Vector3(),
      hit = new THREE.Vector3();
    for (let r = 0; r < 100; r++) {
      const ray = new THREE.Ray(
        new THREE.Vector3(random() * 8 - 4, random() * 8 - 4, random() * 8 - 4),
        new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize(),
      );
      let best = Infinity;
      for (let t = 0; t < 200; t++) {
        a.fromArray(vertices, t * 9);
        b.fromArray(vertices, t * 9 + 3);
        c.fromArray(vertices, t * 9 + 6);
        if (ray.intersectTriangle(a, b, c, false, hit))
          best = Math.min(best, hit.distanceTo(ray.origin));
      }
      const result = scan.raycast(ray);
      if (best === Infinity) expect(result).toBeNull();
      else expect(result?.distance).toBeCloseTo(best, 4);
    }
  });

  it('disposes visualization and owned materials', () => {
    const floor = plane({ label: 'floor' });
    const scan = createRoomScan({ visualize: true });
    scan.update(frame([floor], [], new Map([[floor.planeSpace, at(0, 0, 0)]])), reference);
    const object = scan.surfaces.get(floor)?.object as THREE.Mesh;
    const geometry = vi.spyOn(object.geometry, 'dispose');
    const material = vi.spyOn(object.material as THREE.Material, 'dispose');
    scan.dispose();
    expect(geometry).toHaveBeenCalled();
    expect(material).toHaveBeenCalled();
    expect(scan.surfaces.size).toBe(0);
  });

  it('uses a provided visualization material without owning it', () => {
    const material = new THREE.MeshBasicMaterial();
    const dispose = vi.spyOn(material, 'dispose');
    const floor = plane({ label: 'floor' });
    const scan = createRoomScan({ visualize: { material } });
    scan.update(frame([floor], [], new Map([[floor.planeSpace, at(0, 0, 0)]])), reference);
    expect(scan.surfaces.get(floor)?.object?.material).toBe(material);
    expect(scan.root.visible).toBe(true);
    scan.dispose();
    expect(dispose).not.toHaveBeenCalled();
    expect(createRoomScan().root.visible).toBe(false);
  });
});
