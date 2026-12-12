package com.reel.cinema.feature.detail

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.reel.cinema.core.database.DownloadDao
import com.reel.cinema.core.database.DownloadedMediaEntity
import com.reel.cinema.core.datastore.AppPreferences
import com.reel.cinema.core.download.DownloadController
import com.reel.cinema.core.download.DownloadOrganizer
import com.reel.cinema.core.download.EnqueueOutcome
import com.reel.cinema.core.network.MovieboxLinkDto
import com.reel.cinema.core.network.SeriesEpisodeInfoDto
import com.reel.cinema.core.network.SeriesSeasonInfoDto
import com.reel.cinema.core.network.TitleDetailDto
import com.reel.cinema.core.repository.ReelRepository
import com.reel.cinema.feature.player.PlaybackRequest
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class TitleDetailUiState(
    val isLoading: Boolean = true,
    val detail: TitleDetailDto? = null,
    val seasons: List<SeriesSeasonInfoDto> = emptyList(),
    val selectedSeason: Int = 1,
    val selectedEpisode: Int = 1,
    val links: List<MovieboxLinkDto> = emptyList(),
    val isResolvingLinks: Boolean = false,
    val linksError: String? = null,
    val isInWatchlist: Boolean = false,
    val dataSaverSelected: Boolean = false,
    val offlineMatch: DownloadedMediaEntity? = null,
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
            val complete = repository.fetchCompleteSeries(
                id = lookupId,
                title = detail.title,
                year = detail.year,
                imdbId = detail.imdbId
            ).getOrNull()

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
                links = emptyList(),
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
        resolveLinks(detail, state.selectedSeason, state.selectedEpisode, forceRefresh = true)
    }

    private fun resolveLinks(
        detail: TitleDetailDto,
        season: Int,
        episode: Int,
        forceRefresh: Boolean
    ) {
        resolveLinksJob?.cancel()
        resolveLinksJob = viewModelScope.launch {
            _uiState.update {
                it.copy(
                    isResolvingLinks = true,
                    links = emptyList(),
                    linksError = null
                )
            }
            val lookupId = detail.subjectId?.takeIf { it.isNotBlank() } ?: detail.id.ifBlank { currentId }
            val result = repository.resolvePlayableLinks(
                type = detail.type,
                id = lookupId,
                title = detail.title,
                year = detail.year,
                season = season,
                episode = episode,
                allow4k = false,
                forceRefresh = forceRefresh
            )

            val current = _uiState.value
            // Race condition guard: only update links if user is still on this season and episode
            val isCurrentSelection = detail.type != "tv" ||
                (current.selectedSeason == season && current.selectedEpisode == episode)

            if (isCurrentSelection) {
                result.onSuccess { res ->
                    _uiState.update {
                        it.copy(
                            isResolvingLinks = false,
                            links = res.links,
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

        if (offline != null && !offline.localContentUri.isNullOrBlank()) {
            return PlaybackRequest(
                titleId = currentId,
                mediaType = detail.type,
                title = if (detail.type == "tv") "${detail.title} S${se}E${ep}" else detail.title,
                posterUrl = detail.poster,
                season = se,
                episode = ep,
                streamUrl = offline.localContentUri,
                isLocalOffline = true,
                historyKey = historyKey
            )
        }

        val chosen = link ?: pickPreferredLink(state.links) ?: return null
        val rawPath = chosen.streamUrl.ifBlank { chosen.url }
        val absUrl = repository.resolveAbsoluteUrl(rawPath)
        return PlaybackRequest(
            titleId = currentId,
            mediaType = detail.type,
            title = if (detail.type == "tv") "${detail.title} S${se}E${ep}" else detail.title,
            posterUrl = detail.poster,
            season = se,
            episode = ep,
            streamUrl = absUrl,
            signCookie = chosen.signCookie,
            isLocalOffline = false,
            historyKey = historyKey
        )
    }

    fun startDownload(link: MovieboxLinkDto) {
        val state = _uiState.value
        val detail = state.detail ?: return
        val se = if (detail.type == "tv") state.selectedSeason else 0
        val ep = if (detail.type == "tv") state.selectedEpisode else 0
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

        viewModelScope.launch {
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
                link = link,
                useDataSaver = state.dataSaverSelected
            )
            val banner = when (outcome) {
                is EnqueueOutcome.Started -> "Download started in background. Check Downloads tab."
                is EnqueueOutcome.AlreadyDownloaded -> "Already saved in your offline Downloads vault."
                is EnqueueOutcome.AlreadyInQueue -> "Already active in your download queue."
            }
            _uiState.update { it.copy(statusBanner = banner) }
        }
    }

    fun pickPreferredLink(links: List<MovieboxLinkDto>): MovieboxLinkDto? {
        if (links.isEmpty()) return null
        return links.firstOrNull { it.resolution == 720 }
            ?: links.firstOrNull { it.direct }
            ?: links.firstOrNull()
    }
}
