"use client";

import React, { useState } from "react";
import type { ChristmasMovieEntry } from "@/lib/christmas";
import { ChristmasSuggestions } from "./christmas-suggestions";
import { ChristmasCardsSection } from "./christmas-cards-section";

interface ChristmasShowcaseProps {
  movies: ChristmasMovieEntry[];
  showViewAllLink?: boolean;
  initialThemeId?: string | null;
  initialMovieId?: number | null;
  initialRecipient?: string | null;
  initialSender?: string | null;
  initialNote?: string | null;
}

export function ChristmasShowcase({
  movies,
  showViewAllLink = true,
  initialThemeId,
  initialMovieId,
  initialRecipient,
  initialSender,
  initialNote,
}: ChristmasShowcaseProps) {
  const [pairedMovieId, setPairedMovieId] = useState<number | null>(
    initialMovieId ?? null
  );

  const handleSelectForCard = (movieId: number) => {
    setPairedMovieId(movieId);
    if (typeof document !== "undefined") {
      document
        .getElementById("holiday-cards")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return (
    <div className="space-y-4">
      <ChristmasSuggestions
        movies={movies}
        onSelectForCard={handleSelectForCard}
        showViewAllLink={showViewAllLink}
      />
      <ChristmasCardsSection
        movies={movies}
        initialThemeId={initialThemeId}
        initialMovieId={pairedMovieId}
        initialRecipient={initialRecipient}
        initialSender={initialSender}
        initialNote={initialNote}
      />
    </div>
  );
}
