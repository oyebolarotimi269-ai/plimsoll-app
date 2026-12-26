"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { ago, bpsToPercent, formatUnits, shortAddress } from "@plimsoll/sdk";
import { Breadcrumb } from "@/components/Breadcrumb";
import { RefreshControls } from "@/components/RefreshControls";
import { ChartBar, ChartLine } from "@/components/charts";
import { Skeleton, Stat, TierPill, nowSecs } from "@/components/ui";
import { EXTERNAL_REL, explorer } from "@/lib/config";
import { indexer, loadReporterNames } from "@/lib/data";
import { useAutoRefresh, useRefreshIntervalSetting } from "@/lib/refresh-interval";
import {
  assetCoverageShare,
  coverageShare,
  evidenceScoreBps,
  evidenceTrend,
  postingFrequency,
  toAnalyticsReports,
} from "@/lib/reporter-analytics";
import { loadReporterAnalytics, type ReporterAnalyticsData } from "@/lib/reporter-data";
import { reporterFromSearch } from "@/lib/reporter-profile";

export default function ReporterAnalyticsClient() {
  const query = reporterFromSearch(useSearchParams().toString());
  if (!query.ok) {
    return (
      <>
        <h1>Reporter analytics</h1>
        <p className={`notice ${query.missing ? "notice-info" : "notice-bad"}`} role="alert">
          {query.error} <Link href="/reporters/">Back to the registry</Link>.
        </p>
      </>
    );
  }
  return <ReporterAnalytics key={query.address} address={query.address} />;
}

function ReporterAnalytics({ address }: { address: string }) {
  const [data, setData] = useState<ReporterAnalyticsData | null | undefined>(undefined);
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(nowSecs());
  const [intervalValue, setIntervalValue] = useRefreshIntervalSetting();
  const noIndexer = indexer === null;

  const load = useCallback(async () => {
    try {
      const [names, result] = await Promise.all([
        loadReporterNames([address]).catch(() => new Map<string, string>()),
        loadReporterAnalytics(address),
      ]);
      setName(names.get(address) ?? null);
      setData(result);
      setNow(nowSecs());
      setError(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [address]);

  const { refresh } = useAutoRefresh(load, intervalValue, address);

  const reports = useMemo(() => (data ? toAnalyticsReports(data.reports) : []), [data]);
  const frequency = useMemo(() => postingFrequency(reports), [reports]);
  const trend = useMemo(() => evidenceTrend(reports), [reports]);
  const shares = useMemo(() => (data ? coverageShare(reports, data.assets) : []), [data, reports]);
  const scoreBps = useMemo(() => evidenceScoreBps(reports), [reports]);
  const covered = useMemo(() => new Set(reports.map((report) => report.sac)).size, [reports]);
  const listedShare = useMemo(
    () => (data ? assetCoverageShare(covered, data.assets.length) : null),
    [covered, data],
  );

  return (
    <>
      <Breadcrumb items={[{ label: "Reporters", href: "/reporters/" }, { label: "Analytics" }]} />
      <div className="eyebrow">Reporter analytics</div>
      <div className="spread" style={{ marginBottom: 24 }}>
        <div>
          <h1 style={{ marginBottom: 4 }}>
            {name ? `${name} ` : null}
            <span className="mono">{shortAddress(address, 8)}</span>
          </h1>
          <p className="sub">
            <Link href={`/reporter/?address=${encodeURIComponent(address)}`}>Profile</Link> ·{" "}
            <a href={explorer.account(address)} target="_blank" rel={EXTERNAL_REL}>
              View on explorer
            </a>
          </p>
        </div>
        <div className="row">
          <RefreshControls
            interval={intervalValue}
            onChange={setIntervalValue}
            onRefresh={refresh}
          />
          <Link href="/reporters/" className="button secondary">
            All reporters
          </Link>
        </div>
      </div>

      {noIndexer ? (
        <div className="notice notice-info mt">
          <p>
            Reporter analytics needs the Plimsoll indexer. Set <code>NEXT_PUBLIC_INDEXER_URL</code>{" "}
            to an indexer&apos;s base URL and rebuild the site to see charts here.
          </p>
        </div>
      ) : error ? (
        <p className="notice notice-bad mt" role="alert">
          Could not load reporter analytics: {error}
        </p>
      ) : data === undefined ? (
        <div className="mt" role="status" aria-busy="true">
          <span className="sr-only">Loading reporter analytics</span>
          {[0, 1, 2].map((i) => (
            <div className="card" key={i} style={{ display: "grid", gap: 12, marginTop: 16 }}>
              <Skeleton height={24} width="30%" />
              <Skeleton height={14} width="80%" />
            </div>
          ))}
        </div>
      ) : data === null || reports.length === 0 ? (
        <p className="notice notice-info mt">This reporter has not posted any reports yet.</p>
      ) : (
        <>
          {data.basis === "latest" ? (
            <p className="notice notice-info mt">
              This indexer does not serve full report history by reporter yet, so these charts count
              only the reports still latest for their tier.
            </p>
          ) : null}
          {!data.complete ? (
            <p className="notice notice-info mt">
              The indexer returned more report history than this page reads, so the oldest reports
              may be missing.
            </p>
          ) : null}

          <div className="stats mt">
            <Stat label="Total reports" value={reports.length} />
            <Stat
              label="Assets covered"
              value={covered}
              sub={
                listedShare !== null
                  ? `${bpsToPercent(listedShare) ?? "—"} of ${data.assets.length} listed`
                  : undefined
              }
            />
            <Stat
              label="Average evidence score"
              value={bpsToPercent(scoreBps) ?? "—"}
              sub="Weighted by signer tier"
            />
            <Stat
              label="Latest report"
              value={reports[0] ? ago(now - reports[0].postedAt) : "—"}
            />
          </div>

          <section className="card mt" aria-labelledby="posting-frequency-h">
            <h2 id="posting-frequency-h" style={{ marginTop: 0 }}>
              Posting frequency
            </h2>
            <p className="sub">Reports posted per {frequency.unit} (UTC).</p>
            {frequency.buckets.length > 0 ? (
              <ChartBar
                data={frequency.buckets.map((bucket) => ({
                  label: bucket.label,
                  value: bucket.count,
                }))}
                height={260}
                ariaLabel={`Bar chart of reports posted per ${frequency.unit}`}
              />
            ) : (
              <p className="sub">No report data available.</p>
            )}
            <details className="mt">
              <summary>View posting frequency data</summary>
              <div className="table-wrap mt">
                <table>
                  <caption className="sr-only">Reports posted per {frequency.unit}</caption>
                  <thead>
                    <tr>
                      <th scope="col">Period</th>
                      <th scope="col">Reports</th>
                    </tr>
                  </thead>
                  <tbody>
                    {frequency.buckets.map((bucket) => (
                      <tr key={bucket.key}>
                        <td className="num">{bucket.label}</td>
                        <td className="num">{bucket.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </section>

          <section className="card mt" aria-labelledby="accuracy-trend-h">
            <h2 id="accuracy-trend-h" style={{ marginTop: 0 }}>
              Accuracy trend
            </h2>
            <p className="sub">Each report is scored by signer tier.</p>
            <p className="sub">Transcribed 33%, issuer-signed 67%, auditor-signed 100%.</p>
            <p className="sub">A rising line means recent reports carry stronger evidence.</p>
            {trend.points.length > 0 ? (
              <ChartLine
                data={trend.points.map((point) => ({
                  label: point.label,
                  value: point.scoreBps,
                }))}
                height={260}
                ariaLabel={`Line chart of average evidence score per ${trend.unit}`}
              />
            ) : (
              <p className="sub">No report data available.</p>
            )}
            <details className="mt">
              <summary>View accuracy trend data</summary>
              <div className="table-wrap mt">
                <table>
                  <caption className="sr-only">Average evidence score per {trend.unit}</caption>
                  <thead>
                    <tr>
                      <th scope="col">Period</th>
                      <th scope="col">Score</th>
                      <th scope="col">Reports</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trend.points.map((point) => (
                      <tr key={point.key}>
                        <td className="num">{point.label}</td>
                        <td className="num">
                          {point.scoreBps !== null ? bpsToPercent(point.scoreBps) : "—"}
                        </td>
                        <td className="num">{point.reportCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </section>

          <section className="card mt" aria-labelledby="coverage-share-h">
            <h2 id="coverage-share-h" style={{ marginTop: 0 }}>
              Coverage share
            </h2>
            <p className="sub">
              This reporter&apos;s latest report as a share of each asset&apos;s reserves.
            </p>
            {shares.length > 0 ? (
              <div className="table-wrap mt">
                <table>
                  <caption className="sr-only">
                    Latest report and share of reserves for each asset
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Asset</th>
                      <th scope="col">Latest report</th>
                      <th scope="col">Reported reserves</th>
                      <th scope="col">Asset reserves</th>
                      <th scope="col">Share</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shares.map((row) => (
                      <tr key={row.sac}>
                        <td>
                          <Link href={`/asset/?sac=${encodeURIComponent(row.sac)}`}>
                            {row.code ?? shortAddress(row.sac, 6)}
                          </Link>
                          {row.issuer ? (
                            <div className="sub mono">{shortAddress(row.issuer, 6)}</div>
                          ) : null}
                        </td>
                        <td>
                          <TierPill tier={row.latestTier} />
                          <div className="sub">
                            <time dateTime={new Date(row.latestPostedAt * 1000).toISOString()}>
                              {new Date(row.latestPostedAt * 1000).toISOString().slice(0, 10)}
                            </time>
                          </div>
                        </td>
                        <td className="num">{formatUnits(row.reporterAmount)}</td>
                        <td className="num">
                          {row.totalReserves !== null ? formatUnits(row.totalReserves) : "—"}
                        </td>
                        <td className="num">
                          {row.shareBps !== null ? (bpsToPercent(row.shareBps) ?? "—") : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="sub mt">No coverage share data available.</p>
            )}
          </section>

          <section className="card mt" aria-labelledby="recent-reports-h">
            <h2 id="recent-reports-h" style={{ marginTop: 0 }}>
              Recent reports
            </h2>
            <div className="table-wrap">
              <table>
                <caption className="sr-only">Most recent reports posted by this reporter</caption>
                <thead>
                  <tr>
                    <th scope="col">Asset</th>
                    <th scope="col">Tier</th>
                    <th scope="col">Reserves</th>
                    <th scope="col">As of</th>
                    <th scope="col">Posted</th>
                  </tr>
                </thead>
                <tbody>
                  {reports.slice(0, 20).map((report) => (
                    <tr key={`${report.sac}-${report.tier}-${report.postedAt}`}>
                      <td>
                        <Link href={`/asset/?sac=${encodeURIComponent(report.sac)}`}>
                          {shortAddress(report.sac, 6)}
                        </Link>
                      </td>
                      <td>
                        <TierPill tier={report.tier} />
                      </td>
                      <td className="num">{formatUnits(report.amount)}</td>
                      <td className="num">
                        <time dateTime={new Date(report.asOf * 1000).toISOString()}>
                          {new Date(report.asOf * 1000).toISOString().slice(0, 10)}
                        </time>
                      </td>
                      <td className="num">{ago(now - report.postedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {reports.length > 20 ? (
              <p className="sub mt">Showing 20 of {reports.length} reports.</p>
            ) : null}
          </section>
        </>
      )}
    </>
  );
}
