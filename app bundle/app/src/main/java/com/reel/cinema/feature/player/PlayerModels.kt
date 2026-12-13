package com.reel.cinema.feature.player

import android.os.Build

import com.reel.cinema.core.network.SubtitleTrackDto

enum class ActivePlaybackEngine(val label: String) {
    EXOPLAYER("ExoPlayer (Hardware)"),
    LIBVLC("LibVLC (All Codecs)")
}

enum class VideoAspectMode(val label: String) {
    FIT("Fit"),
    FILL("Fill"),
    ZOOM("Zoom")
}

data class MediaTrackOption(
    val id: String,
    val groupIndex: Int = -1,
    val trackIndex: Int = -1,
    val numericId: Int = -1,
    val label: String,
    val language: String = "",
    val isSelected: Boolean = false
)

data class PlaybackRequest(
    val titleId: String,
    val imdbId: String? = null,
    val mediaType: String,
    val title: String,
    val posterUrl: String? = null,
    val season: Int = 0,
    val episode: Int = 0,
    val streamUrl: String,
    val signCookie: String = "",
    val isLocalOffline: Boolean = false,
    val historyKey: String,
    val fallbackDurationMs: Long = 0L,
    val subtitles: List<SubtitleTrackDto> = emptyList()
)

data class PlayerUiState(
    val isLoading: Boolean = true,
    val isBuffering: Boolean = false,
    val isPlaying: Boolean = false,
    val activeEngine: ActivePlaybackEngine = ActivePlaybackEngine.EXOPLAYER,
    val positionMs: Long = 0L,
    val durationMs: Long = 0L,
    val bufferedPositionMs: Long = 0L,
    val playbackSpeed: Float = 1.0f,
    val aspectMode: VideoAspectMode = VideoAspectMode.FIT,
    val audioTracks: List<MediaTrackOption> = emptyList(),
    val subtitleTracks: List<MediaTrackOption> = emptyList(),
    val externalSubtitleName: String? = null,
    val controlsVisible: Boolean = true,
    val isLocked: Boolean = false,
    val isLandscape: Boolean = false,
    val isPipSupported: Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O,
    val codecInfoLabel: String = "",
    val errorMessage: String? = null,
    val gestureFeedback: String? = null,
    val showTracksSheet: Boolean = false,
    val showSpeedSheet: Boolean = false
)
