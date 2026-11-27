"use client";

import React from "react";
import Link from "next/link";
import { RotateCw } from "lucide-react";

interface RouteErrorProps {
  title?: string;
  message?: string;
  onRetry?: () => void;
}

export function RouteError({
  title = "Something went wrong",
  message = "We couldn't load this page right now. Please try again.",
  onRetry,
}: RouteErrorProps) {
  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center px-6 py-24 text-center">
      <div className="max-w-md space-y-4 rounded-[8px] bg-[#181818] p-8 ring-1 ring-white/10">
        <h1 className="text-xl font-semibold text-white">{title}</h1>
        <p className="text-sm leading-relaxed text-[#b3b3b3]">{message}</p>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex h-10 items-center gap-2 rounded-[4px] bg-[#E50914] px-5 text-sm font-semibold text-white hover:bg-[#c80812]"
            >
              <RotateCw className="h-4 w-4" aria-hidden="true" />
              <span>Retry</span>
            </button>
          )}
          <Link
            href="/"
            className="inline-flex h-10 items-center rounded-[4px] bg-[#2a2a2a] px-5 text-sm font-medium text-white hover:bg-[#3a3a3a]"
          >
            Back to Browse
          </Link>
        </div>
      </div>
    </div>
  );
}
