import { createArSession, createXrSession, type XrSessionOptions } from '@par/xr-workspace';
import type * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

class FakeSession extends EventTarget {
  rejectSpaces = new Set<string>();
  readonly requested: string[] = [];
  readonly space = new EventTarget() as unknown as XRReferenceSpace;
  requestReferenceSpace = vi.fn(async (type: string) => {
    this.requested.push(type);
    if (this.rejectSpaces.has(type)) throw new Error(`no ${type}`);
    return this.space;
  });
  end = vi.fn(async () => {
    this.dispatchEvent(new Event('end'));
  });
  enabledFeatures?: string[];
  environmentBlendMode: XREnvironmentBlendMode = 'opaque';
  frameRate?: number;
  supportedFrameRates?: Float32Array;
  updateTargetFrameRate = vi.fn(async (rate: number) => {
    this.frameRate = rate;
  });
}

function setup(options: { rejectSpaces?: string[]; xrOptions?: XrSessionOptions } = {}) {
  const session = new FakeSession();
  for (const type of options.rejectSpaces ?? []) session.rejectSpaces.add(type);
  const requestSession = vi.fn(async (_mode: string, _init?: XRSessionInit) => session);
  const xr = {
    isSessionSupported: vi.fn(async () => true),
    requestSession,
  } as unknown as XRSystem;
  const setSessionGate: { release?: () => void; gate?: Promise<void> } = {};
  const renderer = {
    xr: {
      enabled: false,
      isPresenting: false,
      setReferenceSpaceType: vi.fn(),
      setSession: vi.fn(async () => {
        await setSessionGate.gate;
      }),
      getReferenceSpace: vi.fn(() => session.space),
      setFoveation: vi.fn(),
      setFramebufferScaleFactor: vi.fn(),
    },
  };
  const handlers = { onStart: vi.fn(), onEnd: vi.fn(), onReset: vi.fn() };
  const helper = createXrSession(renderer as unknown as THREE.WebGLRenderer, {
    xr,
    ...handlers,
    ...options.xrOptions,
  });
  return { session, xr, requestSession, renderer, handlers, helper, setSessionGate };
}

const frame = (pose: unknown) => ({ getViewerPose: vi.fn(() => pose) }) as unknown as XRFrame;

/** Makes the session's frame-rate request settle, and report its rate, only when the returned function is called. */
function deferFrameRate(session: FakeSession): () => void {
  let settle = (): void => {};
  session.updateTargetFrameRate.mockImplementation(
    (rate: number) =>
      new Promise<void>((resolve) => {
        settle = () => {
          session.frameRate = rate;
          resolve();
        };
      }),
  );
  return () => settle();
}

describe('supported', () => {
  it('reflects isSessionSupported', async () => {
    const { helper, xr } = setup();
    expect(await helper.supported()).toBe(true);
    vi.mocked(xr.isSessionSupported).mockResolvedValue(false);
    expect(await helper.supported()).toBe(false);
  });

  it('is false without xr and when the query rejects', async () => {
    const renderer = {} as THREE.WebGLRenderer;
    expect(await createXrSession(renderer, { xr: undefined }).supported()).toBe(false);
    const xr = {
      isSessionSupported: vi.fn().mockRejectedValue(new Error('x')),
    } as unknown as XRSystem;
    expect(await createXrSession(renderer, { xr }).supported()).toBe(false);
  });
});

describe('enter', () => {
  it('requests the mode with merged optional features and applies the reference space', async () => {
    const { helper, requestSession, renderer, handlers, session } = setup();
    await helper.enter();
    expect(requestSession).toHaveBeenCalledWith('immersive-vr', {
      optionalFeatures: ['local-floor', 'local', 'hand-tracking'],
    });
    expect(renderer.xr.setReferenceSpaceType).toHaveBeenCalledWith('local-floor');
    expect(renderer.xr.enabled).toBe(true);
    expect(helper.presenting).toBe(true);
    expect(helper.session).toBe(session);
    expect(helper.reference).toBe(session.space);
    expect(handlers.onStart).toHaveBeenCalledWith(session);
  });

  it('falls back to local when local-floor rejects', async () => {
    const { helper, renderer, session } = setup({ rejectSpaces: ['local-floor'] });
    await helper.enter();
    expect(session.requested).toEqual(['local-floor', 'local']);
    expect(renderer.xr.setReferenceSpaceType).toHaveBeenCalledTimes(1);
    expect(renderer.xr.setReferenceSpaceType).toHaveBeenCalledWith('local');
  });

  it('ends the session and rejects when no reference space resolves', async () => {
    const { helper, session, handlers } = setup({ rejectSpaces: ['local-floor', 'local'] });
    await expect(helper.enter()).rejects.toThrow();
    expect(session.end).toHaveBeenCalled();
    expect(helper.presenting).toBe(false);
    expect(handlers.onStart).not.toHaveBeenCalled();
  });

  it('honours mode, reference spaces and optional features', async () => {
    const { helper, requestSession } = setup({
      xrOptions: {
        mode: 'immersive-ar',
        referenceSpaces: ['local'],
        optionalFeatures: ['anchors'],
      },
    });
    await helper.enter();
    expect(requestSession).toHaveBeenCalledWith('immersive-ar', {
      optionalFeatures: ['local', 'anchors'],
    });
  });

  it('shares one request between overlapping calls and resolves at once when presenting', async () => {
    const { helper, requestSession } = setup();
    await Promise.all([helper.enter(), helper.enter()]);
    expect(requestSession).toHaveBeenCalledTimes(1);
    await helper.enter();
    expect(requestSession).toHaveBeenCalledTimes(1);
  });

  it('stays out of presenting and skips onStart when the session ends during setSession', async () => {
    const { helper, handlers, session, renderer, setSessionGate } = setup();
    let release: () => void = () => {};
    setSessionGate.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entering = helper.enter();
    await vi.waitFor(() => expect(renderer.xr.setSession).toHaveBeenCalled());
    session.dispatchEvent(new Event('end'));
    release();
    await entering;
    expect(helper.presenting).toBe(false);
    expect(helper.session).toBeNull();
    expect(handlers.onStart).not.toHaveBeenCalled();
  });
});

describe('session negotiation', () => {
  it('passes required features, depth sensing and a DOM overlay in the init dict', async () => {
    const root = document.createElement('div');
    const depthSensing: XRDepthStateInit = {
      usagePreference: ['gpu-optimized'],
      dataFormatPreference: ['unsigned-short'],
    };
    const { helper, requestSession } = setup({
      xrOptions: {
        mode: 'immersive-ar',
        requiredFeatures: ['anchors'],
        optionalFeatures: ['hand-tracking', 'local'],
        depthSensing,
        domOverlay: root,
      },
    });
    await helper.enter();
    expect(requestSession).toHaveBeenCalledWith('immersive-ar', {
      requiredFeatures: ['anchors'],
      optionalFeatures: ['local-floor', 'local', 'hand-tracking', 'depth-sensing', 'dom-overlay'],
      depthSensing,
      domOverlay: { root },
    });
  });

  it('does not repeat a feature the caller already required', async () => {
    const { helper, requestSession } = setup({
      xrOptions: {
        requiredFeatures: ['depth-sensing'],
        depthSensing: { usagePreference: [], dataFormatPreference: [] },
      },
    });
    await helper.enter();
    expect(requestSession.mock.calls[0][1]?.optionalFeatures).toEqual([
      'local-floor',
      'local',
      'hand-tracking',
    ]);
  });

  it('sets the framebuffer scale before setSession', async () => {
    const { helper, renderer } = setup({ xrOptions: { framebufferScale: 1.4 } });
    await helper.enter();
    expect(renderer.xr.setFramebufferScaleFactor).toHaveBeenCalledWith(1.4);
    expect(renderer.xr.setFramebufferScaleFactor.mock.invocationCallOrder[0]).toBeLessThan(
      renderer.xr.setSession.mock.invocationCallOrder[0],
    );
  });

  it('overrides the framebuffer scale for one entry and falls back to the option', async () => {
    const { helper, renderer } = setup({ xrOptions: { framebufferScale: 1.4 } });
    await helper.enter({ framebufferScale: 0.8 });
    expect(renderer.xr.setFramebufferScaleFactor).toHaveBeenLastCalledWith(0.8);
    await helper.exit();
    await helper.enter();
    expect(renderer.xr.setFramebufferScaleFactor).toHaveBeenLastCalledWith(1.4);
    await helper.exit();
    await helper.enter({ framebufferScale: 1.2 });
    expect(renderer.xr.setFramebufferScaleFactor).toHaveBeenLastCalledWith(1.2);
  });

  it('restores the default scale after a one-entry override without a configured default', async () => {
    const { helper, renderer } = setup();
    await helper.enter({ framebufferScale: 0.8 });
    await helper.exit();
    await helper.enter();
    expect(renderer.xr.setFramebufferScaleFactor.mock.calls).toEqual([[0.8], [1]]);
  });

  it('exposes enabled features, blend mode and passthrough', async () => {
    const { helper, session } = setup();
    session.enabledFeatures = ['local-floor', 'hand-tracking'];
    session.environmentBlendMode = 'alpha-blend';
    expect(helper.features.size).toBe(0);
    expect(helper.blendMode).toBeNull();
    await helper.enter();
    expect([...helper.features]).toEqual(['local-floor', 'hand-tracking']);
    expect(helper.has('hand-tracking')).toBe(true);
    expect(helper.has('anchors')).toBe(false);
    expect(helper.blendMode).toBe('alpha-blend');
    expect(helper.passthrough).toBe(true);
    session.environmentBlendMode = 'opaque';
    expect(helper.passthrough).toBe(false);
    await helper.exit();
    expect(helper.features.size).toBe(0);
  });

  it('falls back to the required features when enabledFeatures is unavailable', async () => {
    const { helper } = setup({ xrOptions: { requiredFeatures: ['anchors'] } });
    await helper.enter();
    expect([...helper.features]).toEqual(['anchors']);
  });

  it('requests the target frame rate, or the nearest supported one', async () => {
    const exact = setup({ xrOptions: { targetFrameRate: 90 } });
    exact.session.supportedFrameRates = new Float32Array([72, 90, 120]);
    await exact.helper.enter();
    expect(exact.session.updateTargetFrameRate).toHaveBeenCalledWith(90);
    expect(exact.helper.frameRate).toBe(90);
    const nearest = setup({ xrOptions: { targetFrameRate: 100 } });
    nearest.session.supportedFrameRates = new Float32Array([72, 90, 120]);
    await nearest.helper.enter();
    expect(nearest.session.updateTargetFrameRate).toHaveBeenCalledWith(90);
    const none = setup({ xrOptions: { targetFrameRate: 90 } });
    await none.helper.enter();
    expect(none.session.updateTargetFrameRate).not.toHaveBeenCalled();
    expect(none.helper.frameRate).toBeNull();
  });

  it('targetFrameRate resolves to the reported rate once the request settles', async () => {
    const { helper, session } = setup({ xrOptions: { targetFrameRate: 90 } });
    session.supportedFrameRates = new Float32Array([72, 90, 120]);
    const settle = deferFrameRate(session);
    await helper.enter();
    let reported: number | null | undefined;
    void helper.targetFrameRate.then((rate) => {
      reported = rate;
    });
    await Promise.resolve();
    expect(reported).toBeUndefined();
    settle();
    await expect(helper.targetFrameRate).resolves.toBe(90);
  });

  it('enter resolves and the session stays presenting when the frame rate request is refused', async () => {
    const { helper, session } = setup({ xrOptions: { targetFrameRate: 72 } });
    session.supportedFrameRates = new Float32Array([72]);
    session.updateTargetFrameRate.mockRejectedValueOnce(new Error('no'));
    await expect(helper.enter()).resolves.toBeUndefined();
    expect(helper.presenting).toBe(true);
  });

  it('targetFrameRate rejects with the device error when the request is refused', async () => {
    const { helper, session } = setup({ xrOptions: { targetFrameRate: 72 } });
    session.supportedFrameRates = new Float32Array([72]);
    session.updateTargetFrameRate.mockRejectedValueOnce(new Error('no'));
    await helper.enter();
    await expect(helper.targetFrameRate).rejects.toThrow('no');
  });

  it('a refused frame rate request raises no unhandled rejection when nobody awaits it', async () => {
    const { helper, session } = setup({ xrOptions: { targetFrameRate: 72 } });
    session.supportedFrameRates = new Float32Array([72]);
    session.updateTargetFrameRate.mockRejectedValueOnce(new Error('no'));
    await helper.enter();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it('targetFrameRate resolves null when the device reports no rate', async () => {
    const noRates = setup({ xrOptions: { targetFrameRate: 90 } });
    await noRates.helper.enter();
    await expect(noRates.helper.targetFrameRate).resolves.toBeNull();
    const unrequested = setup();
    await unrequested.helper.enter();
    await expect(unrequested.helper.targetFrameRate).resolves.toBeNull();
  });

  it('targetFrameRate resolves to the reported rate when the device cannot change it', async () => {
    const { helper, session } = setup({ xrOptions: { targetFrameRate: 90 } });
    session.updateTargetFrameRate = undefined as never;
    session.frameRate = 72;
    await helper.enter();
    await expect(helper.targetFrameRate).resolves.toBe(72);
  });

  it('re-asserts foveation once the frame-rate request settles', async () => {
    const { helper, renderer, session } = setup({ xrOptions: { targetFrameRate: 90 } });
    session.supportedFrameRates = new Float32Array([90]);
    const settle = deferFrameRate(session);
    await helper.enter();
    renderer.xr.setFoveation.mockClear();
    settle();
    await helper.targetFrameRate;
    expect(renderer.xr.setFoveation).toHaveBeenCalledWith(0.5);
  });

  it('honours a per-entry target frame rate', async () => {
    const { helper, session } = setup({ xrOptions: { targetFrameRate: 72 } });
    session.supportedFrameRates = new Float32Array([72, 90]);
    await helper.enter({ targetFrameRate: 90 });
    expect(session.updateTargetFrameRate).toHaveBeenLastCalledWith(90);
    await expect(helper.targetFrameRate).resolves.toBe(90);
    await helper.exit();
    await helper.enter();
    expect(session.updateTargetFrameRate).toHaveBeenLastCalledWith(72);
  });

  it('targetFrameRate resolves null when the session ends before the request settles', async () => {
    const { helper, session } = setup({ xrOptions: { targetFrameRate: 90 } });
    session.supportedFrameRates = new Float32Array([90]);
    const settle = deferFrameRate(session);
    await helper.enter();
    const request = helper.targetFrameRate;
    await helper.exit();
    settle();
    await expect(request).resolves.toBeNull();
  });

  it('setFrameRate requests the nearest supported rate while presenting', async () => {
    const { helper, session } = setup();
    session.supportedFrameRates = new Float32Array([72, 90]);
    await helper.enter();
    await expect(helper.setFrameRate(95)).resolves.toBe(90);
    expect(session.updateTargetFrameRate).toHaveBeenLastCalledWith(90);
    await expect(helper.targetFrameRate).resolves.toBe(90);
  });

  it('setFrameRate resolves null without a presenting session', async () => {
    const { helper, session } = setup();
    await expect(helper.setFrameRate(90)).resolves.toBeNull();
    expect(session.updateTargetFrameRate).not.toHaveBeenCalled();
  });

  it('createArSession requests immersive-ar', async () => {
    const { xr, requestSession, renderer } = setup();
    const ar = createArSession(renderer as unknown as THREE.WebGLRenderer, { xr });
    expect(ar.mode).toBe('immersive-ar');
    await ar.enter();
    expect(requestSession.mock.calls[0][0]).toBe('immersive-ar');
  });
});

describe('foveation', () => {
  it('defaults to 0.5 and applies on enter', async () => {
    const { helper, renderer } = setup();
    expect(helper.foveation).toBe(0.5);
    await helper.enter();
    expect(renderer.xr.setFoveation).toHaveBeenLastCalledWith(0.5);
  });

  it('accepts an initial level and clamps numbers', () => {
    expect(setup({ xrOptions: { foveation: 'high' } }).helper.foveation).toBe(1);
    const { helper } = setup();
    helper.setFoveation(3);
    expect(helper.foveation).toBe(1);
    helper.setFoveation(-1);
    expect(helper.foveation).toBe(0);
  });

  it('is asserted by every update and follows setFoveation', async () => {
    const { helper, renderer } = setup();
    await helper.enter();
    renderer.xr.setFoveation.mockClear();
    helper.update(frame(null));
    helper.update(frame(null));
    expect(renderer.xr.setFoveation.mock.calls).toEqual([[0.5], [0.5]]);
    helper.setFoveation('off');
    expect(renderer.xr.setFoveation).toHaveBeenLastCalledWith(0);
    helper.update(frame(null));
    expect(renderer.xr.setFoveation).toHaveBeenLastCalledWith(0);
    helper.setFoveation(0.25);
    expect(helper.foveation).toBe(0.25);
    helper.update(frame(null));
    expect(renderer.xr.setFoveation).toHaveBeenLastCalledWith(0.25);
  });

  it('applies an entry foveation level and keeps it for later entries', async () => {
    const { helper, renderer } = setup({ xrOptions: { foveation: 'high' } });
    await helper.enter({ foveation: 'off' });
    expect(helper.foveation).toBe(0);
    expect(renderer.xr.setFoveation).toHaveBeenLastCalledWith(0);
    await helper.exit();
    await helper.enter();
    expect(helper.foveation).toBe(0);
  });

  it('does not touch the renderer before presenting', () => {
    const { helper, renderer } = setup();
    helper.setFoveation('low');
    expect(renderer.xr.setFoveation).not.toHaveBeenCalled();
    expect(helper.foveation).toBe(0.25);
  });
});

describe('update', () => {
  it('returns null before entering and the frame pose afterwards', async () => {
    const { helper } = setup();
    expect(helper.update(frame({}))).toBeNull();
    await helper.enter();
    const pose = { transform: {} };
    expect(helper.update(frame(pose))).toBe(pose);
    expect(helper.update(frame(undefined))).toBeNull();
    expect(helper.update()).toBeNull();
  });
});

describe('session events', () => {
  it('clears state and calls onEnd when the session ends', async () => {
    const { helper, handlers, session } = setup();
    await helper.enter();
    await helper.exit();
    expect(session.end).toHaveBeenCalled();
    expect(helper.session).toBeNull();
    expect(helper.reference).toBeNull();
    expect(helper.presenting).toBe(false);
    expect(handlers.onEnd).toHaveBeenCalledTimes(1);
  });

  it('onEnd receives the ended session on the end event, on exit and on dispose', async () => {
    const { helper, handlers, session } = setup();
    await helper.enter();
    session.dispatchEvent(new Event('end'));
    await helper.enter();
    await helper.exit();
    await helper.enter();
    helper.dispose();
    expect(handlers.onEnd.mock.calls).toEqual([[session], [session], [session]]);
  });

  it('calls onReset for reference-space reset events until the session ends', async () => {
    const { helper, handlers, session } = setup();
    await helper.enter();
    session.space.dispatchEvent(new Event('reset'));
    expect(handlers.onReset).toHaveBeenCalledTimes(1);
    session.dispatchEvent(new Event('end'));
    session.space.dispatchEvent(new Event('reset'));
    expect(handlers.onReset).toHaveBeenCalledTimes(1);
  });

  it('swallows errors from exiting an already ended session', async () => {
    const { helper, session } = setup();
    await helper.enter();
    session.end.mockRejectedValueOnce(new Error('ended'));
    await expect(helper.exit()).resolves.toBeUndefined();
  });

  it('dispose ends an active session and fires onEnd exactly once', async () => {
    const { helper, handlers, session } = setup();
    await helper.enter();
    helper.dispose();
    expect(session.end).toHaveBeenCalled();
    expect(helper.presenting).toBe(false);
    expect(helper.session).toBeNull();
    expect(helper.reference).toBeNull();
    expect(handlers.onEnd).toHaveBeenCalledTimes(1);
  });

  it('exit followed by dispose fires onEnd once', async () => {
    const { helper, handlers } = setup();
    await helper.enter();
    void helper.exit();
    helper.dispose();
    await Promise.resolve();
    expect(handlers.onEnd).toHaveBeenCalledTimes(1);
  });

  it('dispose during a pending enter ends the new session without onStart or onEnd', async () => {
    const { helper, handlers, session, renderer, setSessionGate } = setup();
    let release: () => void = () => {};
    setSessionGate.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entering = helper.enter();
    await vi.waitFor(() => expect(renderer.xr.setSession).toHaveBeenCalled());
    helper.dispose();
    release();
    await entering;
    expect(session.end).toHaveBeenCalled();
    expect(handlers.onStart).not.toHaveBeenCalled();
    expect(handlers.onEnd).not.toHaveBeenCalled();
  });

  it('exit during a pending enter cancels the session', async () => {
    const { helper, handlers, session, renderer, setSessionGate } = setup();
    let release: () => void = () => {};
    setSessionGate.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entering = helper.enter();
    await vi.waitFor(() => expect(renderer.xr.setSession).toHaveBeenCalled());
    const exiting = helper.exit();
    release();
    await Promise.all([entering, exiting]);
    expect(session.end).toHaveBeenCalled();
    expect(helper.presenting).toBe(false);
    expect(handlers.onStart).not.toHaveBeenCalled();
    expect(handlers.onEnd).not.toHaveBeenCalled();
    await helper.enter();
    expect(helper.presenting).toBe(true);
  });

  it('exit while the request is still pending cancels before setup', async () => {
    const { helper, handlers, session, requestSession, renderer } = setup();
    let grant: (value: XRSession) => void = () => {};
    requestSession.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          grant = resolve as (value: XRSession) => void;
        }) as never,
    );
    const entering = helper.enter();
    const exiting = helper.exit();
    grant(session as unknown as XRSession);
    await Promise.all([entering, exiting]);
    expect(session.end).toHaveBeenCalled();
    expect(renderer.xr.setSession).not.toHaveBeenCalled();
    expect(handlers.onStart).not.toHaveBeenCalled();
  });

  it('exit called from onStart still ends the session', async () => {
    const { helper, handlers } = setup();
    handlers.onStart.mockImplementation(() => {
      void helper.exit();
    });
    await helper.enter();
    await vi.waitFor(() => expect(helper.presenting).toBe(false));
    expect(handlers.onEnd).toHaveBeenCalledTimes(1);
  });

  it('a failed setSession ends the session without onEnd', async () => {
    const { helper, handlers, session, renderer } = setup();
    renderer.xr.setSession.mockRejectedValueOnce(new Error('broken'));
    await expect(helper.enter()).rejects.toThrow('broken');
    expect(session.end).toHaveBeenCalled();
    expect(handlers.onEnd).not.toHaveBeenCalled();
  });

  it('dispose detaches listeners and turns later calls into no-ops', async () => {
    const { helper, handlers, session, requestSession } = setup();
    await helper.enter();
    helper.dispose();
    session.space.dispatchEvent(new Event('reset'));
    session.dispatchEvent(new Event('end'));
    expect(handlers.onReset).not.toHaveBeenCalled();
    expect(handlers.onEnd).toHaveBeenCalledTimes(1);
    await helper.enter();
    expect(requestSession).toHaveBeenCalledTimes(1);
    expect(helper.update(frame({}))).toBeNull();
  });
});
