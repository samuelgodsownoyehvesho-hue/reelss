"use client";

import { RouteError } from "@/components/route-error";

export default function LegalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteError
      title="Page unavailable"
      message="Unable to load this legal notice right now."
      onRetry={reset}
    />
  );
}
