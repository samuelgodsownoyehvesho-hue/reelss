package com.reel.cinema.feature.player

import android.app.Application
import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.reel.cinema.core.datastore.AppPreferences
import com.reel.cinema.core.datastore.PlayerEnginePreference
import com.reel.cinema.core.network.SubtitleTrackDto
import com.reel.cinema.core.repository.ReelRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.OkHttpClient
import org.videolan.libvlc.util.VLCVideoLayout
import javax.inject.Inject

@HiltViewModel
class PlayerViewModel @Inject constructor(
    private val application: Application,
    private val okHttpClient: OkHttpClient,
    private val repository: ReelRepository,
    private val appPreferences: AppPreferences
) : ViewModel() {

    private val _uiState = MutableStateFlow(PlayerUiState())
    val uiState: StateFlow<PlayerUiState> = _uiState.asStateFlow()

    private var currentRequest: PlaybackRequest? = null
    private var resolvedSubtitles: List<SubtitleTrackDto> = emptyList()
    private var externalSubUri: Uri? = null
    private var tickerJob: Job? = null
    private var lastSavedAtMs: Long = 0L

    val exoEngine: ExoPlayerEngine = ExoPlayerEngine(
        context = application,
        okHttpClient = okHttpClient,
        onStateChanged = { isPlaying, isBuffering, codecInfo ->
            if (_uiState.value.activeEngine == ActivePlaybackEngine.EXOPLAYER) {
                _uiState.update {
                    it.copy(
                        isLoading = false,
                        isPlaying = isPlaying,
                        isBuffering = isBuffering,
                        codecInfoLabel = codecInfo
                    )
                }
            }
        },
        onTracksUpdated = { audio, subs ->
            if (_uiState.value.activeEngine == ActivePlaybackEngine.EXOPLAYER) {
                _uiState.update { it.copy(audioTracks = audio, subtitleTracks = subs) }
            }
        },
        onError = { message, offerVlcFallback ->
            if (_uiState.value.activeEngine == ActivePlaybackEngine.EXOPLAYER) {
                if (offerVlcFallback) {
                    switchEngine(ActivePlaybackEngine.LIBVLC)
                } else {
                    _uiState.update { it.copy(isLoading = false, isBuffering = false, errorMessage = message) }
                }
            }
        }
    )

    val vlcEngine: LibVlcEngine = LibVlcEngine(
        context = application,
        onStateChanged = { isPlaying, isBuffering, pos, dur ->
            if (_uiState.value.activeEngine == ActivePlaybackEngine.LIBVLC) {
                val fallbackDur = currentRequest?.fallbackDurationMs ?: 0L
                val effectiveDur = if (dur > 0L) dur else fallbackDur
                _uiState.update {
                    it.copy(
                        isLoading = false,
                        isPlaying = isPlaying,
                        isBuffering = isBuffering,
                        positionMs = pos.coerceAtLeast(0L),
                        durationMs = effectiveDur.coerceAtLeast(0L),
                        codecInfoLabel = "LibVLC Software/HW"
                    )
                }
            }
        },
        onTracksUpdated = { audio, subs ->
            if (_uiState.value.activeEngine == ActivePlaybackEngine.LIBVLC) {
                _uiState.update { it.copy(audioTracks = audio, subtitleTracks = subs) }
            }
        },
        onError = { message ->
            if (_uiState.value.activeEngine == ActivePlaybackEngine.LIBVLC) {
                _uiState.update { it.copy(isLoading = false, isBuffering = false, errorMessage = message) }
            }
        }
    )

    fun startPlayback(request: PlaybackRequest) {
        if (currentRequest?.streamUrl == request.streamUrl && currentRequest?.historyKey == request.historyKey) {
            return
        }
        currentRequest = request
        viewModelScope.launch {
            val settings = appPreferences.settingsFlow.first()
            val resumeMs = repository.getResumePositionMs(request.historyKey)
            val chosenEngine = when (settings.playerEngine) {
                PlayerEnginePreference.LIBVLC -> ActivePlaybackEngine.LIBVLC
                else -> ActivePlaybackEngine.EXOPLAYER
            }
            val rawSubs = if (request.subtitles.isNotEmpty()) {
                request.subtitles
            } else {
                withTimeoutOrNull(2200L) {
                    repository.fetchSubtitles(
                        type = request.mediaType,
                        id = request.titleId.takeIf { it.isNotBlank() },
                        imdbId = request.imdbId,
                        title = request.title.replace(Regex("\\s+S\\d+E\\d+$"), "").trim(),
                        season = if (request.mediaType == "tv") request.season else null,
                        episode = if (request.mediaType == "tv") request.episode else null
                    )
                }.orEmpty()
            }
            resolvedSubtitles = rawSubs.map { sub ->
                sub.copy(
                    url = if (sub.url.isNotBlank()) repository.resolveAbsoluteUrl(sub.url) else "",
                    vttUrl = if (sub.vttUrl.isNotBlank()) repository.resolveAbsoluteUrl(sub.vttUrl) else ""
                )
            }

            _uiState.update {
                it.copy(
                    isLoading = true,
                    activeEngine = chosenEngine,
                    playbackSpeed = settings.defaultPlaybackSpeed,
                    positionMs = resumeMs,
                    durationMs = request.fallbackDurationMs.coerceAtLeast(0L),
                    errorMessage = null
                )
            }
            loadOnActiveEngine(
                chosenEngine,
                request.streamUrl,
                resumeMs,
                settings.defaultPlaybackSpeed,
                request.signCookie
            )
            startProgressTicker()
        }
    }

    private fun loadOnActiveEngine(
        engine: ActivePlaybackEngine,
        url: String,
        startMs: Long,
        speed: Float,
        signCookie: String = ""
    ) {
        if (engine == ActivePlaybackEngine.EXOPLAYER) {
            vlcEngine.pause()
            exoEngine.load(url, startMs, speed, externalSubUri, signCookie, resolvedSubtitles)
        } else {
            exoEngine.pause()
            vlcEngine.load(url, startMs, speed, externalSubUri, resolvedSubtitles)
        }
    }

    fun switchEngine(target: ActivePlaybackEngine) {
        val req = currentRequest ?: return
        val currentPos = currentPositionMs()
        val speed = _uiState.value.playbackSpeed
        _uiState.update {
            it.copy(
                activeEngine = target,
                isLoading = true,
                errorMessage = null,
                audioTracks = emptyList(),
                subtitleTracks = emptyList()
            )
        }
        loadOnActiveEngine(target, req.streamUrl, currentPos, speed, req.signCookie)
    }

    fun togglePlayPause() {
        val state = _uiState.value
        if (state.activeEngine == ActivePlaybackEngine.EXOPLAYER) {
            if (state.isPlaying) exoEngine.pause() else exoEngine.play()
        } else {
            if (state.isPlaying) vlcEngine.pause() else vlcEngine.play()
        }
    }

    fun seekBy(deltaMs: Long) {
        val dur = _uiState.value.durationMs
        val target = (currentPositionMs() + deltaMs).let { pos ->
            if (dur > 0L) pos.coerceIn(0L, dur) else pos.coerceAtLeast(0L)
        }
        seekTo(target)
        val sign = if (deltaMs >= 0) "+${deltaMs / 1000}s" else "${deltaMs / 1000}s"
        showTransientFeedback(sign)
    }

    fun seekTo(positionMs: Long) {
        if (_uiState.value.activeEngine == ActivePlaybackEngine.EXOPLAYER) {
            exoEngine.seekTo(positionMs)
        } else {
            vlcEngine.seekTo(positionMs)
        }
        _uiState.update { it.copy(positionMs = positionMs) }
    }

    fun setPlaybackSpeed(speed: Float) {
        val clamped = speed.coerceIn(0.5f, 2.0f)
        exoEngine.setSpeed(clamped)
        vlcEngine.setSpeed(clamped)
        _uiState.update { it.copy(playbackSpeed = clamped, showSpeedSheet = false) }
    }

    fun selectAudioTrack(option: MediaTrackOption) {
        if (_uiState.value.activeEngine == ActivePlaybackEngine.EXOPLAYER) {
            exoEngine.selectAudioTrack(option)
        } else {
            vlcEngine.selectAudioTrack(option.numericId)
        }
        _uiState.update { it.copy(showTracksSheet = false) }
    }

    fun selectSubtitleTrack(option: MediaTrackOption?) {
        if (_uiState.value.activeEngine == ActivePlaybackEngine.EXOPLAYER) {
            exoEngine.selectSubtitleTrack(option)
        } else {
            vlcEngine.selectSubtitleTrack(option?.numericId ?: -1)
        }
        _uiState.update { it.copy(showTracksSheet = false) }
    }

    fun attachExternalSubtitle(uri: Uri, displayName: String) {
        externalSubUri = uri
        if (_uiState.value.activeEngine == ActivePlaybackEngine.EXOPLAYER) {
            exoEngine.attachExternalSubtitle(uri)
        } else {
            vlcEngine.attachExternalSubtitle(uri)
        }
        _uiState.update { it.copy(externalSubtitleName = displayName, showTracksSheet = false) }
    }

    fun cycleAspectMode() {
        val values = VideoAspectMode.entries
        val next = values[(_uiState.value.aspectMode.ordinal + 1) % values.size]
        _uiState.update { it.copy(aspectMode = next) }
        showTransientFeedback("Aspect: ${next.label}")
    }

    fun toggleControlsVisible() {
        _uiState.update { it.copy(controlsVisible = !it.controlsVisible) }
    }

    fun setLocked(locked: Boolean) {
        _uiState.update { it.copy(isLocked = locked, controlsVisible = true) }
    }

    fun toggleTracksSheet(show: Boolean) {
        _uiState.update { it.copy(showTracksSheet = show, showSpeedSheet = false) }
    }

    fun toggleSpeedSheet(show: Boolean) {
        _uiState.update { it.copy(showSpeedSheet = show, showTracksSheet = false) }
    }

    fun showTransientFeedback(text: String) {
        _uiState.update { it.copy(gestureFeedback = text) }
        viewModelScope.launch {
            delay(1100)
            _uiState.update { current ->
                if (current.gestureFeedback == text) current.copy(gestureFeedback = null) else current
            }
        }
    }

    fun attachVlcLayout(layout: VLCVideoLayout) {
        vlcEngine.attachVideoLayout(layout)
    }

    fun detachVlcLayout() {
        vlcEngine.detachVideoLayout()
    }

    fun retryPlayback() {
        val req = currentRequest ?: return
        val engine = _uiState.value.activeEngine
        _uiState.update { it.copy(isLoading = true, errorMessage = null) }
        loadOnActiveEngine(engine, req.streamUrl, currentPositionMs(), _uiState.value.playbackSpeed, req.signCookie)
    }

    fun persistProgressNow() {
        val req = currentRequest ?: return
        val pos = currentPositionMs()
        val dur = _uiState.value.durationMs
        viewModelScope.launch {
            repository.savePlaybackProgress(
                historyKey = req.historyKey,
                titleId = req.titleId,
                mediaType = req.mediaType,
                title = req.title,
                posterUrl = req.posterUrl,
                season = req.season,
                episode = req.episode,
                positionMs = pos,
                durationMs = dur,
                localUri = if (req.isLocalOffline) req.streamUrl else null
            )
        }
    }

    private fun currentPositionMs(): Long {
        return if (_uiState.value.activeEngine == ActivePlaybackEngine.EXOPLAYER) {
            exoEngine.player.currentPosition.coerceAtLeast(0L)
        } else {
            vlcEngine.currentPositionMs()
        }
    }

    private fun startProgressTicker() {
        tickerJob?.cancel()
        tickerJob = viewModelScope.launch {
            while (true) {
                delay(500)
                if (_uiState.value.activeEngine == ActivePlaybackEngine.EXOPLAYER) {
                    val p = exoEngine.player
                    val reportedDur = if (p.duration > 0L) p.duration else 0L
                    val effectiveDur = if (reportedDur > 0L) {
                        reportedDur
                    } else {
                        currentRequest?.fallbackDurationMs ?: 0L
                    }
                    _uiState.update {
                        it.copy(
                            positionMs = p.currentPosition.coerceAtLeast(0L),
                            durationMs = effectiveDur.coerceAtLeast(0L),
                            bufferedPositionMs = p.bufferedPosition.coerceAtLeast(0L)
                        )
                    }
                }
                val now = System.currentTimeMillis()
                if (now - lastSavedAtMs >= 6000L && _uiState.value.isPlaying) {
                    lastSavedAtMs = now
                    persistProgressNow()
                }
            }
        }
    }

    override fun onCleared() {
        tickerJob?.cancel()
        persistProgressNow()
        exoEngine.release()
        vlcEngine.release()
        super.onCleared()
    }
}
