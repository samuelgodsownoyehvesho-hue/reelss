"use client";

import React from "react";
import { Flag, ShieldCheck } from "lucide-react";

export interface PublicHostSource {
  hostId: number;
  name: string;
  adFree: boolean;
  url: string;
}

interface ServerTabsProps {
  sources: PublicHostSource[];
  activeIndex: number;
  onSelect: (index: number) => void;
  onReportBroken: (hostId: number) => void;
  reportedHostIds: Set<number>;
}

export function ServerTabs({
  sources,
  activeIndex,
  onSelect,
  onReportBroken,
  reportedHostIds,
}: ServerTabsProps) {
  if (sources.length === 0) return null;

  const activeHost = sources[activeIndex];
  const alreadyReported = activeHost
    ? reportedHostIds.has(activeHost.hostId)
    : false;

  return (
    <div
      role="region"
      aria-label="Stream server selector"
      className="flex flex-wrap items-center gap-2 rounded-[8px] bg-[#141414]/90 p-1.5 backdrop-blur-md ring-1 ring-white/15"
    >
      <div
        role="tablist"
        aria-label="Embed servers"
        className="flex flex-wrap items-center gap-1"
      >
        {sources.map((source, idx) => {
          const isActive = idx === activeIndex;
          return (
            <button
              key={source.hostId}
              role="tab"
              type="button"
              aria-selected={isActive}
              onClick={() => onSelect(idx)}
              className={`inline-flex h-9 items-center gap-1.5 rounded-[4px] px-3 text-xs font-medium whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
                isActive
                  ? "bg-[#E50914] text-white"
                  : "bg-[#181818] text-[#b3b3b3] hover:bg-[#2a2a2a] hover:text-white"
              }`}
            >
              <span>{source.name}</span>
              {source.adFree && (
                <span
                  className={`inline-flex items-center gap-0.5 text-[0.65rem] uppercase tracking-[0.06em] ${
                    isActive ? "text-white/95" : "text-emerald-400"
                  }`}
                >
                  <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                  <span>clean</span>
                </span>
              )}
            </button>
          );
        })}
      </div>

      {activeHost && (
        <button
          type="button"
          disabled={alreadyReported}
          onClick={() => onReportBroken(activeHost.hostId)}
          aria-label={`Report ${activeHost.name} as broken`}
          className="inline-flex h-9 items-center gap-1 rounded-[4px] bg-[#181818] px-2.5 text-xs text-[#b3b3b3] hover:bg-[#2a2a2a] hover:text-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
        >
          <Flag className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">
            {alreadyReported ? "Reported" : "Report"}
          </span>
        </button>
      )}
    </div>
  );
}
