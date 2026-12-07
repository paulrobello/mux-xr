import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { loadavg, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchGpuBrowser } from './lib/harness';

// Orbits the eye around the performance gauge in native-GPU Chromium and reads back the pixels
// of its plot, bars, budget line and tone mark, drawn the two ways a host draws a widget: mux XR
// keeps the depth test, and a spatial overlay may drop it and rely on sort order alone.
const SHOTS = process.env.MUX_XR_SHOTS ?? '/tmp/perf-gauge-angles-shots';
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const toolkit = join(repoRoot, 'packages/xr-workspace/src');
const root = mkdtempSync(join(tmpdir(), 'mux-xr-perf-gauge-angles-'));
mkdirSync(SHOTS, { recursive: true });
const entry = join(root, 'perf-gauge-angles-entry.ts');
writeFileSync(
  entry,
  `import * as THREE from ${JSON.stringify(join(repoRoot, 'node_modules/three/build/three.module.js'))};
import { createPerfGaugeWidget, PERF_HISTORY } from ${JSON.stringify(join(toolkit, 'perf-gauge.ts'))};
import { waitForLabelSync } from ${JSON.stringify(join(toolkit, 'labels.ts'))};
import { createUIEnvironment } from ${JSON.stringify(join(toolkit, 'ui-environment.ts'))};
const WIDTH = 960;
const HEIGHT = 600;
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(WIDTH, HEIGHT);
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.style.margin = '0';
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x05080b);
scene.add(new THREE.HemisphereLight(0xdde8f0, 0x1a2228, 1.4));
const sun = new THREE.DirectionalLight(0xffffff, 1.4);
sun.position.set(0.4, 1, 1.2);
scene.add(sun);
const env = createUIEnvironment(renderer);
const camera = new THREE.PerspectiveCamera(20, WIDTH / HEIGHT, 0.1, 1000);
const gl = renderer.getContext();
const info = gl.getExtension('WEBGL_debug_renderer_info');
const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
let widget;
let points = {};
let covered = [];
let shown = {};
let plain = [];
let key = null;
const named = (name) => {
  const object = widget.root.getObjectByName(name);
  if (!object) throw new Error(name + ' missing');
  return object;
};
const materials = (object) => (Array.isArray(object.material) ? object.material : [object.material]);
// What each host does to every mesh of a widget it mounts.
const hosts = {
  mounted(object) {
    if (object.renderOrder < 1) object.renderOrder = 1;
    for (const material of materials(object)) {
      if (!material.transparent) {
        material.transparent = true;
        material.needsUpdate = true;
      }
    }
  },
  overlay(object) {
    if (object.userData.labelTextObject) object.renderOrder = Math.max(object.renderOrder, 1);
    const text = object.userData.labelTextObject;
    if (text) text.renderOrder = Math.max(text.renderOrder, 2);
    for (const material of materials(object)) {
      material.depthTest = false;
      material.depthWrite = false;
      material.transparent = true;
    }
  },
};
const show = async (host) => {
  if (widget) {
    look('real');
    widget.root.removeFromParent();
    widget.dispose();
  }
  widget = createPerfGaugeWidget(env.texture);
  scene.add(widget.root);
  // Bars at half height in the good tone; the FPS below target shows the warning triangle.
  for (let index = 0; index < PERF_HISTORY; index++)
    widget.setPerfSample({ fps: 30, worstFrameMs: 1000 / 72, targetHz: 72 });
  const labels = [];
  widget.root.traverse((object) => {
    if (object.userData.disposeLabel) labels.push(object);
  });
  await Promise.all(labels.map((label) => waitForLabelSync(label)));
  const treat = hosts[host === 'unordered' ? 'overlay' : host];
  widget.root.traverse((object) => {
    if (object.isMesh) treat(object);
  });
  // The control: the same overlay with the gauge's plain meshes back in the default order.
  if (host === 'unordered')
    for (const object of widget.root.children)
      if (object.isMesh && !object.userData.labelTextObject) object.renderOrder = 0;
  const plot = named('perf-gauge-plot');
  const spark = named('perf-gauge-sparkline');
  const budget = named('perf-gauge-budget');
  const dot = named('perf-gauge-tone');
  const warning = named('perf-gauge-warning');
  const vertices = spark.geometry.getAttribute('position').array;
  const corner = (bar, offset) => vertices[bar * 12 + offset];
  const gap = Math.floor(PERF_HISTORY / 2);
  points = {
    plot: plot.position
      .clone()
      .add(new THREE.Vector3(0, plot.geometry.parameters.height / 2 - 0.006, 0)),
    bar: new THREE.Vector3(
      (corner(gap - 1, 0) + corner(gap - 1, 3)) / 2,
      corner(gap - 1, 1) + (corner(gap - 1, 7) - corner(gap - 1, 1)) * 0.4,
      spark.position.z,
    ),
    budget: budget.position.clone().setX((corner(gap - 1, 3) + corner(gap, 0)) / 2),
    tone: (warning.visible ? warning : dot).position.clone(),
  };
  covered = [plot, spark, budget, dot, warning];
  shown = {};
  for (const object of covered) shown[object.name] = object.visible;
  // The body and face render pure blue, which no drawn part is coloured like, so a sample differs
  // from the render without that part exactly when the part is drawn there.
  const face = named('perf-gauge-face');
  key?.dispose();
  key = new THREE.MeshBasicMaterial({
    color: 0x0000ff,
    transparent: true,
    depthTest: face.material.depthTest,
    depthWrite: face.material.depthWrite,
  });
  plain = ['perf-gauge-body', 'perf-gauge-face'].map(named).map((box) => [box, box.material]);
  look('key');
};
const look = (kind) => {
  for (const [box, material] of plain) box.material = kind === 'key' ? key : material;
};
const pose = (pitch, yaw, radius) => {
  const a = THREE.MathUtils.degToRad(pitch);
  const b = THREE.MathUtils.degToRad(yaw);
  camera.position.set(
    radius * Math.cos(a) * Math.sin(b),
    radius * Math.sin(a),
    radius * Math.cos(a) * Math.cos(b),
  );
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const read = () => {
    renderer.render(scene, camera);
    const at = {};
    let left = WIDTH;
    let bottom = HEIGHT;
    let right = 0;
    let top = 0;
    for (const name of Object.keys(points)) {
      const ndc = points[name].clone().project(camera);
      const x = Math.round((ndc.x * 0.5 + 0.5) * WIDTH);
      const y = Math.round((ndc.y * 0.5 + 0.5) * HEIGHT);
      at[name] = [x, y];
      left = Math.min(left, x);
      bottom = Math.min(bottom, y);
      right = Math.max(right, x);
      top = Math.max(top, y);
    }
    left -= 1;
    bottom -= 1;
    right += 1;
    top += 1;
    if (left < 0 || bottom < 0 || right >= WIDTH || top >= HEIGHT) return { offscreen: true };
    const w = right - left + 1;
    const h = top - bottom + 1;
    gl.readPixels(left, bottom, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const colors = {};
    for (const name of Object.keys(at)) {
      const i = ((at[name][1] - bottom) * w + (at[name][0] - left)) * 4;
      colors[name] = [pixels[i], pixels[i + 1], pixels[i + 2]];
    }
    return { offscreen: false, colors };
  };
  const full = read();
  for (const object of covered) object.visible = false;
  const bare = read();
  for (const object of covered) object.visible = shown[object.name];
  renderer.render(scene, camera);
  const names = Object.keys(points);
  if (full.offscreen || bare.offscreen) return { pitch, yaw, radius, offscreen: true, missing: names };
  const missing = names.filter((name) => {
    const gap = Math.hypot(
      full.colors[name][0] - bare.colors[name][0],
      full.colors[name][1] - bare.colors[name][1],
      full.colors[name][2] - bare.colors[name][2],
    );
    return gap < 24;
  });
  return { pitch, yaw, radius, offscreen: false, missing, full: full.colors, bare: bare.colors };
};
const sweep = (radii, pitchStep, yawStep) => {
  const failures = [];
  let poses = 0;
  const started = performance.now();
  for (const radius of radii) {
    for (let pitch = -75; pitch <= 75; pitch += pitchStep) {
      for (let yaw = -75; yaw <= 75; yaw += yawStep) {
        // Past 75 degrees off the normal the budget line is under half a pixel at the far radius.
        const offNormal =
          Math.cos(THREE.MathUtils.degToRad(pitch)) * Math.cos(THREE.MathUtils.degToRad(yaw));
        if (offNormal < Math.cos((5 * Math.PI) / 12) - 1e-9) continue;
        const { missing, offscreen } = pose(pitch, yaw, radius);
        poses += 1;
        if (missing.length) failures.push({ pitch, yaw, radius, offscreen, missing });
      }
    }
  }
  return { poses, failures, ms: performance.now() - started };
};
window.__gauge = {
  renderer: info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : 'unknown',
  show,
  pose,
  sweep,
  look,
};
`,
);
execFileSync('bun', ['build', entry, '--target', 'browser', '--outdir', root], {
  cwd: repoRoot,
  stdio: ['ignore', 'pipe', 'pipe'],
});
const html =
  '<!doctype html><html><head><meta charset="utf-8"></head><body><script type="module" src="./perf-gauge-angles-entry.js"></script></body></html>';
const server = createServer((request, response) => {
  const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
  const send = (type: string, body: string | Buffer): void => {
    response.writeHead(200, { 'content-type': type });
    response.end(body);
  };
  if (path === '/') send('text/html', html);
  else if (path === '/perf-gauge-angles-entry.js')
    send('text/javascript', readFileSync(join(root, 'perf-gauge-angles-entry.js')));
  else if (/^\/fonts\/[A-Za-z0-9-]+\.ttf$/.test(path))
    send('font/ttf', readFileSync(join(repoRoot, 'public', path)));
  else {
    response.writeHead(404);
    response.end();
  }
});
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const address = server.address();
if (!address || typeof address === 'string') throw new Error('No check server address');

type Colors = Record<string, [number, number, number]>;
type Pose = {
  pitch: number;
  yaw: number;
  radius: number;
  offscreen: boolean;
  missing: string[];
  full: Colors;
  bare: Colors;
};
type Failure = Pick<Pose, 'pitch' | 'yaw' | 'radius' | 'offscreen' | 'missing'>;
type Sweep = { poses: number; failures: Failure[]; ms: number };
type GaugePage = Window & {
  __gauge: {
    renderer: string;
    show(host: 'mounted' | 'overlay' | 'unordered'): Promise<void>;
    pose(pitch: number, yaw: number, radius: number): Pose;
    sweep(radii: number[], pitchStep: number, yawStep: number): Sweep;
    look(kind: 'key' | 'real'): void;
  };
};

// Pitch covers the range either side of level in 2.5 degree steps; yaw in 5 degree steps.
const PITCH_STEP = 2.5;
const YAW_STEP = 5;
// The nearest radius keeps the whole gauge in the frame from every pose in the sweep.
const RADII = [1.2, 2.4];
const FRONT = { pitch: 0, yaw: 0, radius: 1.2 };
const ABOVE = { pitch: 20, yaw: 0, radius: 1.2 };
const SIDE = { pitch: 0, yaw: 40, radius: 1.2 };
// Up close, a drawn part differs from the bare face behind it by far more than this.
const SEEN = 40;

const distance = (a: [number, number, number], b: [number, number, number]): number =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Per part: how many poses hide it, and the pitch range at yaw 0. */
const summarize = (failures: Failure[]): Record<string, unknown> => {
  const parts = [...new Set(failures.flatMap((failure) => failure.missing))].sort();
  return Object.fromEntries(
    parts.map((part) => {
      const poses = failures.filter((failure) => failure.missing.includes(part));
      const level = poses.filter((failure) => failure.yaw === 0).map((failure) => failure.pitch);
      return [
        part,
        {
          poses: poses.length,
          smallestAbsPitch: Math.min(...poses.map((failure) => Math.abs(failure.pitch))),
          pitchAtYaw0: level.length ? [Math.min(...level), Math.max(...level)] : null,
        },
      ];
    }),
  );
};

const before = loadavg();
const browser = await launchGpuBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${address.port}/`, { waitUntil: 'load' });
  await page.waitForFunction(() => '__gauge' in window);
  const gauge = {
    show: (host: 'mounted' | 'overlay' | 'unordered') =>
      page.evaluate((host) => (window as unknown as GaugePage).__gauge.show(host), host),
    pose: (spec: { pitch: number; yaw: number; radius: number }) =>
      page.evaluate(
        (spec) => (window as unknown as GaugePage).__gauge.pose(spec.pitch, spec.yaw, spec.radius),
        spec,
      ),
    sweep: () =>
      page.evaluate(
        (spec) =>
          (window as unknown as GaugePage).__gauge.sweep(spec.radii, spec.pitchStep, spec.yawStep),
        { radii: RADII, pitchStep: PITCH_STEP, yawStep: YAW_STEP },
      ),
    look: (kind: 'key' | 'real') =>
      page.evaluate((kind) => (window as unknown as GaugePage).__gauge.look(kind), kind),
    renderer: () => page.evaluate(() => (window as unknown as GaugePage).__gauge.renderer),
  };
  const rendererName = await gauge.renderer();
  const shot = async (name: string): Promise<string> => {
    const path = join(SHOTS, `perf-gauge-angles-${name}.png`);
    await page.screenshot({ path });
    return path;
  };
  const problems: string[] = [];
  const shots: string[] = [];
  const hosts: Record<string, unknown> = {};
  for (const host of ['mounted', 'overlay'] as const) {
    await gauge.show(host);
    const front = await gauge.pose(FRONT);
    for (const [part, colors] of Object.entries(front.full))
      if (distance(colors, front.bare[part] ?? colors) < SEEN)
        problems.push(
          `${host}: the ${part} up close differs too little from the bare face to be seen`,
        );
    await gauge.look('real');
    shots.push(await shot(`${host}-front`));
    if (host === 'overlay') {
      await gauge.pose(ABOVE);
      shots.push(await shot('overlay-from-above'));
    }
    await gauge.look('key');
    const { failures, poses, ms } = await gauge.sweep();
    hosts[host] = {
      poses,
      ms: Math.round(ms),
      hidden: summarize(failures),
      first: failures.slice(0, 4),
    };
    if (failures.length)
      problems.push(
        `${host}: ${failures.length} of ${poses} poses hide a part, first at pitch ${failures[0]?.pitch}, yaw ${failures[0]?.yaw}, ${failures[0]?.radius} m (${failures[0]?.missing.join(', ')}${failures[0]?.offscreen ? ', offscreen' : ''})`,
      );
  }
  // The control: without the gauge's own order, the overlay must lose the plot from above and
  // the tone mark from the side. If it does not, this check cannot see the defect it exists for.
  await gauge.show('unordered');
  const fromAbove = await gauge.pose(ABOVE);
  await gauge.look('real');
  await gauge.pose(ABOVE);
  shots.push(await shot('unordered-from-above'));
  await gauge.look('key');
  const fromSide = await gauge.pose(SIDE);
  const control = { fromAbove: fromAbove.missing, fromSide: fromSide.missing };
  for (const [view, pose, part] of [
    ['from above', fromAbove, 'plot'],
    ['from the side', fromSide, 'tone'],
  ] as const)
    if (!pose.missing.includes(part))
      problems.push(
        `control: in the default order the ${part} still draws ${view}; this check cannot see the defect`,
      );

  const after = loadavg();
  console.log(
    JSON.stringify(
      {
        kind: 'perf-gauge-angles-check',
        renderer: rendererName,
        sweep: {
          pitchYawRange: [-75, 75],
          offNormalMax: 75,
          pitchStep: PITCH_STEP,
          yawStep: YAW_STEP,
          radii: RADII,
        },
        hosts,
        control,
        hostLoad: { before, after },
        shots,
        errors,
        problems,
      },
      null,
      2,
    ),
  );
  if (/swiftshader|llvmpipe/i.test(rendererName))
    throw new Error(`software renderer ${rendererName}; the check needs the GPU`);
  if (errors.length) throw new Error(`page errors: ${errors.join('; ')}`);
  if (problems.length) throw new Error(problems.join('\n'));
} finally {
  await browser.close();
  server.close();
  rmSync(root, { recursive: true, force: true });
}
