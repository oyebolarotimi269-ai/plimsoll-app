import { describe, expect, it } from "vitest";
import { Tier, type IndexerAsset, type IndexerReporterReport } from "@plimsoll/sdk";
import {
  assetCoverageShare,
  coverageShare,
  evidenceScoreBps,
  evidenceTrend,
  postingFrequency,
  toAnalyticsReports,
} from "../lib/reporter-analytics";

const G = "GBIE3ANCRVCBWETUZXWYKRMP27LQVJHX757XXAQUT3LYHVTNFPPPXEY4";

function report(over: Partial<IndexerReporterReport> = {}): IndexerReporterReport {
  return {
    sac: "CA",
    tier: "transcribed",
    amount: "1000",
    as_of: "2026-01-01T00:00:00Z",
    posted_at: "2026-01-01T00:00:00Z",
    reporter: G,
    doc_hash: "00",
    doc_uri: "https://example.com/r.pdf",
    tx_hash: "ab",
    ...over,
  };
}

function asset(sac: string, code: string, reserves: string | null): IndexerAsset {
  return {
    sac,
    code,
    issuer: G,
    listed_ledger: 1,
    listed_at: "2026-01-01T00:00:00Z",
    toml: null,
    supply: null,
    reports: {},
    coverage:
      reserves === null
        ? null
        : {
            bps: 10_000,
            ratio: "1.00",
            tier: "transcribed",
            supply: reserves,
            reserves,
            supply_ledger: 1,
            supply_posted_at: "2026-01-01T00:00:00Z",
            report_as_of: "2026-01-01T00:00:00Z",
            report_age_seconds: 0,
            supply_age_seconds: 0,
            reporter: G,
            doc_uri: "",
          },
  };
}

describe("toAnalyticsReports", () => {
  it("normalises valid reports, sorts newest first and skips malformed rows", () => {
    const rows = toAnalyticsReports([
      report({ posted_at: "2026-01-01T00:00:00Z", amount: "100" }),
      report({
        posted_at: "2026-01-03T00:00:00Z",
        tier: "auditor_signed",
        amount: "250",
      }),
      report({ tier: "unknown" as IndexerReporterReport["tier"] }),
      report({ amount: "not-a-number" }),
      report({ posted_at: "not-a-date" }),
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      tier: Tier.AuditorSigned,
      amount: 250n,
      postedAt: Date.parse("2026-01-03T00:00:00Z") / 1000,
    });
    expect(rows[1]?.amount).toBe(100n);
  });
});

describe("postingFrequency", () => {
  it("fills missing days in short histories", () => {
    const reports = toAnalyticsReports([
      report({ posted_at: "2026-01-01T00:00:00Z" }),
      report({ posted_at: "2026-01-03T12:00:00Z", tier: "auditor_signed" }),
      report({ posted_at: "2026-01-03T18:00:00Z", tier: "issuer_signed" }),
    ]);
    const frequency = postingFrequency(reports);
    expect(frequency.unit).toBe("day");
    expect(frequency.total).toBe(3);
    expect(frequency.buckets).toEqual([
      { key: "2026-01-01", label: "2026-01-01", count: 1 },
      { key: "2026-01-02", label: "2026-01-02", count: 0 },
      { key: "2026-01-03", label: "2026-01-03", count: 2 },
    ]);
  });

  it("groups long histories by month", () => {
    const reports = toAnalyticsReports([
      report({ posted_at: "2026-01-01T00:00:00Z" }),
      report({ posted_at: "2026-03-10T00:00:00Z" }),
    ]);
    const frequency = postingFrequency(reports);
    expect(frequency.unit).toBe("month");
    expect(frequency.buckets.map((bucket) => [bucket.label, bucket.count])).toEqual([
      ["2026-01", 1],
      ["2026-02", 0],
      ["2026-03", 1],
    ]);
  });

  it("returns an empty series when there are no reports", () => {
    expect(postingFrequency([])).toEqual({ unit: "day", buckets: [], total: 0 });
  });
});

describe("evidenceScoreBps and evidenceTrend", () => {
  it("weights transcribed, issuer-signed and auditor-signed reports equally per report", () => {
    const mixed = toAnalyticsReports([
      report({ tier: "transcribed" }),
      report({ tier: "issuer_signed" }),
      report({ tier: "auditor_signed" }),
    ]);
    expect(evidenceScoreBps(mixed)).toBe(6666);
    expect(evidenceScoreBps([])).toBe(0);
    expect(evidenceScoreBps(toAnalyticsReports([report({ tier: "auditor_signed" })]))).toBe(10_000);
    expect(evidenceScoreBps(toAnalyticsReports([report({ tier: "transcribed" })]))).toBe(3333);
  });

  it("puts null scores on periods with no reports", () => {
    const trend = evidenceTrend(
      toAnalyticsReports([
        report({ posted_at: "2026-01-01T00:00:00Z", tier: "transcribed" }),
        report({ posted_at: "2026-01-03T00:00:00Z", tier: "issuer_signed" }),
        report({ posted_at: "2026-01-03T01:00:00Z", tier: "auditor_signed" }),
      ]),
    );
    expect(trend.unit).toBe("day");
    expect(trend.points).toHaveLength(3);
    expect(trend.points[0]).toMatchObject({ scoreBps: 3333, reportCount: 1 });
    expect(trend.points[1]).toMatchObject({ scoreBps: null, reportCount: 0 });
    expect(trend.points[2]).toMatchObject({ scoreBps: 8333, reportCount: 2 });
  });
});

describe("coverageShare", () => {
  it("uses the reporter's latest report and divides by the asset's reserves", () => {
    const rows = coverageShare(
      toAnalyticsReports([
        report({ sac: "CA", amount: "2500", posted_at: "2026-01-01T00:00:00Z" }),
        report({
          sac: "CA",
          amount: "5000",
          tier: "auditor_signed",
          posted_at: "2026-01-02T00:00:00Z",
        }),
        report({ sac: "CB", amount: "100", tier: "issuer_signed" }),
        report({ sac: "CC", amount: "10" }),
      ]),
      [asset("CA", "PUSD", "10000"), asset("CB", "QUSD", null)],
    );
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      sac: "CA",
      code: "PUSD",
      issuer: G,
      latestTier: Tier.AuditorSigned,
      reporterAmount: 5000n,
      totalReserves: 10_000n,
      shareBps: 5000,
    });
    expect(rows.find((row) => row.sac === "CB")).toMatchObject({
      code: "QUSD",
      totalReserves: null,
      shareBps: null,
    });
    expect(rows.find((row) => row.sac === "CC")).toMatchObject({
      code: null,
      issuer: null,
      shareBps: null,
    });
  });

  it("computes the basis-point share of listed assets covered", () => {
    expect(assetCoverageShare(1, 4)).toBe(2500);
    expect(assetCoverageShare(0, 4)).toBe(0);
    expect(assetCoverageShare(5, 4)).toBe(10_000);
    expect(assetCoverageShare(1, 0)).toBeNull();
  });
});
