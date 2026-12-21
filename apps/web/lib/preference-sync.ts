import { Account, BASE_FEE, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { config } from "./config";
import {
  MAX_PREFERENCE_CHUNKS,
  PREFERENCE_DATA_PREFIX,
  decodePreferenceValues,
  preferenceDataChunks,
  type UserPreferences,
} from "./preferences";
import { signXdr } from "./wallet";

export interface PreferenceSyncDeps {
  /** Override the network's Horizon URL. */
  horizonUrl?: string;
  fetchImpl?: typeof fetch;
  /** Signs a prepared transaction; defaults to the connected wallet. */
  sign?: (xdr: string, address: string) => Promise<string>;
}

export interface SavePreferencesResult {
  hash: string;
  chunks: number;
}

function horizonBase(deps: PreferenceSyncDeps): string {
  const url = (deps.horizonUrl ?? config.network.horizonUrl ?? "").replace(/\/+$/, "");
  if (!url) {
    throw new Error("Horizon is not configured for this network, so wallet sync is unavailable.");
  }
  return url;
}

function fetchOf(deps: PreferenceSyncDeps): typeof fetch {
  return deps.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
}

/**
 * Base64 preference chunks stored in the account's ManageData entries, in
 * order. Reading stops at the first missing key because chunks are written
 * contiguously from index 0.
 */
export async function readPreferenceChunks(
  address: string,
  deps: PreferenceSyncDeps = {},
): Promise<string[]> {
  const base = horizonBase(deps);
  const fetchImpl = fetchOf(deps);
  const chunks: string[] = [];
  for (let i = 0; i < MAX_PREFERENCE_CHUNKS; i += 1) {
    const name = `${PREFERENCE_DATA_PREFIX}${i}`;
    const url = `${base}/accounts/${encodeURIComponent(address)}/data/${encodeURIComponent(name)}`;
    const res = await fetchImpl(url, { headers: { Accept: "application/json" } });
    if (res.status === 404) break;
    if (!res.ok) {
      throw new Error(`Horizon answered ${res.status} while reading saved preferences.`);
    }
    const body = (await res.json()) as { value?: unknown };
    if (typeof body.value !== "string") break;
    chunks.push(body.value);
  }
  return chunks;
}

/** Saved preferences for an account, or null when the account has none. */
export async function loadPreferencesFromAccount(
  address: string,
  deps: PreferenceSyncDeps = {},
): Promise<UserPreferences | null> {
  const chunks = await readPreferenceChunks(address, deps);
  if (chunks.length === 0) return null;
  return decodePreferenceValues(chunks);
}

async function loadAccount(
  fetchImpl: typeof fetch,
  base: string,
  address: string,
): Promise<Account> {
  const res = await fetchImpl(`${base}/accounts/${encodeURIComponent(address)}`, {
    headers: { Accept: "application/json" },
  });
  if (res.status === 404) {
    throw new Error("This wallet account is not funded on this network yet.");
  }
  if (!res.ok) throw new Error(`Horizon answered ${res.status} while reading the account.`);
  const body = (await res.json()) as { sequence?: unknown };
  if (typeof body.sequence !== "string") {
    throw new Error("Horizon returned the account without a sequence number.");
  }
  return new Account(address, body.sequence);
}

function horizonErrorMessage(status: number, body: Record<string, unknown>): string {
  const extras = body.extras as { result_codes?: unknown } | undefined;
  const codes = extras?.result_codes;
  const detail = codes === undefined ? "" : `: ${JSON.stringify(codes)}`;
  return `Horizon rejected the preferences transaction (${status})${detail}`;
}

/**
 * Save preferences to the account's ManageData entries. The transaction is
 * signed by the wallet, so only the account key can change the stored copy.
 * Trailing chunks left over from a larger earlier payload are deleted in the
 * same transaction.
 */
export async function savePreferencesToAccount(
  address: string,
  preferences: UserPreferences,
  deps: PreferenceSyncDeps = {},
): Promise<SavePreferencesResult> {
  const base = horizonBase(deps);
  const fetchImpl = fetchOf(deps);
  const existing = await readPreferenceChunks(address, deps);
  const chunks = preferenceDataChunks(preferences);
  const account = await loadAccount(fetchImpl, base, address);

  const sets = chunks.map((chunk) =>
    Operation.manageData({ name: chunk.name, value: chunk.value }),
  );
  const deletes: ReturnType<typeof Operation.manageData>[] = [];
  for (let i = chunks.length; i < existing.length; i += 1) {
    deletes.push(Operation.manageData({ name: `${PREFERENCE_DATA_PREFIX}${i}`, value: null }));
  }
  const opCount = sets.length + deletes.length;
  const fee = String(BigInt(BASE_FEE) * BigInt(opCount));
  const builder = new TransactionBuilder(account, {
    fee,
    networkPassphrase: config.network.networkPassphrase,
  });
  for (const op of [...sets, ...deletes]) builder.addOperation(op);
  const tx = builder.setTimeout(300).build();

  const sign = deps.sign ?? signXdr;
  const signedXdr = await sign(tx.toXDR(), address);

  const res = await fetchImpl(`${base}/transactions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams({ tx: signedXdr }).toString(),
  });
  let body: Record<string, unknown> = {};
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }
  if (!res.ok) throw new Error(horizonErrorMessage(res.status, body));
  const hash = typeof body.hash === "string" ? body.hash : "";
  return { hash, chunks: chunks.length };
}
