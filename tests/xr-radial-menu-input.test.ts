import { createXrRadialMenu } from '@par/xr-workspace';
import * as THREE from 'three';
import { expect, test, vi } from 'vitest';

vi.mock('../packages/xr-workspace/src/labels', () => import('./helpers/labels'));

test('either controller can confirm its pressed ray target on a stick-opened menu', () => {
  const scene = new THREE.Scene();
  const dispatch = vi.fn();
  const menu = createXrRadialMenu(scene, dispatch);
  const items = [
    { id: 'alpha', label: 'Alpha' },
    { id: 'beta', label: 'Beta' },
  ];
  function controller(handedness: XRHandedness) {
    const stick = { pressed: false };
    const source = {
      handedness,
      gripSpace: {},
      targetRaySpace: {},
      gamepad: { buttons: [{}, {}, {}, stick], axes: [0, 0, 0, 0] },
    } as unknown as XRInputSource;
    return { stick, source, position: new THREE.Vector3(2, 0, 0) };
  }
  const opener = controller('left'),
    pointer = controller('right');
  const orientation = new THREE.Quaternion();
  const frame = {
    session: { inputSources: [opener.source, pointer.source] },
    getViewerPose: () => ({ transform: { position: new THREE.Vector3(), orientation } }),
    getPose: (space: XRSpace) => ({
      transform: {
        orientation,
        position: space === pointer.source.targetRaySpace ? pointer.position : opener.position,
      },
    }),
  } as unknown as XRFrame;
  const ref = {} as XRReferenceSpace;
  let time = 0;
  function tick() {
    time += 1 / 60;
    menu.update(frame, ref, time, items, false);
  }
  for (const hand of [pointer, opener]) {
    tick();
    opener.stick.pressed = true;
    tick();
    opener.stick.pressed = false;
    for (let i = 0; i < 48; i++) tick();
    const wedge = scene.getObjectByName('radial-menu-alpha');
    if (!wedge) throw Error('Missing shared menu wedge');
    wedge.getWorldPosition(hand.position).z += 0.2;
    tick();
    menu.handleSelectStart(hand.source);
    hand.position.x += 2;
    tick();
    expect(dispatch).not.toHaveBeenCalled();
    expect(menu.handleSelect(hand.source)).toBe(true);
    expect(dispatch.mock.calls).toEqual([['alpha']]);
    expect(menu.handleSelect(hand.source)).toBe(true);
    expect(dispatch).toHaveBeenCalledTimes(1);
    menu.reset();
    dispatch.mockClear();
  }
  expect(menu.isModal).toBe(false);
  expect(menu.handleSelect(opener.source)).toBe(false);
  menu.dispose();
  expect(scene.children).toHaveLength(0);
});

test("highlights what the owner's trigger selects, not another controller's ray", () => {
  const scene = new THREE.Scene();
  const dispatch = vi.fn();
  const menu = createXrRadialMenu(scene, dispatch);
  const items = [
    { id: 'alpha', label: 'Alpha' },
    { id: 'beta', label: 'Beta' },
  ];
  const opener = controller('left');
  const other = controller('right');
  const orientation = new THREE.Quaternion();
  const frame = {
    session: { inputSources: [opener.source, other.source] },
    getViewerPose: () => ({ transform: { position: new THREE.Vector3(), orientation } }),
    getPose: (space: XRSpace) => ({
      transform: {
        orientation,
        position: space === other.source.targetRaySpace ? other.position : opener.position,
      },
    }),
  } as unknown as XRFrame;
  let time = 0;
  const tick = () => {
    time += 1 / 60;
    menu.update(frame, {} as XRReferenceSpace, time, items, false);
  };
  tick();
  opener.stick.pressed = true;
  tick();
  opener.stick.pressed = false;
  for (let i = 0; i < 48; i++) tick();
  const wedge = scene.getObjectByName('radial-menu-alpha') as THREE.Group;
  wedge.getWorldPosition(other.position).z += 0.2;
  for (let i = 0; i < 60; i++) tick();
  const mesh = wedge.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  expect(mesh.material.color.getHexString()).not.toBe('315c6d');
  menu.handleSelectStart(opener.source);
  menu.handleSelect(opener.source);
  expect(dispatch).not.toHaveBeenCalled();
  menu.dispose();
});

function controller(handedness: XRHandedness, position = new THREE.Vector3(2, 0, 0)) {
  const stick = { pressed: false };
  const source = {
    handedness,
    gripSpace: {},
    targetRaySpace: {},
    gamepad: { buttons: [{}, {}, {}, stick], axes: [0, 0, 0, 0] },
  } as unknown as XRInputSource;
  return { stick, source, position };
}

function handSource() {
  return {
    handedness: 'left' as XRHandedness,
    hand: { get: (name: string) => (name === 'wrist' ? {} : null) },
    targetRaySpace: {},
  } as unknown as XRInputSource;
}

function makeFrame(sources: XRInputSource[]) {
  const orientation = new THREE.Quaternion();
  return {
    session: { inputSources: sources },
    getViewerPose: () => ({ transform: { position: new THREE.Vector3(), orientation } }),
    getPose: () => ({
      transform: { orientation, position: new THREE.Vector3(0.3, 0, -0.5) },
    }),
    getJointPose: () => ({ transform: { orientation, position: new THREE.Vector3() } }),
  } as unknown as XRFrame;
}

test('requestOpen opens the wheel at the next update and the requested source confirms a wedge', () => {
  const scene = new THREE.Scene();
  const dispatch = vi.fn();
  const menu = createXrRadialMenu(scene, dispatch);
  const items = [
    { id: 'alpha', label: 'Alpha' },
    { id: 'beta', label: 'Beta' },
  ];
  const opener = controller('left');
  const frame = makeFrame([opener.source]);
  let time = 0;
  const ref = {} as XRReferenceSpace;
  const tick = () => {
    time += 1 / 60;
    menu.update(frame, ref, time, items, false);
  };
  menu.requestOpen(opener.source);
  expect(menu.isModal).toBe(false);
  tick();
  expect(menu.isModal).toBe(true);
  for (let i = 0; i < 48; i++) tick();
  // A released stick highlights nothing; tilt toward the first wedge to select it.
  const axes = opener.source.gamepad?.axes as number[];
  axes[2] = 0;
  axes[3] = -1;
  tick();
  menu.handleSelectStart(opener.source);
  expect(menu.handleSelect(opener.source)).toBe(true);
  expect(dispatch).toHaveBeenCalledWith('alpha');
  menu.dispose();
  expect(scene.children).toHaveLength(0);
});

test('requestOpen opens for a hand source like a ring pinch would', () => {
  const scene = new THREE.Scene();
  const dispatch = vi.fn();
  const menu = createXrRadialMenu(scene, dispatch);
  const items = [
    { id: 'alpha', label: 'Alpha' },
    { id: 'beta', label: 'Beta' },
  ];
  const source = handSource();
  const frame = makeFrame([source]);
  let time = 0;
  const ref = {} as XRReferenceSpace;
  const tick = () => {
    time += 1 / 60;
    menu.update(frame, ref, time, items, false);
  };
  menu.requestOpen(source);
  tick();
  expect(menu.isModal).toBe(true);
  for (let i = 0; i < 48; i++) tick();
  // The hand owns the wheel without a stick press, and targets() lists the wedges.
  const byAction = new Map(menu.targets().map((t) => [t.action, t.position]));
  expect([...byAction.keys()].sort()).toEqual(['alpha', 'beta', 'cancel']);
  for (let i = 0; i < 5; i++) tick();
  expect(menu.isModal).toBe(true);
  menu.reset();
  expect(menu.isModal).toBe(false);
  expect(menu.targets()).toEqual([]);
  menu.dispose();
});

test('a requestOpen expires after one second while opening is impossible', () => {
  const scene = new THREE.Scene();
  const dispatch = vi.fn();
  const menu = createXrRadialMenu(scene, dispatch);
  const items = [
    { id: 'alpha', label: 'Alpha' },
    { id: 'beta', label: 'Beta' },
  ];
  const opener = controller('left');
  const frame = makeFrame([opener.source]);
  let time = 1;
  const ref = {} as XRReferenceSpace;
  const tick = (busy: boolean) => {
    time += 1 / 60;
    menu.update(frame, ref, time, items, busy);
  };
  tick(false); // establish previousTime
  menu.requestOpen(opener.source);
  for (let i = 0; i < 61; i++) tick(true); // opening blocked; request survives until past 1 s
  expect(menu.isModal).toBe(false);
  tick(false);
  expect(menu.isModal).toBe(false);
  menu.dispose();
});

test('a requestOpen is dropped when the menu is open or the source leaves the session', () => {
  const scene = new THREE.Scene();
  const dispatch = vi.fn();
  const menu = createXrRadialMenu(scene, dispatch);
  const items = [
    { id: 'alpha', label: 'Alpha' },
    { id: 'beta', label: 'Beta' },
  ];
  const first = controller('left');
  const second = controller('right');
  const frame = makeFrame([first.source, second.source]);
  let time = 0;
  const ref = {} as XRReferenceSpace;
  const tick = () => {
    time += 1 / 60;
    menu.update(frame, ref, time, items, false);
  };
  tick();
  first.stick.pressed = true;
  tick();
  first.stick.pressed = false;
  tick();
  expect(menu.isModal).toBe(true);
  for (let i = 0; i < 48; i++) tick();
  menu.requestOpen(second.source);
  tick();
  expect(menu.isModal).toBe(true);
  expect(menu.targets()).toHaveLength(3);
  // Close and confirm the dropped request does not linger.
  first.stick.pressed = true;
  tick();
  first.stick.pressed = false;
  for (let i = 0; i < 20; i++) tick();
  expect(menu.isModal).toBe(false);
  tick();
  expect(menu.isModal).toBe(false);
  // A request whose source leaves the session clears instead of firing later.
  menu.requestOpen(second.source);
  (frame.session as unknown as { inputSources: XRInputSource[] }).inputSources = [first.source];
  tick();
  expect(menu.isModal).toBe(false);
  tick();
  expect(menu.isModal).toBe(false);
  menu.dispose();
});
