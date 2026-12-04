/**
 * The selectable scene backgrounds: the one table the id list, picker labels, thumbnails, settings
 * select and environment loaders derive from. The loaders come from the library's own table, whose
 * module has no runtime imports, so nothing here imports Three.js at load time and `contracts.ts`
 * can build on it: a world's code arrives through a lazy `import()` the first time it is selected. Saved settings hold these ids as strings, so an id must never change. An entry
 * without `load` is drawn by the scene itself.
 */
import type { EnvironmentFactory } from '@par/xr-workspace';
import { ENVIRONMENT_LOADERS } from '@par/xr-workspace/environments/loaders';

export interface BackgroundDescriptor {
  readonly id: string;
  readonly label: string;
  /** Fetches the world's factory; absent for backgrounds the scene draws itself. */
  readonly load?: () => Promise<EnvironmentFactory>;
}

export const BACKGROUNDS = [
  { id: 'black', label: 'Black' },
  { id: 'gradient', label: 'Gradient' },
  { id: 'observatory', label: 'Observatory' },
  { id: 'hangar', label: 'Hangar deck', load: ENVIRONMENT_LOADERS.hangar.load },
  { id: 'deep-water', label: 'Deep-water station', load: ENVIRONMENT_LOADERS['deep-water'].load },
  { id: 'studio', label: 'Minimal studio', load: ENVIRONMENT_LOADERS.studio.load },
  { id: 'desert', label: 'Desert night', load: ENVIRONMENT_LOADERS.desert.load },
  { id: 'aurora', label: 'Aurora tundra', load: ENVIRONMENT_LOADERS.aurora.load },
  { id: 'koi', label: 'Koi garden', load: ENVIRONMENT_LOADERS.koi.load },
  { id: 'summit', label: 'Cloud summit', load: ENVIRONMENT_LOADERS.summit.load },
  { id: 'rooftop', label: 'Rain rooftop', load: ENVIRONMENT_LOADERS.rooftop.load },
] as const satisfies readonly BackgroundDescriptor[];

export type BackgroundId = (typeof BACKGROUNDS)[number]['id'];

export function backgroundThumbnail(id: BackgroundId): string {
  return `/assets/backgrounds/${id}.webp`;
}
