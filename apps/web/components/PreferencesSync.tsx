"use client";

import { useEffect, useState } from "react";
import { shortAddress } from "@plimsoll/sdk";
import { EXTERNAL_REL, explorer } from "@/lib/config";
import { readPreferencesUpdatedAt } from "@/lib/preference-events";
import { loadPreferencesFromAccount, savePreferencesToAccount } from "@/lib/preference-sync";
import {
  applyPreferences,
  mergePreferences,
  readPreferences,
  type UserPreferences,
} from "@/lib/preferences";
import { connectWallet, connectedWalletAddress, signXdr } from "@/lib/wallet";

type SyncStatus =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "ok"; text: string }
  | { kind: "err"; text: string };

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function formatTime(updatedAt: number): string {
  return new Date(updatedAt).toLocaleString();
}

export function PreferencesSync() {
  const [address, setAddress] = useState<string | null>(null);
  const [status, setStatus] = useState<SyncStatus>({ kind: "idle" });
  const [lastSynced, setLastSynced] = useState<number | null>(null);

  useEffect(() => {
    setAddress(connectedWalletAddress());
    const stored = readPreferencesUpdatedAt();
    setLastSynced(stored > 0 ? stored : null);
  }, []);

  async function handleConnect(chooseAnother = false) {
    setStatus({ kind: "busy" });
    try {
      const next = await connectWallet(chooseAnother);
      setAddress(next);
      const label = shortAddress(next, 6);
      let remote: UserPreferences | null = null;
      try {
        remote = await loadPreferencesFromAccount(next);
      } catch {
        setStatus({
          kind: "ok",
          text: `Connected ${label}. Could not check saved preferences.`,
        });
        return;
      }
      if (!remote) {
        setStatus({
          kind: "ok",
          text: `Connected ${label}. No saved preferences on this account.`,
        });
        return;
      }
      const merged = mergePreferences(readPreferences(), remote);
      if (merged.source === "remote") {
        applyPreferences(remote);
        setLastSynced(remote.updatedAt);
        setStatus({
          kind: "ok",
          text: `Connected ${label} and loaded newer saved preferences.`,
        });
      } else {
        setStatus({
          kind: "ok",
          text: `Connected ${label}. This device is newer; use Save to replace it.`,
        });
      }
    } catch (error) {
      setStatus({
        kind: "err",
        text: messageOf(error, "Could not connect a wallet."),
      });
    }
  }

  async function handleSave() {
    if (!address) return;
    setStatus({ kind: "busy" });
    try {
      const preferences: UserPreferences = { ...readPreferences(), updatedAt: Date.now() };
      const result = await savePreferencesToAccount(address, preferences, { sign: signXdr });
      applyPreferences(preferences);
      setLastSynced(preferences.updatedAt);
      const suffix = result.hash ? ` Transaction ${shortAddress(result.hash, 8)}.` : "";
      setStatus({
        kind: "ok",
        text: `Saved preferences to ${shortAddress(address, 6)}.${suffix}`,
      });
    } catch (error) {
      setStatus({
        kind: "err",
        text: messageOf(error, "Could not save preferences."),
      });
    }
  }

  async function handleLoad() {
    if (!address) return;
    setStatus({ kind: "busy" });
    try {
      const remote = await loadPreferencesFromAccount(address);
      if (!remote) {
        setStatus({ kind: "ok", text: "No preferences are saved on this account yet." });
        return;
      }
      applyPreferences(remote);
      setLastSynced(remote.updatedAt);
      setStatus({
        kind: "ok",
        text: `Loaded preferences updated ${formatTime(remote.updatedAt)}.`,
      });
    } catch (error) {
      setStatus({
        kind: "err",
        text: messageOf(error, "Could not load preferences."),
      });
    }
  }

  return (
    <section className="card mt" aria-labelledby="preferences-sync-h">
      <h2 id="preferences-sync-h" style={{ marginTop: 0 }}>
        Sync preferences across devices
      </h2>
      <p className="sub">
        Save your theme, refresh interval, reporter filter state and watchlist to your Stellar
        account. Each save is signed by your wallet, so only your key can change it.
      </p>
      <p className="sub">
        Saved as public account data on the Stellar network. Do not store anything private. Each
        data entry adds 0.5 XLM to your account&apos;s Stellar reserve.
      </p>
      {address ? (
        <p className="sub" style={{ overflowWrap: "anywhere" }}>
          Connected wallet: <span className="mono">{address}</span>{" "}
          <a href={explorer.account(address)} target="_blank" rel={EXTERNAL_REL}>
            View on explorer
          </a>
        </p>
      ) : null}
      <div className="row" style={{ marginTop: 12 }}>
        {address ? (
          <>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={status.kind === "busy"}
            >
              {status.kind === "busy" ? "Waiting for wallet…" : "Save to wallet"}
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => void handleLoad()}
              disabled={status.kind === "busy"}
            >
              Load from wallet
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => void handleConnect(true)}
              disabled={status.kind === "busy"}
            >
              Use another wallet
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => void handleConnect()}
            disabled={status.kind === "busy"}
          >
            {status.kind === "busy" ? "Checking wallet…" : "Connect wallet"}
          </button>
        )}
      </div>
      {status.kind === "ok" ? (
        <p className="notice notice-ok mt" role="status">
          {status.text}
        </p>
      ) : null}
      {status.kind === "err" ? (
        <p className="notice notice-bad mt" role="alert">
          {status.text}
        </p>
      ) : null}
      {lastSynced ? (
        <p className="sub" style={{ marginTop: 8 }}>
          Last synced {formatTime(lastSynced)}.
        </p>
      ) : null}
    </section>
  );
}
