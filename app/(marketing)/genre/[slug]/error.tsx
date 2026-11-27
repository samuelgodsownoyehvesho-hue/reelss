"use client";

import { RouteError } from "@/components/route-error";

export default function GenreError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteError
      title="Genre catalog unavailable"
      message="We couldn't load titles for this genre right now."
      onRetry={reset}
    />
  );
}
