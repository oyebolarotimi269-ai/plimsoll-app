import { Tier, tierFromName, type IndexerAsset, type IndexerReporterReport } from "@plimsoll/sdk";

const DAY_SECONDS = 86_400;
const MAX_DAILY_SPAN_DAYS = 31;
const MAX_MONTHLY_SPAN_MONTHS = 60;

/** A reserve report reduced to the fields the analytics need. */
export interface AnalyticsReport {
  sac: string;
  tier: Tier;
  amount: bigint;
  asOf: number;
  postedAt: number;
}

/** Indexer reports → numeric, sorted newest first; malformed rows are skipped. */
export function toAnalyticsReports(reports: readonly IndexerReporterReport[]): AnalyticsReport[] {
  const out: AnalyticsReport[] = [];
  for (const report of reports) {
    const tier = tierFromName(report.tier);
    if (tier === undefined || !report.sac || !/^\d+$/.test(report.amount)) continue;
    const postedAt = Math.floor(Date.parse(report.posted_at) / 1000);
    if (!Number.isFinite(postedAt) || postedAt <= 0) continue;
    const asOfMs = Date.parse(report.as_of);
    out.push({
      sac: report.sac,
      tier,
      amount: BigInt(report.amount),
      asOf: Number.isFinite(asOfMs) ? Math.floor(asOfMs / 1000) : postedAt,
      postedAt,
    });
  }
  return out.sort((a, b) => b.postedAt - a.postedAt || a.sac.localeCompare(b.sac));
}

export type FrequencyUnit = "day" | "month";

export interface FrequencyBucket {
  key: string;
  label: string;
  count: number;
}

export interface PostingFrequency {
  unit: FrequencyUnit;
  buckets: FrequencyBucket[];
  total: number;
}

export interface EvidencePoint {
  key: string;
  label: string;
  scoreBps: number | null;
  reportCount: number;
}

export interface EvidenceTrend {
  unit: FrequencyUnit;
  points: EvidencePoint[];
}

interface BucketGroup {
  key: string;
  label: string;
  reports: AnalyticsReport[];
}

interface Bucketed {
  unit: FrequencyUnit;
  groups: BucketGroup[];
}

function dayKey(epochDay: number): string {
  return new Date(epochDay * DAY_SECONDS * 1000).toISOString().slice(0, 10);
}

function monthIndexOf(epochDay: number): number {
  const date = new Date(epochDay * DAY_SECONDS * 1000);
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
}

function monthKey(monthIndex: number): string {
  const year = Math.floor(monthIndex / 12);
  const month = (monthIndex % 12) + 1;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
}

function bucketReports(reports: readonly AnalyticsReport[]): Bucketed {
  const days = reports.map((report) => Math.floor(report.postedAt / DAY_SECONDS));
  if (days.length === 0) return { unit: "day", groups: [] };
  const minDay = Math.min(...days);
  const maxDay = Math.max(...days);
  const daily = maxDay - minDay + 1 <= MAX_DAILY_SPAN_DAYS;
  const unit: FrequencyUnit = daily ? "day" : "month";
  const keyOf = (day: number) => (daily ? dayKey(day) : monthKey(monthIndexOf(day)));
  const groupsByKey = new Map<string, AnalyticsReport[]>();
  for (let i = 0; i < reports.length; i += 1) {
    const report = reports[i];
    const day = days[i];
    if (!report || day === undefined) continue;
    const key = keyOf(day);
    const group = groupsByKey.get(key);
    if (group) group.push(report);
    else groupsByKey.set(key, [report]);
  }
  // Fill empty periods for short spans so gaps stay visible. For very long
  // histories, show only periods that have reports to keep the chart bounded.
  const keys: string[] = [];
  const start = daily ? minDay : monthIndexOf(minDay);
  const end = daily ? maxDay : monthIndexOf(maxDay);
  const limit = daily ? MAX_DAILY_SPAN_DAYS : MAX_MONTHLY_SPAN_MONTHS;
  if (end - start + 1 <= limit) {
    for (let i = start; i <= end; i += 1) {
      keys.push(daily ? dayKey(i) : monthKey(i));
    }
  } else {
    keys.push(...groupsByKey.keys());
    keys.sort();
  }
  const groups = keys.map((key) => ({
    key,
    label: key,
    reports: groupsByKey.get(key) ?? [],
  }));
  return { unit, groups };
}

/** Reports posted per day for short histories, per month for longer ones. */
export function postingFrequency(reports: readonly AnalyticsReport[]): PostingFrequency {
  const { unit, groups } = bucketReports(reports);
  return {
    unit,
    buckets: groups.map((group) => ({
      key: group.key,
      label: group.label,
      count: group.reports.length,
    })),
    total: reports.length,
  };
}

const TIER_WEIGHT: Record<Tier, number> = {
  [Tier.Transcribed]: 1,
  [Tier.IssuerSigned]: 2,
  [Tier.AuditorSigned]: 3,
};

export const MAX_TIER_WEIGHT = 3;

/**
 * Evidence score in basis points (0–10000): the average signer-tier weight of
 * the reports, where transcribed counts 1, issuer-signed 2 and auditor-signed 3.
 */
export function evidenceScoreBps(reports: readonly AnalyticsReport[]): number {
  if (reports.length === 0) return 0;
  let sum = 0;
  for (const report of reports) sum += TIER_WEIGHT[report.tier] ?? 0;
  return Math.floor((sum * 10_000) / (reports.length * MAX_TIER_WEIGHT));
}

/** Average evidence score per period, with null for periods with no reports. */
export function evidenceTrend(reports: readonly AnalyticsReport[]): EvidenceTrend {
  const { unit, groups } = bucketReports(reports);
  return {
    unit,
    points: groups.map((group) => ({
      key: group.key,
      label: group.label,
      scoreBps: group.reports.length > 0 ? evidenceScoreBps(group.reports) : null,
      reportCount: group.reports.length,
    })),
  };
}

export interface CoverageShareRow {
  sac: string;
  code: string | null;
  issuer: string | null;
  latestTier: Tier;
  latestPostedAt: number;
  reporterAmount: bigint;
  totalReserves: bigint | null;
  shareBps: number | null;
}

/**
 * One row per asset the reporter has reported on: the reporter's latest report
 * and its share of the asset's reported reserves, in basis points. Sorted by
 * share, then by contract id so ties stay stable between loads.
 */
export function coverageShare(
  reports: readonly AnalyticsReport[],
  assets: readonly IndexerAsset[],
): CoverageShareRow[] {
  const latest = new Map<string, AnalyticsReport>();
  for (const report of reports) {
    const current = latest.get(report.sac);
    if (!current || report.postedAt > current.postedAt) latest.set(report.sac, report);
  }
  const bySac = new Map(assets.map((asset) => [asset.sac, asset]));
  const rows: CoverageShareRow[] = [];
  for (const [sac, report] of latest) {
    const asset = bySac.get(sac);
    let totalReserves: bigint | null = null;
    if (asset?.coverage && /^\d+$/.test(asset.coverage.reserves)) {
      totalReserves = BigInt(asset.coverage.reserves);
    }
    const shareBps =
      totalReserves !== null && totalReserves > 0n
        ? Number((report.amount * 10_000n) / totalReserves)
        : null;
    rows.push({
      sac,
      code: asset?.code ?? null,
      issuer: asset?.issuer ?? null,
      latestTier: report.tier,
      latestPostedAt: report.postedAt,
      reporterAmount: report.amount,
      totalReserves,
      shareBps,
    });
  }
  return rows.sort(
    (a, b) => (b.shareBps ?? -1) - (a.shareBps ?? -1) || a.sac.localeCompare(b.sac),
  );
}

/** Basis-point share of listed assets this reporter has reported on. */
export function assetCoverageShare(covered: number, listed: number): number | null {
  if (listed <= 0 || covered < 0) return null;
  return Math.min(10_000, Math.floor((covered * 10_000) / listed));
}
