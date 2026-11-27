"use client";

import { RouteError } from "@/components/route-error";

export default function SearchError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteError
      title="Search temporarily unavailable"
      message="Unable to complete your search request right now."
      onRetry={reset}
    />
  );
}
