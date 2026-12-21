import { IndexerError, type IndexerAsset, type IndexerReporterReport } from "@plimsoll/sdk";
import { indexer } from "./data";
import { REPORTS_PAGE_LIMIT, collectReporterReports, latestReportsBy } from "./reporter-profile";

export interface ReporterAnalyticsData {
  assets: IndexerAsset[];
  reports: IndexerReporterReport[];
  /** "history" spans every report; "latest" only the current report per tier. */
  basis: "history" | "latest";
  /** False when the history walk stopped before the oldest report. */
  complete: boolean;
}

/**
 * Full report history for one reporter plus the listed assets, for the
 * analytics dashboard. Falls back to the latest reports per tier when the
 * indexer does not serve the reporter reports endpoint, and returns null when
 * no indexer is configured.
 */
export async function loadReporterAnalytics(
  address: string,
): Promise<ReporterAnalyticsData | null> {
  if (!indexer) return null;
  const client = indexer;
  const [assets, history] = await Promise.all([
    client.listAssets(),
    collectReporterReports((before) =>
      client.reporterReports(address, { limit: REPORTS_PAGE_LIMIT, before }),
    ).catch((err: unknown) => {
      if (err instanceof IndexerError && err.status === 404) return null;
      throw err;
    }),
  ]);
  if (history) {
    return {
      assets,
      reports: history.reports,
      basis: "history",
      complete: history.complete,
    };
  }
  return {
    assets,
    reports: latestReportsBy(address, assets),
    basis: "latest",
    complete: true,
  };
}
