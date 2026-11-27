"use client";

import { RouteError } from "@/components/route-error";

export default function MyListError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteError
      title="Could not load My List"
      message="There was an error retrieving your saved titles."
      onRetry={reset}
    />
  );
}
