"use client";

import { RouteError } from "@/components/route-error";

export default function HomeError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteError
      title="Unable to load catalog"
      message="There was a problem reaching the catalog service. Retry to reload."
      onRetry={reset}
    />
  );
}
