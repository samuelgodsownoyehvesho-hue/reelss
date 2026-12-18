package com.reel.cinema.core.network

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

object FlexibleIdSerializer : KSerializer<String> {
    override val descriptor: SerialDescriptor =
        PrimitiveSerialDescriptor("FlexibleId", PrimitiveKind.STRING)

    override fun serialize(encoder: Encoder, value: String) {
        encoder.encodeString(value)
    }

    override fun deserialize(decoder: Decoder): String {
        return if (decoder is JsonDecoder) {
            val element = decoder.decodeJsonElement()
            (element as? JsonPrimitive)?.contentOrNull ?: ""
        } else {
            decoder.decodeString()
        }
    }
}

@Serializable
data class GenreDto(
    val id: Int = 0,
    val name: String = ""
)

@Serializable
data class TitleDto(
    @Serializable(with = FlexibleIdSerializer::class)
    val id: String = "",
    val subjectId: String? = null,
    val imdbId: String? = null,
    val type: String = "movie",
    val title: String = "",
    val originalTitle: String? = null,
    val year: String = "",
    val rating: Double = 0.0,
    val popularity: Double? = null,
    val category: String? = null,
    val overview: String = "",
    val backdrop: String? = null,
    val poster: String? = null,
    val genres: List<GenreDto> = emptyList(),
    val runtime: Int? = null,
    val numberOfSeasons: Int? = null,
    val mood: String? = null,
    val curatedNote: String? = null
)

@Serializable
data class GenreRowDto(
    val slug: String = "",
    val name: String = "",
    val items: List<TitleDto> = emptyList()
)

@Serializable
data class HomeCatalogResponse(
    val code: Int = 0,
    val billboard: List<TitleDto> = emptyList(),
    val trending: List<TitleDto> = emptyList(),
    val newReleases: List<TitleDto> = emptyList(),
    val topTen: List<TitleDto> = emptyList(),
    val christmas: List<TitleDto> = emptyList(),
    val genreRows: List<GenreRowDto> = emptyList()
)

@Serializable
data class GenreCatalogResponse(
    val code: Int = 0,
    val slug: String = "",
    val name: String = "",
    val items: List<TitleDto> = emptyList(),
    val page: Int = 1,
    val hasMore: Boolean = false,
    val totalCount: Int = 0
)

@Serializable
data class CastMemberDto(
    val id: Int = 0,
    val name: String = "",
    val character: String = "",
    val profilePath: String? = null
)

@Serializable
data class SeasonSummaryDto(
    val seasonNumber: Int = 1,
    val name: String = "",
    val episodeCount: Int = 0
)

@Serializable
data class EpisodeDto(
    val id: Long = 0L,
    val episodeNumber: Int = 1,
    val seasonNumber: Int = 1,
    val name: String = "",
    val overview: String = "",
    val runtime: Int? = null,
    val stillPath: String? = null,
    val airDate: String = ""
)

@Serializable
data class TitleDetailDto(
    @Serializable(with = FlexibleIdSerializer::class)
    val id: String = "",
    val subjectId: String? = null,
    val imdbId: String? = null,
    val type: String = "movie",
    val title: String = "",
    val originalTitle: String? = null,
    val year: String = "",
    val rating: Double = 0.0,
    val popularity: Double? = null,
    val overview: String = "",
    val backdrop: String? = null,
    val poster: String? = null,
    val genres: List<GenreDto> = emptyList(),
    val runtime: Int? = null,
    val statusLabel: String? = null,
    val cast: List<CastMemberDto> = emptyList(),
    val similar: List<TitleDto> = emptyList(),
    val seasons: List<SeasonSummaryDto> = emptyList(),
    val initialEpisodes: List<EpisodeDto> = emptyList()
)

@Serializable
data class TitleDetailResponse(
    val code: Int = 0,
    val detail: TitleDetailDto? = null,
    val error: String? = null
)

@Serializable
data class SearchResultDto(
    @Serializable(with = FlexibleIdSerializer::class)
    val id: String = "",
    val subjectId: String? = null,
    val type: String = "movie",
    val title: String = "",
    val year: String = "",
    val poster: String? = null,
    val detailPath: String? = null
)

@Serializable
data class SearchResponse(
    val code: Int = 0,
    val results: List<SearchResultDto> = emptyList()
)

@Serializable
data class SeriesEpisodeInfoDto(
    val season: Int = 1,
    val episode: Int = 1,
    val name: String = "",
    val overview: String? = null,
    val airDate: String? = null,
    val runtime: Int? = null
)

@Serializable
data class SeriesSeasonInfoDto(
    val seasonNumber: Int = 1,
    val name: String = "",
    val episodeCount: Int = 0,
    val episodes: List<SeriesEpisodeInfoDto> = emptyList()
)

@Serializable
data class CompleteSeriesResponse(
    val code: Int = 0,
    val title: String = "",
    val imdbId: String? = null,
    val subjectId: String? = null,
    val totalSeasons: Int = 0,
    val totalEpisodes: Int = 0,
    val source: String = "",
    val seasons: List<SeriesSeasonInfoDto> = emptyList()
)

@Serializable
data class SeasonEpisodesResponse(
    val episodes: List<EpisodeDto> = emptyList()
)

@Serializable
data class MovieboxLinkDto(
    val id: String = "",
    val quality: String = "HD",
    val resolution: Int = 720,
    val codec: String = "H264",
    val url: String = "",
    val size: Long = 0L,
    val sizeLabel: String = "Unknown",
    val direct: Boolean = false,
    val signCookie: String = "",
    val streamUrl: String = "",
    val downloadUrl: String = ""
)

@Serializable
data class SubtitleTrackDto(
    val id: String = "",
    val lang: String = "en",
    val label: String = "English",
    val format: String = "srt",
    val url: String = "",
    val vttUrl: String = "",
    val source: String = ""
)

@Serializable
data class SubtitleListResponse(
    val code: Int = 0,
    val subtitles: List<SubtitleTrackDto> = emptyList()
)

@Serializable
data class MovieboxResolveResponse(
    val code: Int = 0,
    val subjectId: String? = null,
    val detailPath: String? = null,
    val title: String = "",
    val durationSeconds: Int? = null,
    val links: List<MovieboxLinkDto> = emptyList(),
    val subtitles: List<SubtitleTrackDto> = emptyList(),
    val error: String? = null
)

@Serializable
data class TitleMetaPayload(
    val title: String,
    val year: String? = null,
    val runtime: Int? = null,
    val rating: Double? = null,
    val overview: String? = null,
    val backdrop: String? = null,
    val poster: String? = null,
    val imdbId: String? = null
)

@Serializable
data class WatchlistRequest(
    val deviceId: String,
    val tmdbId: Long,
    val type: String,
    val titleMeta: TitleMetaPayload? = null
)

@Serializable
data class WatchlistItemDto(
    @Serializable(with = FlexibleIdSerializer::class)
    val id: String = "",
    val imdbId: String? = null,
    val type: String = "movie",
    val title: String = "",
    val year: String = "",
    val rating: Double = 0.0,
    val overview: String = "",
    val backdrop: String? = null,
    val poster: String? = null,
    val runtime: Int? = null,
    val addedAt: Long = 0L
)

@Serializable
data class WatchlistResponse(
    val items: List<WatchlistItemDto> = emptyList()
)

@Serializable
data class WatchlistMutationResponse(
    val saved: Boolean = false,
    val removed: Boolean = false
)

@Serializable
data class ProgressPostRequest(
    val deviceId: String,
    val tmdbId: Long,
    val type: String,
    val season: Int = 0,
    val episode: Int = 0,
    val seconds: Int,
    val duration: Int,
    val titleMeta: TitleMetaPayload? = null
)

@Serializable
data class ProgressItemDto(
    val tmdbId: Long = 0L,
    val type: String = "movie",
    val season: Int = 0,
    val episode: Int = 0,
    val seconds: Int = 0,
    val duration: Int = 0,
    val updatedAt: Long = 0L,
    val title: String = "",
    val year: String = "",
    val rating: Double = 0.0,
    val overview: String = "",
    val backdrop: String? = null,
    val poster: String? = null,
    val runtime: Int? = null
)

@Serializable
data class ProgressResponse(
    val items: List<ProgressItemDto> = emptyList()
)

@Serializable
data class ProgressPostResponse(
    val saved: Boolean = false,
    val updatedAt: Long = 0L
)

@Serializable
data class HealthResponse(
    val ok: Boolean = false,
    val ffmpeg: Boolean = false,
    val ffmpegVersion: String? = null,
    val error: String? = null,
    val checkedAt: Long = 0L
)

fun resolveMediaImageUrl(raw: String?, tmdbWidth: String = "w500"): String? {
    val trimmed = raw?.trim().orEmpty()
    if (trimmed.isEmpty()) return null
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) return trimmed
    if (trimmed.startsWith("//")) return "https:$trimmed"
    return if (trimmed.startsWith("/")) {
        "https://image.tmdb.org/t/p/$tmdbWidth$trimmed"
    } else {
        "https://image.tmdb.org/t/p/$tmdbWidth/$trimmed"
    }
}

