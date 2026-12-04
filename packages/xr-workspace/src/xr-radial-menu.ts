import * as THREE from 'three';
import { createHandMenuGesture } from './hand-menu-gesture';
import { PlacementRays, type PlacementRayTarget } from './placement-ray';
import { createPointer } from './pointer';
import { createRadialMenu, type RadialMenu, type RadialMenuItem } from './radial-menu';
import { createStickRadialNavigation, type StickRadialNavigation } from './radial-stick-navigation';

type Choice<Action extends string> = Action | 'cancel';

/** Mount in an XR reference-space scene. Supply available actions each frame and forward selectstart/select. */
export function createXrRadialMenu<Action extends string>(
  scene: THREE.Scene,
  dispatch: (id: Action) => void,
) {
  const root = new THREE.Group();
  root.name = 'xr-radial-menu-host';
  root.scale.setScalar(0.63);
  scene.add(root);
  let menu: RadialMenu<Action> | undefined;
  let nav: StickRadialNavigation<Action, XRInputSource> | undefined;
  let owner: XRInputSource | undefined;
  let layout: readonly RadialMenuItem<Action>[] = [];
  const pressed = new Map<XRInputSource, boolean>();
  // A select can arrive after a second stick click closed the menu that owned its selectstart.
  const triggerStart = new Map<
    XRInputSource,
    { generation: number; action: Choice<Action> | null }
  >();
  const controllerRays = new PlacementRays(scene);
  controllerRays.group.name = 'wheel-controller-rays';
  const rayActions = new Map<XRInputSource, Choice<Action>>();
  const gesture = createHandMenuGesture();
  const pointer = createPointer();
  const aim = new THREE.Object3D();
  const sources: XRInputSource[] = [];
  const beams: PlacementRayTarget[] = [];
  const beamPool: PlacementRayTarget[] = [];
  const dot = new THREE.Mesh(
    new THREE.SphereGeometry(0.0035, 10, 8),
    new THREE.MeshBasicMaterial({ color: 0xffd091, depthTest: false, depthWrite: false }),
  );
  dot.visible = false;
  dot.renderOrder = 1001;
  scene.add(dot);
  let handHover: Choice<Action> | null = null;
  let selecting: XRInputSource | undefined;
  let generation = 0;
  let previousTime: number | undefined;
  let disposed = false;
  // An opening asked for by the host (a wrist button), honoured on the next update that allows it.
  let requested: { source: XRInputSource; time: number } | undefined;

  function close() {
    menu?.close();
    nav?.reset();
    owner = undefined;
    handHover = null;
    selecting = undefined;
    rayActions.clear();
    controllerRays.clear();
    dot.visible = false;
  }
  function open(source: XRInputSource) {
    owner = source;
    generation++;
    for (const press of triggerStart.values()) press.generation = -1;
    menu?.open();
  }
  function discardMenu() {
    close();
    menu?.root.removeFromParent();
    menu?.dispose();
    menu = undefined;
    nav = undefined;
    layout = [];
  }
  function prepare(items: readonly RadialMenuItem<Action>[]) {
    discardMenu();
    layout = items;
    menu = createRadialMenu({ items });
    root.add(menu.root);
    nav = createStickRadialNavigation({
      menu,
      items: items.map((item) => item.id),
      onOpen: open,
      onClose: close,
    });
  }
  function matchesLayout(items: readonly RadialMenuItem<Action>[]) {
    return (
      items === layout ||
      (items.length === layout.length &&
        items.every((item, i) => item.id === layout[i].id && item.label === layout[i].label))
    );
  }
  function reset() {
    discardMenu();
    requested = undefined;
    gesture.reset();
    pressed.clear();
    triggerStart.clear();
    previousTime = undefined;
  }
  return {
    get isModal() {
      return menu?.root.visible === true;
    },
    update(
      frame: XRFrame,
      reference: XRReferenceSpace,
      time: number,
      items: readonly RadialMenuItem<Action>[],
      busy: boolean,
    ) {
      if (disposed) return;
      const dt =
        previousTime === undefined ? 0 : THREE.MathUtils.clamp(time - previousTime, 0, 0.1);
      previousTime = time;
      menu?.update(dt);
      const sameLayout = matchesLayout(items);
      if (menu?.isOpen && !sameLayout) close();
      let opening: XRInputSource | undefined;
      let gripHeld = busy;
      let sticksDown = 0;
      sources.length = 0;
      for (const source of frame.session.inputSources) sources.push(source);
      for (const source of sources) {
        const pad = source.gamepad;
        if (!pad || source.hand || !source.gripSpace || !pad.buttons[3]) continue;
        gripHeld ||= !!pad.buttons[1]?.pressed;
        const down = pad.buttons[3].pressed;
        if (down) sticksDown++;
        if (pressed.get(source) === false && down && !opening) opening = source;
        pressed.set(source, down);
      }
      for (const source of pressed.keys()) {
        if (!sources.includes(source)) {
          pressed.delete(source);
          triggerStart.delete(source);
          if (selecting === source) selecting = undefined;
        }
      }
      const toggle = gesture.update(frame, reference, time, !gripHeld && (!owner || !!owner.hand));
      if (owner && !sources.includes(owner)) close();
      const handPose = owner?.hand && frame.getPose(owner.targetRaySpace, reference);
      if (owner?.hand) {
        const wrist = owner.hand.get('wrist');
        if (toggle === owner || !wrist || !frame.getJointPose?.(wrist, reference)) close();
      } else if (
        owner &&
        (!pressed.has(owner) || !owner.gripSpace || !frame.getPose(owner.gripSpace, reference))
      ) {
        close();
      }
      if (
        requested &&
        (menu?.root.visible || time - requested.time > 1 || !sources.includes(requested.source))
      )
        requested = undefined;
      const candidate =
        requested?.source ?? (sticksDown === 0 ? toggle : sticksDown === 1 ? opening : undefined);
      if (!menu?.root.visible && candidate && !gripHeld && items.length >= 2) {
        const viewer = frame.getViewerPose(reference);
        if (
          !viewer ||
          (!candidate.hand &&
            (!candidate.gripSpace || !frame.getPose(candidate.gripSpace, reference)))
        )
          return;
        if (!menu || !sameLayout) prepare(items);
        root.quaternion.copy(viewer.transform.orientation);
        root.position
          .set(0, -0.035, -0.56)
          .applyQuaternion(root.quaternion)
          .add(viewer.transform.position);
        if (candidate.hand) open(candidate);
        else {
          nav?.update(candidate, { pressed: false, x: 0, y: 0 });
          nav?.update(candidate, { pressed: true, x: 0, y: 0 });
        }
        requested = undefined;
      }
      if (owner?.hand && menu?.interactive && handPose) {
        aim.position.copy(handPose.transform.position);
        aim.quaternion.copy(handPose.transform.orientation);
        root.updateWorldMatrix(true, true);
        const hit = pointer.castFrom(aim, [menu.root]);
        handHover = hit ? menu.actionAt(hit.object) : null;
        dot.visible = !!hit && handHover !== null;
        if (hit) dot.position.copy(hit.point);
        menu.setHovered(
          selecting === owner ? (triggerStart.get(owner)?.action ?? null) : handHover,
        );
      } else if (owner?.hand && !handPose) {
        dot.visible = false;
        handHover = null;
        menu?.setHovered(null);
      } else if (!owner?.hand && owner?.gamepad && menu?.isOpen) {
        const pad = owner.gamepad,
          i = pad.axes.length >= 4 ? 2 : 0;
        nav?.update(owner, {
          pressed: pad.buttons[3].pressed,
          x: pad.axes[i] ?? 0,
          y: pad.axes[i + 1] ?? 0,
        });
        if (menu.interactive) {
          root.updateWorldMatrix(true, true);
          beams.length = 0;
          rayActions.clear();
          for (const source of sources) {
            if (source.hand || !source.gamepad) continue;
            const pose = frame.getPose(source.targetRaySpace, reference);
            if (!pose) continue;
            aim.position.copy(pose.transform.position);
            aim.quaternion.copy(pose.transform.orientation);
            const hit = pointer.castFrom(aim, [menu.root]);
            const action = hit && menu.actionAt(hit.object);
            if (action) rayActions.set(source, action);
            if (!beamPool[beams.length])
              beamPool.push({
                source,
                origin: new THREE.Vector3(),
                direction: new THREE.Vector3(),
                distance: 0,
                contact: false,
                valid: true,
              });
            const beam = beamPool[beams.length];
            beam.source = source;
            beam.origin.copy(aim.position);
            beam.direction.set(0, 0, -1).applyQuaternion(aim.quaternion);
            beam.distance = hit?.distance ?? 0.8;
            beam.contact = !!action;
            beams.push(beam);
          }
          controllerRays.update(beams);
          // The owner's trigger confirms this, so the highlight shows exactly what it would select.
          const hovered = nav?.selectionFor(owner, rayActions.get(owner) ?? null) ?? 'cancel';
          menu.setHovered(selecting ? (triggerStart.get(selecting)?.action ?? null) : hovered);
        }
      }
    },
    handleSelectStart(source: XRInputSource) {
      if (disposed) return;
      const aimed = rayActions.get(source);
      const eligible = menu?.interactive && (source === owner || aimed !== undefined);
      const action = owner?.hand ? handHover : nav?.selectionFor(source, aimed ?? null);
      triggerStart.set(source, {
        generation: menu?.root.visible ? (eligible ? generation : -1) : 0,
        action: action ?? null,
      });
      if (eligible) selecting = source;
    },
    handleSelect(source: XRInputSource) {
      const press = triggerStart.get(source);
      triggerStart.delete(source);
      if (selecting === source) selecting = undefined;
      if (!menu?.root.visible && !press?.generation) return false;
      if (menu?.interactive && press?.generation === generation) {
        if (owner?.hand && !press.action) return true;
        close();
        if (press.action && press.action !== 'cancel') dispatch(press.action);
      }
      return true;
    },
    /** Opens the wheel for `source` at the next update, as a stick click or ring pinch would. */
    requestOpen(source: XRInputSource) {
      if (!disposed) requested = { source, time: previousTime ?? 0 };
    },
    /** World positions of the open wheel's wedges and cancel hub, for diagnostics. */
    targets(): { action: Choice<Action>; position: THREE.Vector3 }[] {
      const found = new Map<Choice<Action>, THREE.Vector3>();
      if (!menu?.root.visible) return [];
      menu.root.updateWorldMatrix(true, true);
      menu.root.traverse((object) => {
        const action = (object as THREE.Mesh).isMesh ? menu?.actionAt(object) : null;
        if (action && !found.has(action))
          found.set(action, new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3()));
      });
      return [...found].map(([action, position]) => ({ action, position }));
    },
    reset,
    dispose() {
      if (disposed) return;
      disposed = true;
      reset();
      root.removeFromParent();
      dot.removeFromParent();
      dot.geometry.dispose();
      dot.material.dispose();
      controllerRays.dispose();
    },
  };
}
