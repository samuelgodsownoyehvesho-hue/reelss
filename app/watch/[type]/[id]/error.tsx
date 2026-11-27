"use client";

import { RouteError } from "@/components/route-error";

export default function WatchError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="min-h-dvh bg-black">
      <RouteError
        title="Player unavailable"
        message="Unable to initialize playback for this title."
        onRetry={reset}
      />
    </div>
  );
}
