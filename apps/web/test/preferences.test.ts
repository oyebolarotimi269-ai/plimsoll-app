import { describe, expect, it, vi } from "vitest";
import {
  PreferencesError,
  applyPreferences,
  bytesToBase64,
  decodePreferenceValues,
  decodePreferences,
  encodePreferences,
  mergePreferences,
  normalizePreferences,
  preferenceDataChunks,
  readPreferences,
  writePreferences,
  type UserPreferences,
} from "../lib/preferences";
import { loadPreferencesFromAccount, savePreferencesToAccount } from "../lib/preference-sync";

const G = "GBIE3ANCRVCBWETUZXWYKRMP27LQVJHX757XXAQUT3LYHVTNFPPPXEY4";

function makeStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

const sample: UserPreferences = {
  version: 1,
  updatedAt: 1_700_000_000_000,
  theme: "dark",
  refreshInterval: "30s",
  watchlist: [{ sac: "CAAA", code: "PUSD", thresholdBps: 9_500, addedAt: 123 }],
  reporterFiltersOpen: true,
};

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

describe("preference storage", () => {
  it("reads defaults when nothing is stored", () => {
    expect(readPreferences(makeStorage())).toEqual({
      version: 1,
      updatedAt: 0,
      theme: "system",
      refreshInterval: "60s",
      watchlist: [],
      reporterFiltersOpen: null,
    });
  });

  it("writes every preference and reads the same values back", () => {
    const storage = makeStorage();
    writePreferences(sample, storage);
    expect(readPreferences(storage)).toEqual(sample);
    expect(storage.getItem("plimsoll:theme")).toBe("dark");
    expect(storage.getItem("plimsoll:refresh-interval")).toBe("30s");
    expect(storage.getItem("plimsoll:reporters:filter-panel")).toBe("true");
    expect(storage.getItem("plimsoll:preferences:updated-at")).toBe(String(sample.updatedAt));
    const watchlist = JSON.parse(storage.getItem("plimsoll:watchlist:v1") ?? "[]") as unknown[];
    expect(watchlist).toHaveLength(1);
  });

  it("normalises data from storage or the network and rejects unknown versions", () => {
    expect(normalizePreferences(null)).toBeNull();
    expect(normalizePreferences({ ...sample, version: 2 })).toBeNull();
    expect(
      normalizePreferences({
        version: 1,
        updatedAt: 10,
        theme: "neon",
        refreshInterval: "hourly",
        watchlist: [{ bad: true }],
        reporterFiltersOpen: "yes",
      }),
    ).toEqual({
      version: 1,
      updatedAt: 10,
      theme: "system",
      refreshInterval: "60s",
      watchlist: [],
      reporterFiltersOpen: null,
    });
  });

  it("applyPreferences validates before writing", () => {
    const storage = makeStorage();
    expect(() => applyPreferences({ version: 99 }, storage)).toThrow(PreferencesError);
    expect(applyPreferences(sample, storage)).toEqual(sample);
    expect(readPreferences(storage)).toEqual(sample);
  });

  it("mergePreferences picks the newer timestamp and keeps local on ties", () => {
    const newer = { ...sample, updatedAt: 10 };
    const older = { ...sample, updatedAt: 5 };
    expect(mergePreferences(older, newer)).toEqual({ preferences: newer, source: "remote" });
    expect(mergePreferences(newer, older)).toEqual({ preferences: newer, source: "local" });
    expect(mergePreferences(newer, { ...newer })).toEqual({ preferences: newer, source: "local" });
  });
});

describe("preference encoding", () => {
  it("round-trips through base64 ManageData chunks", () => {
    const chunks = preferenceDataChunks(sample);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.map((chunk) => chunk.name)).toEqual(
      chunks.map((_, index) => `plimsoll:prefs:${index}`),
    );
    for (const chunk of chunks) expect(chunk.value.length).toBeLessThanOrEqual(64);
    expect(decodePreferenceValues(chunks.map((chunk) => chunk.value))).toEqual(sample);
    expect(decodePreferences(encodePreferences(sample))).toEqual(sample);
  });

  it("rejects preferences that are too large to fit in account data", () => {
    const big: UserPreferences = {
      ...sample,
      watchlist: Array.from({ length: 20 }, (_, index) => ({
        sac: `C${index}`,
        code: "PUSD",
        thresholdBps: 10_000,
        addedAt: index,
      })),
    };
    expect(() => preferenceDataChunks(big)).toThrow(PreferencesError);
  });

  it("rejects empty, corrupt, malformed and wrong-version payloads", () => {
    expect(() => decodePreferenceValues([])).toThrow(PreferencesError);
    expect(() => decodePreferenceValues(["***not base64***"])).toThrow(PreferencesError);
    expect(() => decodePreferences(new TextEncoder().encode("not json"))).toThrow(PreferencesError);
    expect(() =>
      decodePreferences(new TextEncoder().encode(JSON.stringify({ v: 2, u: 1 }))),
    ).toThrow(PreferencesError);
    expect(bytesToBase64(new Uint8Array([1, 2, 3]))).toBe("AQID");
    expect(Array.from(base64ToBytes("AQID"))).toEqual([1, 2, 3]);
  });
});

describe("account data sync", () => {
  it("reads chunks from Horizon and stops at the first missing key", async () => {
    const chunks = preferenceDataChunks(sample);
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      const name = decodeURIComponent(url.slice(url.lastIndexOf("/") + 1));
      const chunk = chunks.find((item) => item.name === name);
      if (!chunk) return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
      return new Response(JSON.stringify({ value: chunk.value }), { status: 200 });
    };
    const loaded = await loadPreferencesFromAccount(G, {
      horizonUrl: "https://horizon.example",
      fetchImpl,
    });
    expect(loaded).toEqual(sample);
  });

  it("returns null when the account has no saved preferences", async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    const loaded = await loadPreferencesFromAccount(G, {
      horizonUrl: "https://horizon.example",
      fetchImpl,
    });
    expect(loaded).toBeNull();
  });

  it("submits a wallet-signed ManageData transaction to Horizon", async () => {
    const chunks = preferenceDataChunks(sample);
    let submitted = "";
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (init?.method === "POST" && url.endsWith("/transactions")) {
        submitted = String(init.body ?? "");
        return new Response(JSON.stringify({ hash: "abc123" }), { status: 200 });
      }
      if (url.includes("/data/")) {
        return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
      }
      if (url.endsWith(`/accounts/${G}`)) {
        return new Response(JSON.stringify({ sequence: "123" }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
    };
    const sign = vi.fn<(xdr: string, address: string) => Promise<string>>(async (xdr) => xdr);
    const result = await savePreferencesToAccount(G, sample, {
      horizonUrl: "https://horizon.example",
      fetchImpl,
      sign,
    });
    expect(result).toEqual({ hash: "abc123", chunks: chunks.length });
    expect(sign).toHaveBeenCalledTimes(1);
    expect(sign.mock.calls[0]?.[1]).toBe(G);
    expect(submitted).toContain("tx=");
  });
});
