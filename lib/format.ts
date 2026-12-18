export function formatRuntime(minutes: number | null | undefined): string {
  if (!minutes || !Number.isFinite(minutes) || minutes <= 0) {
    return "";
  }
  const hrs = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  if (hrs === 0) return `${mins}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}

export function formatYear(dateOrYear: string | null | undefined): string {
  if (!dateOrYear) return "";
  const match = String(dateOrYear).match(/\d{4}/);
  return match ? match[0] : "";
}

export function formatStarRating(voteAverage: number | null | undefined): string {
  if (voteAverage == null || !Number.isFinite(voteAverage) || voteAverage <= 0) {
    return "4.5";
  }
  const fiveScale = voteAverage > 5 ? voteAverage / 2 : voteAverage;
  return Math.min(5, Math.max(0.5, fiveScale)).toFixed(1);
}

export function formatTimecode(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return "0:00";
  const rounded = Math.floor(totalSeconds);
  const hrs = Math.floor(rounded / 3600);
  const mins = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return "Unknown";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export interface GenreDefinition {
  slug: string;
  name: string;
  movieGenreId: number;
  tvGenreId: number;
}

export const HOME_GENRES: readonly GenreDefinition[] = [
  { slug: "action", name: "Action", movieGenreId: 28, tvGenreId: 10759 },
  { slug: "comedy", name: "Comedy", movieGenreId: 35, tvGenreId: 35 },
  { slug: "sci-fi", name: "Sci-Fi", movieGenreId: 878, tvGenreId: 10765 },
  { slug: "horror", name: "Horror", movieGenreId: 27, tvGenreId: 9648 },
  { slug: "drama", name: "Drama", movieGenreId: 18, tvGenreId: 18 },
  { slug: "animation", name: "Animation", movieGenreId: 16, tvGenreId: 16 },
] as const;

export const SPECIAL_COLLECTIONS: readonly GenreDefinition[] = [
  { slug: "nollywood", name: "Nollywood", movieGenreId: 18, tvGenreId: 18 },
  { slug: "christmas", name: "Holiday & Christmas", movieGenreId: 10751, tvGenreId: 10751 },
] as const;

export function getGenreBySlug(slug: string): GenreDefinition | null {
  const normalized = slug.toLowerCase().trim();
  return (
    HOME_GENRES.find((g) => g.slug === normalized) ??
    SPECIAL_COLLECTIONS.find((g) => g.slug === normalized) ??
    null
  );
}
