import {
  notifyPreferencesChanged,
  readPreferencesUpdatedAt,
  writePreferencesUpdatedAt,
} from "./preference-events";
import {
  DEFAULT_REFRESH,
  isRefreshInterval,
  readStoredRefreshInterval,
  writeStoredRefreshInterval,
  type RefreshInterval,
} from "./refresh-interval";
import { readFilterPanelOpen, writeFilterPanelOpen } from "./reporters";
import { getStoredTheme, setStoredTheme, type Theme } from "./theme";
import { isWatchedAsset, listWatched, replaceWatchlist, type WatchedAsset } from "./watchlist";

export const PREFERENCES_VERSION = 1 as const;
export const PREFERENCE_DATA_PREFIX = "plimsoll:prefs:";
/** Raw bytes per ManageData value: 48 bytes encode to 64 base64 characters. */
export const PREFERENCE_CHUNK_BYTES = 48;
export const MAX_PREFERENCE_CHUNKS = 8;
export const MAX_PREFERENCES_BYTES = PREFERENCE_CHUNK_BYTES * MAX_PREFERENCE_CHUNKS;

export type PreferencesStorage = Pick<Storage, "getItem" | "setItem">;

/** The settings that sync between devices. */
export interface UserPreferences {
  version: typeof PREFERENCES_VERSION;
  /** Unix milliseconds when these preferences last changed. */
  updatedAt: number;
  theme: Theme;
  refreshInterval: RefreshInterval;
  watchlist: WatchedAsset[];
  reporterFiltersOpen: boolean | null;
}

/** Invalid, oversized or unreadable synced preferences. */
export class PreferencesError extends Error {
  override name = "PreferencesError";
}

function defaultStorage(): PreferencesStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function defaultPreferences(updatedAt = 0): UserPreferences {
  return {
    version: PREFERENCES_VERSION,
    updatedAt,
    theme: "system",
    refreshInterval: DEFAULT_REFRESH,
    watchlist: [],
    reporterFiltersOpen: null,
  };
}

/** Current preferences for this browser. Never throws on blocked storage. */
export function readPreferences(
  storage: PreferencesStorage | null = defaultStorage(),
): UserPreferences {
  if (!storage) return defaultPreferences(0);
  return {
    version: PREFERENCES_VERSION,
    updatedAt: readPreferencesUpdatedAt(storage),
    theme: getStoredTheme(storage) ?? "system",
    refreshInterval: readStoredRefreshInterval(storage),
    watchlist: listWatched(storage),
    reporterFiltersOpen: readFilterPanelOpen(storage),
  };
}

function normalizeWatchlist(value: unknown): WatchedAsset[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isWatchedAsset).map((item) => ({
    sac: item.sac,
    code: item.code,
    thresholdBps: item.thresholdBps,
    addedAt: item.addedAt,
  }));
}

/** Validate a preferences object from storage or the network. Null when unusable. */
export function normalizePreferences(value: unknown): UserPreferences | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;
  if (raw.version !== PREFERENCES_VERSION) return null;
  const updatedAt =
    typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt)
      ? Math.max(0, Math.floor(raw.updatedAt))
      : null;
  if (updatedAt === null) return null;
  const theme: Theme =
    raw.theme === "light" || raw.theme === "dark" || raw.theme === "system" ? raw.theme : "system";
  const refreshValue = typeof raw.refreshInterval === "string" ? raw.refreshInterval : null;
  const refreshInterval = isRefreshInterval(refreshValue) ? refreshValue : DEFAULT_REFRESH;
  const reporterFiltersOpen =
    typeof raw.reporterFiltersOpen === "boolean" ? raw.reporterFiltersOpen : null;
  return {
    version: PREFERENCES_VERSION,
    updatedAt,
    theme,
    refreshInterval,
    watchlist: normalizeWatchlist(raw.watchlist),
    reporterFiltersOpen,
  };
}

/** Write every preference to local storage and notify mounted hooks. */
export function writePreferences(
  preferences: UserPreferences,
  storage: PreferencesStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  setStoredTheme(preferences.theme, storage);
  writeStoredRefreshInterval(preferences.refreshInterval, storage);
  replaceWatchlist(preferences.watchlist, storage);
  if (preferences.reporterFiltersOpen !== null) {
    writeFilterPanelOpen(storage, preferences.reporterFiltersOpen);
  }
  writePreferencesUpdatedAt(preferences.updatedAt, storage);
  notifyPreferencesChanged();
}

/** Validate then apply synced preferences; throws PreferencesError if invalid. */
export function applyPreferences(
  value: unknown,
  storage: PreferencesStorage | null = defaultStorage(),
): UserPreferences {
  const normalized = normalizePreferences(value);
  if (!normalized) throw new PreferencesError("The synced preferences are not valid.");
  writePreferences(normalized, storage);
  return normalized;
}

export type PreferenceSource = "local" | "remote";

export interface PreferenceMerge {
  preferences: UserPreferences;
  source: PreferenceSource;
}

/** Newer timestamp wins; ties keep the local copy. */
export function mergePreferences(
  local: UserPreferences,
  remote: UserPreferences,
): PreferenceMerge {
  if (remote.updatedAt > local.updatedAt) return { preferences: remote, source: "remote" };
  return { preferences: local, source: "local" };
}

interface PackedPreferences {
  v: 1;
  u: number;
  t: Theme;
  r: RefreshInterval;
  w: [string, string, number, number][];
  f?: boolean;
}

function toPacked(preferences: UserPreferences): PackedPreferences {
  const watchlist: [string, string, number, number][] = [];
  for (const item of preferences.watchlist) {
    watchlist.push([item.sac, item.code, item.thresholdBps, item.addedAt]);
  }
  const packed: PackedPreferences = {
    v: PREFERENCES_VERSION,
    u: Math.floor(preferences.updatedAt),
    t: preferences.theme,
    r: preferences.refreshInterval,
    w: watchlist,
  };
  if (preferences.reporterFiltersOpen !== null) {
    packed.f = preferences.reporterFiltersOpen;
  }
  return packed;
}

/** Compact JSON bytes for storage in Stellar account data. */
export function encodePreferences(preferences: UserPreferences): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(toPacked(preferences)));
}

function parsePackedWatch(value: unknown): WatchedAsset | null {
  if (!Array.isArray(value) || value.length < 4) return null;
  const [sac, code, thresholdBps, addedAt] = value;
  if (
    typeof sac !== "string" ||
    typeof code !== "string" ||
    typeof thresholdBps !== "number" ||
    !Number.isFinite(thresholdBps) ||
    typeof addedAt !== "number" ||
    !Number.isFinite(addedAt)
  ) {
    return null;
  }
  return { sac, code, thresholdBps, addedAt };
}

export function decodePreferences(bytes: Uint8Array): UserPreferences {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new PreferencesError("The saved preferences could not be read.");
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new PreferencesError("The saved preferences could not be read.");
  }
  const raw = parsed as Record<string, unknown>;
  if (raw.v !== PREFERENCES_VERSION) {
    throw new PreferencesError("The saved preferences use an unsupported version.");
  }
  const updatedAt =
    typeof raw.u === "number" && Number.isFinite(raw.u) ? Math.max(0, Math.floor(raw.u)) : null;
  if (updatedAt === null) throw new PreferencesError("The saved preferences have no timestamp.");
  const theme: Theme =
    raw.t === "light" || raw.t === "dark" || raw.t === "system" ? raw.t : "system";
  const refreshValue = typeof raw.r === "string" ? raw.r : null;
  const refreshInterval = isRefreshInterval(refreshValue) ? refreshValue : DEFAULT_REFRESH;
  const watchlist: WatchedAsset[] = [];
  if (Array.isArray(raw.w)) {
    for (const item of raw.w) {
      const parsedItem = parsePackedWatch(item);
      if (parsedItem) watchlist.push(parsedItem);
    }
  }
  const reporterFiltersOpen = typeof raw.f === "boolean" ? raw.f : null;
  return {
    version: PREFERENCES_VERSION,
    updatedAt,
    theme,
    refreshInterval,
    watchlist,
    reporterFiltersOpen,
  };
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array {
  let binary: string;
  try {
    binary = atob(value);
  } catch {
    throw new PreferencesError("The saved preferences are not valid base64.");
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

/** Split encoded preferences into chunks that fit a Stellar ManageData value. */
export function chunkPreferences(bytes: Uint8Array): Uint8Array[] {
  if (bytes.length > MAX_PREFERENCES_BYTES) {
    throw new PreferencesError(
      "Preferences are too large to sync. Remove some watched assets and try again.",
    );
  }
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < bytes.length; offset += PREFERENCE_CHUNK_BYTES) {
    chunks.push(bytes.slice(offset, offset + PREFERENCE_CHUNK_BYTES));
  }
  return chunks;
}

export interface PreferenceDataChunk {
  name: string;
  value: string;
}

/** Named base64 chunks for Stellar account data entries. */
export function preferenceDataChunks(preferences: UserPreferences): PreferenceDataChunk[] {
  const chunks = chunkPreferences(encodePreferences(preferences));
  return chunks.map((chunk, index) => ({
    name: `${PREFERENCE_DATA_PREFIX}${index}`,
    value: bytesToBase64(chunk),
  }));
}

export function decodePreferenceValues(values: readonly string[]): UserPreferences {
  if (values.length === 0) throw new PreferencesError("No saved preferences were found.");
  if (values.length > MAX_PREFERENCE_CHUNKS) {
    throw new PreferencesError("The saved preferences use too many data entries.");
  }
  const chunks = values.map(base64ToBytes);
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  if (total > MAX_PREFERENCES_BYTES) {
    throw new PreferencesError("The saved preferences are too large.");
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return decodePreferences(bytes);
}
