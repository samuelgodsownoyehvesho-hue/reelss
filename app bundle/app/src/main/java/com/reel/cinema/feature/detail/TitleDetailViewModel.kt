package com.reel.cinema.feature.detail

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.reel.cinema.core.database.DownloadDao
import com.reel.cinema.core.database.DownloadStatus
import com.reel.cinema.core.database.DownloadedMediaEntity
import com.reel.cinema.core.datastore.AppPreferences
import com.reel.cinema.core.download.DownloadController
import com.reel.cinema.core.download.DownloadOrganizer
import com.reel.cinema.core.download.EnqueueOutcome
import com.reel.cinema.core.network.MovieboxLinkDto
import com.reel.cinema.core.network.SeriesEpisodeInfoDto
import com.reel.cinema.core.network.SeriesSeasonInfoDto
import com.reel.cinema.core.network.SubtitleTrackDto
import com.reel.cinema.core.network.TitleDetailDto
import com.reel.cinema.core.repository.ReelRepository
import com.reel.cinema.feature.player.PlaybackRequest
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import javax.inject.Inject

data class TitleDetailUiState(
    val isLoading: Boolean = true,
    val detail: TitleDetailDto? = null,
    val seasons: List<SeriesSeasonInfoDto> = emptyList(),
    val selectedSeason: Int = 1,
    val selectedEpisode: Int = 1,
    val resolvedSeason: Int = -1,
    val resolvedEpisode: Int = -1,
    val resolvedDurationSeconds: Int? = null,
    val links: List<MovieboxLinkDto> = emptyList(),
    val subtitles: List<SubtitleTrackDto> = emptyList(),
    val isResolvingLinks: Boolean = false,
    val linksError: String? = null,
    val isInWatchlist: Boolean = false,
    val dataSaverSelected: Boolean = false,
    val offlineMatch: DownloadedMediaEntity? = null,
    val isBatchDownloading: Boolean = false,
    val batchProgressText: String? = null,
    val statusBanner: String? = null,
    val error: String? = null
)

@HiltViewModel
class TitleDetailViewModel @Inject constructor(
    private val repository: ReelRepository,
    private val downloadController: DownloadController,
    private val downloadDao: DownloadDao,
    private val appPreferences: AppPreferences
) : ViewModel() {

    private val _uiState = MutableStateFlow(TitleDetailUiState())
    val uiState: StateFlow<TitleDetailUiState> = _uiState.asStateFlow()

    private var currentType: String = "movie"
    private var currentId: String = ""
    private var offlineObserverJob: Job? = null
    private var resolveLinksJob: Job? = null
    private var batchDownloadJob: Job? = null
    private var resolveRequestId: Long = 0L

    fun load(type: String, id: String) {
        if (currentType == type && currentId == id && _uiState.value.detail != null) return
        currentType = type
        currentId = id

        viewModelScope.launch {
            val settings = appPreferences.settingsFlow.first()
            _uiState.update {
                it.copy(
                    isLoading = true,
                    error = null,
                    dataSaverSelected = settings.dataSaverEnabled
                )
            }

            repository.fetchTitleDetail(type, id)
                .onSuccess { detail ->
                    val watchlist = repository.getWatchlist()
                    val isSaved = watchlist.any {
                        it.id == detail.id && it.type == detail.type
                    }
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            detail = detail,
                            isInWatchlist = isSaved
                        )
                    }

                    if (detail.type == "tv") {
                        loadSeriesMetadata(detail)
                    } else {
                        observeOfflineDownload(detail.type, id, 0, 0)
                        resolveLinks(detail, 0, 0, forceRefresh = false)
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            error = err.localizedMessage ?: "Failed to load title details"
                        )
                    }
                }
        }
    }

    private fun loadSeriesMetadata(detail: TitleDetailDto) {
        viewModelScope.launch {
            val lookupId = detail.subjectId?.takeIf { it.isNotBlank() } ?: detail.id.ifBlank { currentId }
            val complete = withTimeoutOrNull(18_000L) {
                repository.fetchCompleteSeries(
                    id = lookupId,
                    title = detail.title,
                    year = detail.year,
                    imdbId = detail.imdbId
                ).getOrNull()
            }

            val mappedSeasons = if (complete != null && complete.seasons.isNotEmpty()) {
                complete.seasons
            } else {
                detail.seasons.map { s ->
                    SeriesSeasonInfoDto(
                        seasonNumber = s.seasonNumber,
                        name = s.name,
                        episodeCount = s.episodeCount,
                        episodes = (1..s.episodeCount.coerceAtLeast(1)).map { epNum ->
                            SeriesEpisodeInfoDto(
                                season = s.seasonNumber,
                                episode = epNum,
                                name = "Episode $epNum"
                            )
                        }
                    )
                }
            }

            val firstSeason = mappedSeasons.firstOrNull()?.seasonNumber ?: 1
            val firstEp = mappedSeasons.firstOrNull()?.episodes?.firstOrNull()?.episode ?: 1
            _uiState.update {
                it.copy(
                    seasons = mappedSeasons,
                    selectedSeason = firstSeason,
                    selectedEpisode = firstEp
                )
            }
            observeOfflineDownload("tv", currentId, firstSeason, firstEp)
            resolveLinks(detail, firstSeason, firstEp, forceRefresh = false)
        }
    }

    fun selectSeasonAndEpisode(season: Int, episode: Int) {
        val detail = _uiState.value.detail ?: return
        resolveLinksJob?.cancel()
        _uiState.update {
            it.copy(
                selectedSeason = season,
                selectedEpisode = episode,
                resolvedSeason = -1,
                resolvedEpisode = -1,
                links = emptyList(),
                subtitles = emptyList(),
                isResolvingLinks = true,
                linksError = null,
                statusBanner = null
            )
        }
        observeOfflineDownload("tv", currentId, season, episode)
        resolveLinks(detail, season, episode, forceRefresh = false)
    }

    private fun observeOfflineDownload(type: String, id: String, season: Int, episode: Int) {
        val mediaKey = DownloadOrganizer.buildMediaKey(type, id, season, episode)
        offlineObserverJob?.cancel()
        offlineObserverJob = viewModelScope.launch {
            downloadDao.observeCompletedByMediaKey(mediaKey).collect { entity ->
                _uiState.update { it.copy(offlineMatch = entity) }
            }
        }
    }

    fun refreshLinks() {
        val state = _uiState.value
        val detail = state.detail ?: return
        val se = if (detail.type == "tv") state.selectedSeason else 0
        val ep = if (detail.type == "tv") state.selectedEpisode else 0
        resolveLinks(detail, se, ep, forceRefresh = true)
    }

    private fun resolveLinks(
        detail: TitleDetailDto,
        season: Int,
        episode: Int,
        forceRefresh: Boolean
    ) {
        resolveLinksJob?.cancel()
        val requestId = ++resolveRequestId
        val targetSeason = if (detail.type == "tv") season else 0
        val targetEpisode = if (detail.type == "tv") episode else 0

        resolveLinksJob = viewModelScope.launch {
            _uiState.update {
                it.copy(
                    isResolvingLinks = true,
                    resolvedSeason = -1,
                    resolvedEpisode = -1,
                    links = emptyList(),
                    subtitles = emptyList(),
                    linksError = null
                )
            }

            try {
                val lookupId = detail.subjectId?.takeIf { it.isNotBlank() } ?: detail.id.ifBlank { currentId }
                val timedResult = withTimeoutOrNull(28_000L) {
                    repository.resolvePlayableLinks(
                        type = detail.type,
                        id = lookupId,
                        title = detail.title,
                        year = detail.year,
                        season = targetSeason,
                        episode = targetEpisode,
                        allow4k = false,
                        forceRefresh = forceRefresh
                    )
                }

                val current = _uiState.value
                val isCurrentSelection = requestId == resolveRequestId &&
                    (detail.type != "tv" || (current.selectedSeason == targetSeason && current.selectedEpisode == targetEpisode))

                if (!isCurrentSelection) return@launch

                if (timedResult == null) {
                    _uiState.update {
                        it.copy(
                            isResolvingLinks = false,
                            links = emptyList(),
                            linksError = "Stream resolution timed out. Tap Refresh to try again."
                        )
                    }
                    return@launch
                }

                timedResult.onSuccess { res ->
                    _uiState.update {
                        it.copy(
                            isResolvingLinks = false,
                            resolvedSeason = targetSeason,
                            resolvedEpisode = targetEpisode,
                            resolvedDurationSeconds = res.durationSeconds ?: it.resolvedDurationSeconds,
                            links = res.links,
                            subtitles = res.subtitles,
                            linksError = if (res.links.isEmpty()) "No streams available for this selection yet." else null
                        )
                    }
                }.onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isResolvingLinks = false,
                            links = emptyList(),
                            linksError = err.localizedMessage ?: "Failed to resolve media links"
                        )
                    }
                }
            } catch (ce: CancellationException) {
                throw ce
            } catch (t: Throwable) {
                if (requestId == resolveRequestId) {
                    _uiState.update {
                        it.copy(
                            isResolvingLinks = false,
                            links = emptyList(),
                            linksError = t.localizedMessage ?: "Failed to resolve media links"
                        )
                    }
                }
            } finally {
                if (requestId == resolveRequestId) {
                    _uiState.update { current ->
                        if (current.isResolvingLinks) current.copy(isResolvingLinks = false) else current
                    }
                }
            }
        }
    }

    fun toggleWatchlist() {
        val detail = _uiState.value.detail ?: return
        val next = !_uiState.value.isInWatchlist
        viewModelScope.launch {
            val ok = repository.setWatchlistSaved(detail, next)
            if (ok) {
                _uiState.update { it.copy(isInWatchlist = next) }
            }
        }
    }

    fun setDataSaverSelected(enabled: Boolean) {
        _uiState.update { it.copy(dataSaverSelected = enabled) }
    }

    suspend fun buildPlaybackRequest(link: MovieboxLinkDto? = null): PlaybackRequest? {
        val state = _uiState.value
        val offline = state.offlineMatch
        val detail = state.detail ?: return null
        val se = if (detail.type == "tv") state.selectedSeason else 0
        val ep = if (detail.type == "tv") state.selectedEpisode else 0
        val historyKey = DownloadOrganizer.buildMediaKey(detail.type, currentId, se, ep)
        val fallbackDurationMs = (state.resolvedDurationSeconds?.toLong()?.takeIf { it > 0L }?.times(1000L))
            ?: ((detail.runtime ?: 0).toLong().takeIf { it > 0L }?.times(60_000L))
            ?: 0L

        if (offline != null && !offline.localContentUri.isNullOrBlank()) {
            return PlaybackRequest(
                titleId = currentId,
                imdbId = detail.imdbId,
                mediaType = detail.type,
                title = if (detail.type == "tv") "${detail.title} S${se}E${ep}" else detail.title,
                posterUrl = detail.poster,
                season = se,
                episode = ep,
                streamUrl = offline.localContentUri,
                isLocalOffline = true,
                historyKey = historyKey,
                fallbackDurationMs = fallbackDurationMs,
                subtitles = state.subtitles
            )
        }

        val chosen = link ?: pickPreferredLink(state.links) ?: return null
        val rawPath = chosen.streamUrl.ifBlank { chosen.url }
        val absUrl = repository.resolveAbsoluteUrl(rawPath)
        return PlaybackRequest(
            titleId = currentId,
            imdbId = detail.imdbId,
            mediaType = detail.type,
            title = if (detail.type == "tv") "${detail.title} S${se}E${ep}" else detail.title,
            posterUrl = detail.poster,
            season = se,
            episode = ep,
            streamUrl = absUrl,
            signCookie = chosen.signCookie,
            isLocalOffline = false,
            historyKey = historyKey,
            fallbackDurationMs = fallbackDurationMs,
            subtitles = state.subtitles
        )
    }

    fun startDownload(link: MovieboxLinkDto) {
        val state = _uiState.value
        val detail = state.detail ?: return
        val se = if (detail.type == "tv") state.selectedSeason else 0
        val ep = if (detail.type == "tv") state.selectedEpisode else 0
        val useDataSaver = state.dataSaverSelected
        val episodeTitle = if (detail.type == "tv") {
            state.seasons
                .firstOrNull { it.seasonNumber == se }
                ?.episodes
                ?.firstOrNull { it.episode == ep }
                ?.name
                ?: "Episode $ep"
        } else {
            ""
        }

        val matchesResolvedSelection = detail.type != "tv" ||
            (state.resolvedSeason == se && state.resolvedEpisode == ep && !state.isResolvingLinks)

        viewModelScope.launch {
            val safeLink = if (matchesResolvedSelection) {
                link
            } else {
                // Re-resolve specifically for (se, ep) so a rapid episode switch can never download the previous episode's URL
                val lookupId = detail.subjectId?.takeIf { it.isNotBlank() } ?: detail.id.ifBlank { currentId }
                val fresh = withTimeoutOrNull(25_000L) {
                    repository.resolvePlayableLinks(
                        type = detail.type,
                        id = lookupId,
                        title = detail.title,
                        year = detail.year,
                        season = se,
                        episode = ep,
                        allow4k = false,
                        forceRefresh = false
                    ).getOrNull()
                }
                val freshLinks = fresh?.links.orEmpty()
                freshLinks.firstOrNull { it.resolution == link.resolution && it.direct }
                    ?: pickPreferredDownloadLink(freshLinks, useDataSaver)
            }

            if (safeLink == null) {
                _uiState.update {
                    it.copy(statusBanner = "Could not verify episode S${se}E${ep} link. Please try again.")
                }
                return@launch
            }

            val outcome = downloadController.enqueueDownload(
                mediaType = detail.type,
                titleId = currentId,
                title = detail.title,
                seriesName = detail.title,
                year = detail.year,
                posterUrl = detail.poster,
                backdropUrl = detail.backdrop,
                seasonNumber = se,
                episodeNumber = ep,
                episodeName = episodeTitle,
                link = safeLink,
                useDataSaver = useDataSaver
            )
            val banner = when (outcome) {
                is EnqueueOutcome.Started -> "Download started in background. Check Downloads tab."
                is EnqueueOutcome.AlreadyDownloaded -> "Already saved in your offline Downloads vault."
                is EnqueueOutcome.AlreadyInQueue -> "Already active in your download queue."
            }
            _uiState.update { it.copy(statusBanner = banner) }
        }
    }

    fun downloadSeasonBatch(seasonNumber: Int) {
        val state = _uiState.value
        val detail = state.detail ?: return
        if (detail.type != "tv" || state.isBatchDownloading) return
        val episodes = state.seasons
            .firstOrNull { it.seasonNumber == seasonNumber }
            ?.episodes
            .orEmpty()
        if (episodes.isEmpty()) return

        val lookupId = detail.subjectId?.takeIf { it.isNotBlank() } ?: detail.id.ifBlank { currentId }
        val useDataSaver = state.dataSaverSelected

        batchDownloadJob?.cancel()
        batchDownloadJob = viewModelScope.launch {
            var startedCount = 0
            var skippedCount = 0
            var failedCount = 0

            _uiState.update {
                it.copy(
                    isBatchDownloading = true,
                    batchProgressText = "Preparing Season $seasonNumber (${episodes.size} episodes)..."
                )
            }

            try {
                for ((idx, epInfo) in episodes.withIndex()) {
                    // Immutable per-iteration season/episode prevents cross-episode mix-ups
                    val se = seasonNumber
                    val ep = epInfo.episode
                    val epName = epInfo.name.ifBlank { "Episode $ep" }

                    _uiState.update {
                        it.copy(
                            batchProgressText = "Resolving S${se}E${ep} (${idx + 1}/${episodes.size})..."
                        )
                    }

                    val existingByKey = downloadDao.getByMediaKey(
                        DownloadOrganizer.buildMediaKey("tv", currentId, se, ep)
                    )
                    val existingByEp = downloadDao.getBySeriesEpisode(detail.title, se, ep)
                    val alreadyDoneOrActive = (listOfNotNull(existingByKey) + existingByEp).any {
                        it.status == DownloadStatus.COMPLETED ||
                            it.status == DownloadStatus.QUEUED ||
                            it.status == DownloadStatus.DOWNLOADING
                    }
                    if (alreadyDoneOrActive) {
                        skippedCount += 1
                        continue
                    }

                    val resolved = withTimeoutOrNull(25_000L) {
                        repository.resolvePlayableLinks(
                            type = "tv",
                            id = lookupId,
                            title = detail.title,
                            year = detail.year,
                            season = se,
                            episode = ep,
                            allow4k = false,
                            forceRefresh = false
                        ).getOrNull()
                    }

                    val epLinks = resolved?.links.orEmpty()
                    val chosen = pickPreferredDownloadLink(epLinks, useDataSaver)

                    if (chosen == null) {
                        failedCount += 1
                        continue
                    }

                    when (
                        downloadController.enqueueDownload(
                            mediaType = "tv",
                            titleId = currentId,
                            title = detail.title,
                            seriesName = detail.title,
                            year = detail.year,
                            posterUrl = detail.poster,
                            backdropUrl = detail.backdrop,
                            seasonNumber = se,
                            episodeNumber = ep,
                            episodeName = epName,
                            link = chosen,
                            useDataSaver = useDataSaver
                        )
                    ) {
                        is EnqueueOutcome.Started -> startedCount += 1
                        is EnqueueOutcome.AlreadyDownloaded,
                        is EnqueueOutcome.AlreadyInQueue -> skippedCount += 1
                    }

                    delay(350L)
                }

                val summary = buildString {
                    append("Season $seasonNumber batch complete: $startedCount queued")
                    if (skippedCount > 0) append(", $skippedCount already in vault/queue")
                    if (failedCount > 0) append(", $failedCount unavailable")
                }
                _uiState.update {
                    it.copy(
                        isBatchDownloading = false,
                        batchProgressText = null,
                        statusBanner = summary
                    )
                }
            } catch (ce: CancellationException) {
                _uiState.update {
                    it.copy(
                        isBatchDownloading = false,
                        batchProgressText = null,
                        statusBanner = "Season $seasonNumber batch download cancelled."
                    )
                }
                throw ce
            } finally {
                _uiState.update {
                    it.copy(isBatchDownloading = false, batchProgressText = null)
                }
            }
        }
    }

    fun cancelBatchDownload() {
        batchDownloadJob?.cancel()
        batchDownloadJob = null
    }

    fun pickPreferredDownloadLink(
        links: List<MovieboxLinkDto>,
        preferDataSaver: Boolean = false
    ): MovieboxLinkDto? {
        if (links.isEmpty()) return null
        if (preferDataSaver) {
            return links.firstOrNull { it.direct && it.resolution in 1..360 }
                ?: links.firstOrNull { it.direct && it.resolution in 1..480 }
                ?: links.firstOrNull { it.direct }
                ?: links.firstOrNull()
        }
        return links.firstOrNull { it.resolution == 720 && it.direct }
            ?: links.firstOrNull { it.direct }
    }

    fun pickPreferredLink(links: List<MovieboxLinkDto>): MovieboxLinkDto? {
        if (links.isEmpty()) return null
        return links.firstOrNull { it.resolution == 720 && it.direct }
            ?: links.firstOrNull { it.direct }
            ?: links.firstOrNull { it.resolution == 720 }
            ?: links.firstOrNull()
    }
}
