"use client";

import React from "react";
import type { ChristmasMovieEntry } from "@/lib/christmas";
import { ChristmasSuggestions } from "./christmas-suggestions";

interface ChristmasShowcaseProps {
  movies: readonly ChristmasMovieEntry[];
  showViewAllLink?: boolean;
}

export function ChristmasShowcase({
  movies,
  showViewAllLink = true,
}: ChristmasShowcaseProps) {
  return (
    <ChristmasSuggestions
      movies={movies}
      showViewAllLink={showViewAllLink}
    />
  );
}
