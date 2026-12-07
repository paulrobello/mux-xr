import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { tagAccentMaterial } from './accent-colors';
import { createScalableLabel, updateScalableLabel } from './labels';
import { applyUIEnvironment } from './ui-environment';
import { disposeOwned, markWidgetClose, type SpatialWidget, stackOrder } from './widget';

/** The two clock faces. Each is its own widget kind with its own saved pose. */
export type ClockKind = 'digital-clock' | 'analog-clock';

let nextWidgetId = 1;

const BODY_COLOR = 0x101820;
const FACE_COLOR = 0x182935;
const ACCENT_COLOR = 0x73d6e6;

function setWidgetMetadata(object: THREE.Object3D, widgetId: string, kind: ClockKind): void {
  object.userData.widgetId = widgetId;
  object.userData.widgetKind = kind;
}

function addBox(
  root: THREE.Group,
  geometry: THREE.BoxGeometry,
  material: THREE.MeshStandardMaterial,
  name: string,
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  root.add(mesh);
  return mesh;
}

function digitalText(now: Date): string {
  const hours = now.getHours();
  const suffix = hours >= 12 ? 'PM' : 'AM';
  const hour = hours % 12 || 12;
  return `${hour}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')} ${suffix}`;
}

/**
 * A grabbable clock showing the device's local time. `update(nowMs)` takes epoch milliseconds,
 * so the hands follow the wall clock and a dropped frame never drifts them. `envMap` lights the
 * body and may be shared between widgets, in which case the caller owns it.
 */
export interface ClockWidgetOptions {
  /** Called when the close control is activated; the host removes the widget. */
  onClose?: () => void;
}

export function createClockWidget(
  kind: ClockKind,
  envMap: THREE.Texture | null = null,
  options: ClockWidgetOptions = {},
): SpatialWidget {
  const widgetId = `clock-widget-${nextWidgetId++}`;
  const root = new THREE.Group();
  root.name = widgetId;
  root.position.set(0, 1.45, -1.35);
  root.scale.setScalar(1);
  root.userData.inputAction = 'grabWidget';
  root.userData.scaleLimits = [0.25, 2];
  setWidgetMetadata(root, widgetId, kind);

  const lit = (parameters: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial =>
    applyUIEnvironment(new THREE.MeshStandardMaterial(parameters), envMap);
  const width = kind === 'digital-clock' ? 0.62 : 0.58;
  const height = kind === 'digital-clock' ? 0.24 : 0.58;
  const body = addBox(
    root,
    new THREE.BoxGeometry(width, height, 0.045),
    lit({ color: BODY_COLOR, roughness: 0.62, metalness: 0.32 }),
    'clock-body',
  );
  body.position.z = -0.012;
  body.renderOrder = stackOrder(0);
  body.userData.inputAction = 'grabWidget';
  const face = addBox(
    root,
    new THREE.BoxGeometry(width - 0.035, height - 0.035, 0.025),
    lit({ color: FACE_COLOR, roughness: 0.65, metalness: 0.18 }),
    'clock-face',
  );
  face.position.z = 0.014;
  face.renderOrder = stackOrder(1);
  face.userData.inputAction = 'grabWidget';

  const close = createScalableLabel('×', 0.055, 0.055, { background: '#223946' });
  close.name = 'clock-close';
  close.position.set(width / 2 - 0.055 / 2, height / 2 - 0.055 / 2, 0.04);
  markWidgetClose(close);
  close.userData.helpText = 'Close this clock widget';
  root.add(close);

  const date = new Date();
  let lastSecond = -1;
  let display: THREE.Mesh | undefined;
  let secondHand: THREE.Mesh | undefined;
  let minuteHand: THREE.Mesh | undefined;
  let hourHand: THREE.Mesh | undefined;

  if (kind === 'digital-clock') {
    display = createScalableLabel(digitalText(date), width - 0.08, height - 0.08, {
      background: '#15232b',
    });
    display.name = 'digital-clock-display';
    display.position.z = 0.032;
    display.userData.inputAction = 'grabWidget';
    root.add(display);
  } else {
    const radius = 0.23;
    // One mesh for all twelve markers: each draw costs about 0.02 ms of Quest main thread.
    const placement = new THREE.Object3D();
    const markerGeometries = Array.from({ length: 12 }, (_, index) => {
      const angle = (index * Math.PI * 2) / 12;
      placement.position.set(Math.sin(angle) * radius, Math.cos(angle) * radius, 0.04);
      placement.rotation.z = -angle;
      placement.updateMatrix();
      return new THREE.BoxGeometry(0.012, index % 3 === 0 ? 0.045 : 0.025, 0.012).applyMatrix4(
        placement.matrix,
      );
    });
    const markers = new THREE.Mesh(
      mergeGeometries(markerGeometries),
      tagAccentMaterial(lit({ color: ACCENT_COLOR, roughness: 0.65 }), ACCENT_COLOR),
    );
    for (const geometry of markerGeometries) geometry.dispose();
    markers.name = 'clock-markers';
    markers.renderOrder = stackOrder(2);
    markers.userData.inputAction = 'grabWidget';
    root.add(markers);
    const handMaterial = lit({
      color: 0xe8f7f8,
      roughness: 0.65,
      metalness: 0.15,
    });
    hourHand = addBox(
      root,
      new THREE.BoxGeometry(0.018, 0.13, 0.012),
      handMaterial,
      'clock-hour-hand',
    );
    minuteHand = addBox(
      root,
      new THREE.BoxGeometry(0.012, 0.18, 0.012),
      handMaterial,
      'clock-minute-hand',
    );
    secondHand = addBox(
      root,
      new THREE.BoxGeometry(0.006, 0.21, 0.008),
      tagAccentMaterial(lit({ color: ACCENT_COLOR }), ACCENT_COLOR),
      'clock-second-hand',
    );
    for (const [index, hand] of [hourHand, minuteHand, secondHand].entries()) {
      hand.geometry.translate(0, (hand.geometry as THREE.BoxGeometry).parameters.height / 2, 0);
      hand.position.z = 0.052 + index * 0.006;
      hand.renderOrder = stackOrder(3 + index);
      hand.userData.inputAction = 'grabWidget';
    }
  }

  root.traverse((child) => setWidgetMetadata(child, widgetId, kind));
  root.userData.inputAction = 'grabWidget';
  root.userData.scaleLimits = [0.25, 2];
  root.userData.widgetKind = kind;

  const update = (nowMs: number): void => {
    const second = Math.floor(nowMs / 1000);
    if (second !== lastSecond) {
      date.setTime(nowMs);
      lastSecond = second;
      if (display) updateScalableLabel(display, digitalText(date));
    }
    if (secondHand && minuteHand && hourHand) {
      const fraction = (((nowMs % 1000) + 1000) % 1000) / 1000;
      const secondFraction = date.getSeconds() + fraction;
      secondHand.rotation.z = -(secondFraction / 60) * Math.PI * 2;
      minuteHand.rotation.z = -((date.getMinutes() + secondFraction / 60) / 60) * Math.PI * 2;
      hourHand.rotation.z =
        -(((date.getHours() % 12) + (date.getMinutes() + secondFraction / 60) / 60) / 12) *
        Math.PI *
        2;
    }
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    disposeOwned(root);
    root.clear();
  };
  update(Date.now());
  const activate = (target: THREE.Object3D): void => {
    if (!disposed && target === close) options.onClose?.();
  };
  return { root, update, dispose, activate };
}
