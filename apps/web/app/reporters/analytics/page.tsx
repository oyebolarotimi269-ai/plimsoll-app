import { Suspense } from "react";
import { Skeleton } from "@/components/ui";
import ReporterAnalyticsClient from "./ReporterAnalyticsClient";

export default function ReporterAnalyticsPage() {
  return (
    <Suspense fallback={<Skeleton height={40} width="40%" />}>
      <ReporterAnalyticsClient />
    </Suspense>
  );
}
