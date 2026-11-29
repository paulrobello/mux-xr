import type { BackgroundMode } from '../contracts';
import { validPose } from '../pose-validation';
import type { SavedUIPose } from './ui-poses';

/** One pane's saved placement inside a named layout. */
export interface NamedLayoutPane {
  paneId: string;
  workspaceId: string;
  sessionId: string;
  windowId: string;
  title?: string;
  pose?: SavedUIPose;
  /** Terminal text zoom multiplier saved with the pane. */
  fontZoom?: number;
  /** Terminal glass opacity saved with the pane. */
  glassOpacity?: number;
}

/** The stored record for one layout name. */
export interface NamedLayout {
  version: 1;
  name: string;
  background: BackgroundMode | null;
  panes: NamedLayoutPane[];
}

/** What layout pickers show without carrying the full pane array. */
export interface NamedLayoutSummary {
  name: string;
  paneCount: number;
  background: BackgroundMode | null;
}

/** The layout payload `save` takes; the name and version live outside it. */
export interface NamedLayoutDraft {
  panes: NamedLayoutPane[];
  background: BackgroundMode | null;
}

export const NAMED_LAYOUTS_STORAGE_KEY_PREFIX = 'mux-xr:named-layouts:v1:';
const VERSION = 1;
const MAX_NAME_LENGTH = 64;
const MAX_LAYOUTS = 20;
const MAX_LAYOUT_PANES = 64;

function validName(name: string): boolean {
  const trimmed = name.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_NAME_LENGTH;
}

function validPane(value: unknown): value is NamedLayoutPane {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<NamedLayoutPane>;
  return (
    typeof candidate.paneId === 'string' &&
    candidate.paneId.length > 0 &&
    typeof candidate.workspaceId === 'string' &&
    candidate.workspaceId.length > 0 &&
    typeof candidate.sessionId === 'string' &&
    candidate.sessionId.length > 0 &&
    typeof candidate.windowId === 'string' &&
    candidate.windowId.length > 0 &&
    (candidate.title === undefined || typeof candidate.title === 'string') &&
    (candidate.pose === undefined || validPose(candidate.pose, 100)) &&
    (candidate.fontZoom === undefined ||
      (typeof candidate.fontZoom === 'number' &&
        Number.isFinite(candidate.fontZoom) &&
        candidate.fontZoom >= 0.5 &&
        candidate.fontZoom <= 3)) &&
    (candidate.glassOpacity === undefined ||
      (typeof candidate.glassOpacity === 'number' &&
        Number.isFinite(candidate.glassOpacity) &&
        candidate.glassOpacity >= 0.1 &&
        candidate.glassOpacity <= 1))
  );
}

function validBackground(value: unknown): value is BackgroundMode | null {
  return value === null || typeof value === 'string';
}

function validLayout(value: unknown): value is NamedLayout {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<NamedLayout>;
  return (
    candidate.version === VERSION &&
    typeof candidate.name === 'string' &&
    validName(candidate.name) &&
    validBackground(candidate.background) &&
    Array.isArray(candidate.panes) &&
    candidate.panes.length > 0 &&
    candidate.panes.length <= MAX_LAYOUT_PANES &&
    candidate.panes.every(validPane)
  );
}

function clonePane(pane: NamedLayoutPane): NamedLayoutPane {
  return {
    paneId: pane.paneId,
    workspaceId: pane.workspaceId,
    sessionId: pane.sessionId,
    windowId: pane.windowId,
    ...(pane.title === undefined ? {} : { title: pane.title }),
    ...(pane.pose
      ? {
          pose: {
            position: [...pane.pose.position] as SavedUIPose['position'],
            quaternion: [...pane.pose.quaternion] as SavedUIPose['quaternion'],
            scale: pane.pose.scale,
          },
        }
      : {}),
    ...(pane.fontZoom === undefined ? {} : { fontZoom: pane.fontZoom }),
    ...(pane.glassOpacity === undefined ? {} : { glassOpacity: pane.glassOpacity }),
  };
}

function cloneLayout(layout: NamedLayout): NamedLayout {
  return {
    version: VERSION,
    name: layout.name,
    background: layout.background,
    panes: layout.panes.map(clonePane),
  };
}

function readLayouts(storage: Storage, serverKey: string): NamedLayout[] {
  try {
    const raw = storage.getItem(
      `${NAMED_LAYOUTS_STORAGE_KEY_PREFIX}${encodeURIComponent(serverKey)}`,
    );
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return [];
    const candidate = parsed as { version?: unknown; layouts?: unknown };
    if (candidate.version !== VERSION || !Array.isArray(candidate.layouts)) return [];
    return candidate.layouts.filter(validLayout).map(cloneLayout);
  } catch {
    return [];
  }
}

function writeLayouts(storage: Storage, serverKey: string, layouts: NamedLayout[]): boolean {
  try {
    storage.setItem(
      `${NAMED_LAYOUTS_STORAGE_KEY_PREFIX}${encodeURIComponent(serverKey)}`,
      JSON.stringify({ version: VERSION, layouts: layouts.map(cloneLayout) }),
    );
    return true;
  } catch {
    return false;
  }
}

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export interface NamedLayoutsStore {
  save(serverKey: string, name: string, layout: NamedLayoutDraft): boolean;
  list(serverKey: string): NamedLayoutSummary[];
  read(serverKey: string, name: string): NamedLayout | null;
  remove(serverKey: string, name: string): boolean;
}

export function createNamedLayoutsStore(
  storage: Storage | null = defaultStorage(),
): NamedLayoutsStore {
  return {
    save(serverKey, name, layout) {
      if (!storage || !validName(name) || !validBackground(layout?.background)) return false;
      if (!Array.isArray(layout.panes) || layout.panes.length === 0) return false;
      if (!layout.panes.every(validPane) || layout.panes.length > MAX_LAYOUT_PANES) return false;
      const layouts = readLayouts(storage, serverKey);
      const trimmed = name.trim();
      const existing = layouts.findIndex((entry) => entry.name === trimmed);
      if (existing < 0 && layouts.length >= MAX_LAYOUTS) return false;
      const record: NamedLayout = {
        version: VERSION,
        name: trimmed,
        background: layout.background,
        panes: layout.panes.map(clonePane),
      };
      if (existing >= 0) layouts[existing] = record;
      else layouts.push(record);
      return writeLayouts(storage, serverKey, layouts);
    },
    list(serverKey) {
      if (!storage) return [];
      return readLayouts(storage, serverKey).map((layout) => ({
        name: layout.name,
        paneCount: layout.panes.length,
        background: layout.background,
      }));
    },
    read(serverKey, name) {
      if (!storage) return null;
      const layouts = readLayouts(storage, serverKey);
      const trimmed = name.trim();
      return layouts.find((layout) => layout.name === trimmed) ?? null;
    },
    remove(serverKey, name) {
      if (!storage) return false;
      const layouts = readLayouts(storage, serverKey);
      const trimmed = name.trim();
      const existing = layouts.findIndex((layout) => layout.name === trimmed);
      if (existing < 0) return false;
      layouts.splice(existing, 1);
      return writeLayouts(storage, serverKey, layouts);
    },
  };
}
