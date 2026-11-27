"use client";

import { RouteError } from "@/components/route-error";

export default function TitleDetailError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteError
      title="Title details unavailable"
      message="We couldn't load details for this title right now."
      onRetry={reset}
    />
  );
}
