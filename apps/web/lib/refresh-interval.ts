import { useCallback, useEffect, useRef, useState } from "react";
import {
  PREFERENCES_CHANGE_EVENT,
  notifyPreferencesChanged,
  touchPreferences,
} from "./preference-events";

/** The user-selectable refresh intervals. */
export type RefreshInterval = "off" | "30s" | "60s" | "5m";

export interface RefreshOption {
  value: RefreshInterval;
  label: string;
  /** Milliseconds, or null when disabled. */
  ms: number | null;
}

export const REFRESH_OPTIONS: RefreshOption[] = [
  { value: "off", label: "Off", ms: null },
  { value: "30s", label: "30 s", ms: 30_000 },
  { value: "60s", label: "60 s", ms: 60_000 },
  { value: "5m", label: "5 min", ms: 5 * 60_000 },
];

export const DEFAULT_REFRESH: RefreshInterval = "60s";

export const REFRESH_INTERVAL_STORAGE_KEY = "plimsoll:refresh-interval";

export function isRefreshInterval(value: string | null | undefined): value is RefreshInterval {
  return REFRESH_OPTIONS.some((option) => option.value === value);
}

function defaultStorage(): Pick<Storage, "getItem" | "setItem"> | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Stored refresh interval, or the default when missing, invalid or blocked. */
export function readStoredRefreshInterval(
  storage?: Pick<Storage, "getItem"> | null,
): RefreshInterval {
  try {
    const store = storage ?? defaultStorage();
    const value = store?.getItem(REFRESH_INTERVAL_STORAGE_KEY);
    if (value && isRefreshInterval(value)) return value;
  } catch {
    // localStorage unavailable
  }
  return DEFAULT_REFRESH;
}

export function writeStoredRefreshInterval(
  value: RefreshInterval,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  try {
    const store = storage ?? defaultStorage();
    store?.setItem(REFRESH_INTERVAL_STORAGE_KEY, value);
  } catch {
    // localStorage unavailable or full
  }
}

/**
 * Returns the current refresh interval setting and a setter that also persists
 * it to localStorage. Initialises from localStorage on first render and
 * re-reads when preferences are synced from another device.
 */
export function useRefreshIntervalSetting(): [RefreshInterval, (v: RefreshInterval) => void] {
  const [interval, setIntervalState] = useState<RefreshInterval>(DEFAULT_REFRESH);

  useEffect(() => {
    const sync = () => setIntervalState(readStoredRefreshInterval());
    sync();
    if (typeof window === "undefined") return;
    window.addEventListener(PREFERENCES_CHANGE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(PREFERENCES_CHANGE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const set = useCallback((v: RefreshInterval) => {
    writeStoredRefreshInterval(v);
    touchPreferences();
    setIntervalState(v);
    notifyPreferencesChanged();
  }, []);

  return [interval, set];
}

/**
 * Calls `fn` on mount and then repeatedly at the configured interval.
 * Changing `intervalValue` takes effect immediately (cancels the old timer
 * and starts a fresh one; it does not re-run `fn` on its own).  Changing
 * `key` re-runs `fn` once, for pages whose target (e.g. the asset being
 * viewed) changes during the visit.
 *
 * Returns a `refresh` function the caller can use to trigger an immediate
 * re-fetch and restart the countdown.
 */
export function useAutoRefresh(
  fn: () => void,
  intervalValue: RefreshInterval,
  key: string | number = 0,
): { refresh: () => void } {
  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  });

  const ms = REFRESH_OPTIONS.find((o) => o.value === intervalValue)?.ms ?? null;

  // Run once on mount, and again whenever key changes.
  useEffect(() => {
    fnRef.current();
  }, [key]);

  // Schedule periodic refreshes whenever ms changes.
  useEffect(() => {
    if (ms === null) return;
    const id = window.setInterval(() => {
      fnRef.current();
    }, ms);
    return () => window.clearInterval(id);
  }, [ms]);

  const refresh = useCallback(() => {
    fnRef.current();
  }, []);

  return { refresh };
}
