import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTitleDetail } from "@/lib/tmdb";
import { fetchCinemetaTitleDetail, parseImdbNumericId } from "@/lib/cinemeta";
import { resolveTmdbImage } from "@/lib/images";
import { getMovieboxSubjectDetail } from "@/lib/moviebox";
import { PRIMARY_DOWNLOAD_HOST, SECONDARY_DOWNLOAD_HOST } from "@/lib/file-resolver";
import { OneClickDownloader } from "@/components/one-click-downloader";

export const dynamic = "force-dynamic";

interface TitlePageProps {
  params: Promise<{ type: string; id: string }>;
  searchParams?: Promise<{ t?: string; y?: string }>;
}

interface ResolvedPageDetail {
  id: number | string;
  imdbId: string | null;
  type: "movie" | "tv";
  title: string;
  year: string;
  poster: string | null;
  backdrop: string | null;
  overview: string;
}

import { fetchBraflixMeta } from "@/lib/file-resolver";

const resolveTitlePageDetail = cache(
  async (
    type: "movie" | "tv",
    rawId: string,
    hintTitle?: string,
    hintYear?: string
  ): Promise<ResolvedPageDetail | null> => {
    const trimmed = rawId.trim();
  const isImdb = /^tt\d{5,10}$/.test(trimmed);
  const isNumeric = /^\d+$/.test(trimmed);

  if (!isImdb && !isNumeric) {
    return null;
  }

  // Direct MovieBox subjectId (typically 15-19 digits)
  if (isNumeric && trimmed.length >= 13) {
    const mb = await getMovieboxSubjectDetail(trimmed).catch(() => null);
    if (mb) {
      return {
        id: mb.subjectId,
        imdbId: null,
        type: mb.type,
        title: mb.title,
        year: mb.year,
        poster: mb.poster,
        backdrop: mb.backdrop,
        overview: mb.overview,
      };
    }
    const cleanHint = hintTitle?.trim();
    return {
      id: trimmed,
      imdbId: null,
      type,
      title: cleanHint || `Title #${trimmed}`,
      year: hintYear?.trim().slice(0, 4) || "",
      poster: null,
      backdrop: null,
      overview: "",
    };
  }

  if (isImdb) {
    const cineDetail =
      (await fetchCinemetaTitleDetail(type, trimmed).catch(() => null)) ||
      (await fetchCinemetaTitleDetail(
        type === "movie" ? "tv" : "movie",
        trimmed
      ).catch(() => null));

    const braflix = await fetchBraflixMeta(
      cineDetail?.type || type,
      trimmed
    );

    if (cineDetail) {
      const realMetaId =
        cineDetail.id && cineDetail.id !== parseImdbNumericId(trimmed)
          ? cineDetail.id
          : null;
      return {
        id: braflix.media?.tmdbId || realMetaId || trimmed,
        imdbId: braflix.media?.imdbId || cineDetail.imdbId || trimmed,
        type: cineDetail.type,
        title: cineDetail.title,
        year: cineDetail.year,
        poster: cineDetail.poster,
        backdrop: cineDetail.backdrop,
        overview: cineDetail.overview,
      };
    }

    if (braflix.media) {
      return {
        id: braflix.media.tmdbId || trimmed,
        imdbId: braflix.media.imdbId || trimmed,
        type: braflix.media.type === "tv" ? "tv" : type,
        title: braflix.media.title || `Title ${trimmed}`,
        year: braflix.media.year || "",
        poster: braflix.media.poster ?? null,
        backdrop: braflix.media.backdrop ?? null,
        overview: "",
      };
    }

    if (braflix.status === 404) {
      return null;
    }

    return {
      id: trimmed,
      imdbId: trimmed,
      type,
      title: `IMDb ${trimmed}`,
      year: "",
      poster: null,
      backdrop: null,
      overview: "",
    };
  }

  const tmdbId = Number(trimmed);
  if (!Number.isInteger(tmdbId) || tmdbId <= 0) {
    return null;
  }

  const detail = await getTitleDetail(type, tmdbId).catch(() => null);
  if (detail) {
    return {
      id: detail.id,
      imdbId: detail.imdbId ?? null,
      type: detail.type,
      title: detail.title,
      year: detail.year,
      poster: detail.poster,
      backdrop: detail.backdrop,
      overview: detail.overview,
    };
  }

  // Fallback metadata when TMDB_API_KEY is unset and title isn't cached locally
  const braflix = await fetchBraflixMeta(type, String(tmdbId));
  if (braflix.media) {
    return {
      id: braflix.media.tmdbId || tmdbId,
      imdbId: braflix.media.imdbId || null,
      type: braflix.media.type === "tv" ? "tv" : type,
      title: braflix.media.title || `Title #${tmdbId}`,
      year: braflix.media.year || "",
      poster: braflix.media.poster ?? null,
      backdrop: braflix.media.backdrop ?? null,
      overview: "",
    };
  }

  if (braflix.status === 404) {
    return null;
  }

  return {
    id: tmdbId,
    imdbId: null,
    type,
    title: `Title #${tmdbId}`,
    year: "",
    poster: null,
    backdrop: null,
    overview: "",
  };
});

export async function generateMetadata({
  params,
  searchParams,
}: TitlePageProps): Promise<Metadata> {
  const { type, id } = await params;
  const sp = searchParams ? await searchParams : undefined;
  if (type !== "movie" && type !== "tv") {
    return { title: "Title Not Found" };
  }

  const detail = await resolveTitlePageDetail(type, id, sp?.t, sp?.y);
  if (!detail) {
    return { title: "Title Not Found" };
  }

  return {
    title: detail.year ? `${detail.title} (${detail.year})` : detail.title,
    description: detail.overview || `Download ${detail.title} on Reel.`,
  };
}

export default async function TitleDetailPage({ params, searchParams }: TitlePageProps) {
  const { type, id } = await params;
  const sp = searchParams ? await searchParams : undefined;
  if (type !== "movie" && type !== "tv") {
    notFound();
  }

  const detail = await resolveTitlePageDetail(type, id, sp?.t, sp?.y);
  if (!detail) {
    notFound();
  }

  const heroImage = resolveTmdbImage(detail.backdrop || detail.poster, "hero", detail.id);
  const posterImage = resolveTmdbImage(detail.poster, "detail", detail.id);

  return (
    <OneClickDownloader
      type={detail.type}
      id={detail.id}
      imdbId={detail.imdbId}
      title={detail.title}
      year={detail.year}
      poster={posterImage.src}
      backdrop={heroImage.src}
      overview={detail.overview}
    />
  );
}
