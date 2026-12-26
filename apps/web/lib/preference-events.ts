/**
 * Shared notification for preference changes. Theme, refresh interval,
 * watchlist and filter-panel controls write their own localStorage keys;
 * synced preferences write all of them at once. A single event lets every
 * live hook re-read its key after a sync without a reload.
 */
export const PREFERENCES_CHANGE_EVENT = "plimsoll:preferences-changed";
export const PREFERENCES_UPDATED_KEY = "plimsoll:preferences:updated-at";

type Readable = Pick<Storage, "getItem">;
type Writable = Pick<Storage, "setItem">;

function defaultStore(): (Readable & Writable) | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Tell mounted hooks to re-read their stored preference. */
export function notifyPreferencesChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(PREFERENCES_CHANGE_EVENT));
}

/** Record when preferences were last changed locally. */
export function touchPreferences(now = Date.now(), storage?: Writable | null): void {
  try {
    const target = storage ?? defaultStore();
    target?.setItem(PREFERENCES_UPDATED_KEY, String(Math.floor(now)));
  } catch {
    // Storage blocked or full: the preference still applies this session.
  }
}

/** Unix milliseconds of the last local or synced change, or 0 when unknown. */
export function readPreferencesUpdatedAt(storage?: Readable | null): number {
  try {
    const target = storage ?? defaultStore();
    const raw = target?.getItem(PREFERENCES_UPDATED_KEY);
    const value = raw ? Number(raw) : 0;
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  } catch {
    return 0;
  }
}

export function writePreferencesUpdatedAt(updatedAt: number, storage?: Writable | null): void {
  touchPreferences(updatedAt, storage);
}
