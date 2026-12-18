package com.reel.cinema.core.repository

import com.reel.cinema.core.database.CachedCatalogDao
import com.reel.cinema.core.database.CachedCatalogEntity
import com.reel.cinema.core.database.WatchHistoryDao
import com.reel.cinema.core.database.WatchHistoryEntity
import com.reel.cinema.core.datastore.AppPreferences
import com.reel.cinema.core.network.CompleteSeriesResponse
import com.reel.cinema.core.network.EpisodeDto
import com.reel.cinema.core.network.GenreCatalogResponse
import com.reel.cinema.core.network.HealthResponse
import com.reel.cinema.core.network.HomeCatalogResponse
import com.reel.cinema.core.network.MovieboxResolveResponse
import com.reel.cinema.core.network.ProgressPostRequest
import com.reel.cinema.core.network.ReelApiService
import com.reel.cinema.core.network.SearchResultDto
import com.reel.cinema.core.network.SubtitleTrackDto
import com.reel.cinema.core.network.TitleDetailDto
import com.reel.cinema.core.network.TitleMetaPayload
import com.reel.cinema.core.network.WatchlistItemDto
import com.reel.cinema.core.network.WatchlistRequest
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.Request
import javax.inject.Inject
import javax.inject.Singleton

data class HealthCheckResult(
    val health: HealthResponse,
    val resolvedBaseUrl: String
)

@Singleton
class ReelRepository @Inject constructor(
    private val api: ReelApiService,
    private val okHttpClient: OkHttpClient,
    private val appPreferences: AppPreferences,
    private val watchHistoryDao: WatchHistoryDao,
    private val cachedCatalogDao: CachedCatalogDao,
    private val json: Json
) {
    private suspend inline fun <T> safeSuspend(block: () -> T): Result<T> {
        return try {
            Result.success(block())
        } catch (ce: CancellationException) {
            throw ce
        } catch (t: Throwable) {
            Result.failure(t)
        }
    }

    suspend fun fetchHomeCatalog(forceRefresh: Boolean = false): Result<HomeCatalogResponse> {
        return runCatching {
            val remote = api.getHomeCatalog(refresh = if (forceRefresh) "1" else null)
            cachedCatalogDao.upsert(
                CachedCatalogEntity(
                    cacheKey = "home",
                    jsonPayload = json.encodeToString(remote)
                )
            )
            remote
        }.recoverCatching { err ->
            val cached = cachedCatalogDao.getByKey("home")
                ?: throw err
            json.decodeFromString<HomeCatalogResponse>(cached.jsonPayload)
        }
    }

    suspend fun fetchGenreCatalog(
        genreSlug: String,
        forceRefresh: Boolean = false,
        page: Int = 1,
        sort: String? = null,
        type: String? = null,
        subGenre: String? = null
    ): Result<GenreCatalogResponse> {
        val cacheKey = "genre:$genreSlug:${sort ?: "default"}:${type ?: "all"}:${subGenre ?: "all"}"
        return runCatching {
            val remote = api.getGenreCatalog(
                genre = genreSlug,
                page = if (page > 1) page else null,
                sort = sort,
                type = type,
                subGenre = subGenre,
                refresh = if (forceRefresh) "1" else null
            )
            if (page == 1) {
                cachedCatalogDao.upsert(
                    CachedCatalogEntity(
                        cacheKey = cacheKey,
                        jsonPayload = json.encodeToString(remote)
                    )
                )
            }
            remote
        }.recoverCatching { err ->
            if (page > 1) throw err
            val cached = cachedCatalogDao.getByKey(cacheKey)
                ?: throw err
            json.decodeFromString<GenreCatalogResponse>(cached.jsonPayload)
        }
    }

    suspend fun fetchTitleDetail(type: String, id: String): Result<TitleDetailDto> = safeSuspend {
        val res = api.getTitleDetail(type = type, id = id)
        res.detail ?: error(res.error ?: "Title details unavailable")
    }

    suspend fun search(query: String): Result<List<SearchResultDto>> = safeSuspend {
        if (query.isBlank()) return@safeSuspend emptyList()
        api.searchTitles(query.trim()).results
    }

    suspend fun fetchCompleteSeries(
        id: String,
        title: String? = null,
        year: String? = null,
        imdbId: String? = null
    ): Result<CompleteSeriesResponse> = safeSuspend {
        api.getCompleteSeries(id = id, title = title, year = year, imdbId = imdbId)
    }

    suspend fun fetchSeasonEpisodes(id: String, season: Int): Result<List<EpisodeDto>> = safeSuspend {
        api.getSeasonEpisodes(id = id, season = season).episodes
    }

    suspend fun resolvePlayableLinks(
        type: String,
        id: String,
        title: String?,
        year: String?,
        season: Int?,
        episode: Int?,
        allow4k: Boolean = false,
        forceRefresh: Boolean = false
    ): Result<MovieboxResolveResponse> = safeSuspend {
        api.resolveMovieboxLinks(
            type = type,
            id = id,
            title = title,
            year = year,
            season = if (type == "tv") season else null,
            episode = if (type == "tv") episode else null,
            allow4k = if (allow4k) "1" else "0",
            refresh = if (forceRefresh) "1" else null
        )
    }

    suspend fun fetchSubtitles(
        type: String,
        id: String? = null,
        imdbId: String? = null,
        title: String? = null,
        year: String? = null,
        season: Int? = null,
        episode: Int? = null
    ): List<SubtitleTrackDto> {
        return try {
            api.getSubtitles(
                type = if (type == "tv") "tv" else "movie",
                id = id?.takeIf { it.isNotBlank() },
                imdbId = imdbId?.takeIf { it.isNotBlank() },
                title = title?.takeIf { it.isNotBlank() },
                year = year?.takeIf { it.isNotBlank() },
                season = if (type == "tv") season else null,
                episode = if (type == "tv") episode else null
            ).subtitles
        } catch (ce: CancellationException) {
            throw ce
        } catch (_: Throwable) {
            emptyList()
        }
    }

    suspend fun getWatchlist(): List<WatchlistItemDto> {
        val deviceId = appPreferences.getOrCreateDeviceId()
        return runCatching { api.getWatchlist(deviceId).items }.getOrDefault(emptyList())
    }

    suspend fun setWatchlistSaved(detail: TitleDetailDto, saved: Boolean): Boolean {
        val numericId = detail.id.toLongOrNull() ?: return false
        val deviceId = appPreferences.getOrCreateDeviceId()
        return runCatching {
            if (saved) {
                api.addToWatchlist(
                    WatchlistRequest(
                        deviceId = deviceId,
                        tmdbId = numericId,
                        type = detail.type,
                        titleMeta = TitleMetaPayload(
                            title = detail.title,
                            year = detail.year,
                            runtime = detail.runtime,
                            rating = detail.rating,
                            overview = detail.overview,
                            backdrop = detail.backdrop,
                            poster = detail.poster,
                            imdbId = detail.imdbId
                        )
                    )
                ).saved
            } else {
                api.removeFromWatchlist(deviceId, numericId, detail.type).removed
            }
        }.getOrDefault(false)
    }

    fun observeLocalWatchHistory(): Flow<List<WatchHistoryEntity>> =
        watchHistoryDao.observeRecentHistory()

    suspend fun getResumePositionMs(historyKey: String): Long {
        return watchHistoryDao.getByKey(historyKey)?.positionMs ?: 0L
    }

    suspend fun savePlaybackProgress(
        historyKey: String,
        titleId: String,
        mediaType: String,
        title: String,
        posterUrl: String?,
        season: Int,
        episode: Int,
        positionMs: Long,
        durationMs: Long,
        localUri: String?
    ) {
        watchHistoryDao.upsert(
            WatchHistoryEntity(
                historyKey = historyKey,
                titleId = titleId,
                mediaType = mediaType,
                title = title,
                posterUrl = posterUrl,
                seasonNumber = season,
                episodeNumber = episode,
                positionMs = positionMs.coerceAtLeast(0L),
                durationMs = durationMs.coerceAtLeast(0L),
                localUri = localUri,
                updatedAt = System.currentTimeMillis()
            )
        )

        val numericId = titleId.toLongOrNull() ?: return
        val deviceId = appPreferences.getOrCreateDeviceId()
        runCatching {
            api.saveProgress(
                ProgressPostRequest(
                    deviceId = deviceId,
                    tmdbId = numericId,
                    type = mediaType,
                    season = if (mediaType == "tv") season.coerceAtLeast(1) else 0,
                    episode = if (mediaType == "tv") episode.coerceAtLeast(1) else 0,
                    seconds = (positionMs / 1000L).toInt().coerceAtLeast(0),
                    duration = (durationMs / 1000L).toInt().coerceAtLeast(0),
                    titleMeta = TitleMetaPayload(
                        title = title,
                        poster = posterUrl
                    )
                )
            )
        }
    }

    suspend fun checkServerHealth(candidateBaseUrl: String? = null): Result<HealthCheckResult> = runCatching {
        withContext(Dispatchers.IO) {
            val base = if (!candidateBaseUrl.isNullOrBlank()) {
                AppPreferences.normalizeBackendUrl(candidateBaseUrl)
            } else {
                appPreferences.getBackendBaseUrl().trimEnd('/')
            }
            val request = Request.Builder()
                .url("$base/api/health")
                .header("Accept", "application/json")
                .get()
                .build()

            okHttpClient.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    error("HTTP ${response.code}")
                }
                val bodyText = response.body?.string().orEmpty()
                if (bodyText.isBlank()) error("Empty health response")
                val parsed = json.decodeFromString<HealthResponse>(bodyText)
                val finalUrl = response.request.url
                val defaultPort = (finalUrl.scheme == "https" && finalUrl.port == 443) ||
                    (finalUrl.scheme == "http" && finalUrl.port == 80)
                val canonicalBase = if (defaultPort) {
                    "${finalUrl.scheme}://${finalUrl.host}"
                } else {
                    "${finalUrl.scheme}://${finalUrl.host}:${finalUrl.port}"
                }
                HealthCheckResult(health = parsed, resolvedBaseUrl = canonicalBase)
            }
        }
    }

    suspend fun resolveAbsoluteUrl(relativeOrAbsolute: String): String {
        if (relativeOrAbsolute.startsWith("http://") || relativeOrAbsolute.startsWith("https://")) {
            return relativeOrAbsolute
        }
        val base = appPreferences.getBackendBaseUrl().trimEnd('/')
        val path = if (relativeOrAbsolute.startsWith("/")) relativeOrAbsolute else "/$relativeOrAbsolute"
        return "$base$path"
    }
}
