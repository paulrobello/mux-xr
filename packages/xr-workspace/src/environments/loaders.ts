import type { EnvironmentFactory } from '../environment';

/**
 * The built-in environments, each fetched as its own chunk the first time it is selected. This
 * module has no runtime imports, so a host can build its background table from it without pulling
 * Three.js into its entry bundle.
 */
export const ENVIRONMENT_LOADERS = {
  hangar: {
    load: (): Promise<EnvironmentFactory> =>
      import('./hangar-deck').then((m) => m.createHangarDeckEnvironment),
  },
  'deep-water': {
    load: (): Promise<EnvironmentFactory> =>
      import('./deep-water').then((m) => m.createDeepWaterEnvironment),
  },
  studio: {
    load: (): Promise<EnvironmentFactory> =>
      import('./minimal-studio').then((m) => m.createMinimalStudioEnvironment),
  },
  desert: {
    load: (): Promise<EnvironmentFactory> =>
      import('./desert-night').then((m) => m.createDesertNightEnvironment),
  },
  aurora: {
    load: (): Promise<EnvironmentFactory> =>
      import('./aurora-tundra').then((m) => m.createAuroraTundraEnvironment),
  },
  rooftop: {
    load: (): Promise<EnvironmentFactory> =>
      import('./rain-rooftop').then((m) => m.createRainRooftopEnvironment),
  },
  summit: {
    load: (): Promise<EnvironmentFactory> =>
      import('./cloud-summit').then((m) => m.createCloudSummitEnvironment),
  },
  koi: {
    load: (): Promise<EnvironmentFactory> =>
      import('./koi-garden').then((m) => m.createKoiGardenEnvironment),
  },
} as const;
