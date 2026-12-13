package com.reel.cinema.feature.player

import android.content.Context
import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.session.MediaSession
import com.reel.cinema.core.network.SubtitleTrackDto
import okhttp3.OkHttpClient

@OptIn(UnstableApi::class)
class ExoPlayerEngine(
    context: Context,
    okHttpClient: OkHttpClient,
    private val onStateChanged: (isPlaying: Boolean, isBuffering: Boolean, codecInfo: String) -> Unit,
    private val onTracksUpdated: (audio: List<MediaTrackOption>, subtitles: List<MediaTrackOption>) -> Unit,
    private val onError: (message: String, shouldOfferVlcFallback: Boolean) -> Unit
) {
    private val appContext = context.applicationContext
    private val trackSelector = DefaultTrackSelector(appContext)
    private var mediaSession: MediaSession? = null
    private var activeSignCookie: String = ""
    private var activeAutoSubtitles: List<SubtitleTrackDto> = emptyList()

    private val httpFactory: OkHttpDataSource.Factory = OkHttpDataSource.Factory(okHttpClient)
        .setUserAgent("ReelAndroid/1.0")

    val player: ExoPlayer = run {
        val dataSourceFactory = DefaultDataSource.Factory(appContext, httpFactory)
        val extractorsFactory = DefaultExtractorsFactory()
            .setConstantBitrateSeekingEnabled(true)
            .setConstantBitrateSeekingAlwaysEnabled(true)
        val mediaSourceFactory = DefaultMediaSourceFactory(dataSourceFactory, extractorsFactory)
        val renderersFactory = DefaultRenderersFactory(appContext)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_PREFER)

        ExoPlayer.Builder(appContext, renderersFactory)
            .setMediaSourceFactory(mediaSourceFactory)
            .setTrackSelector(trackSelector)
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                    .setUsage(C.USAGE_MEDIA)
                    .build(),
                true
            )
            .setHandleAudioBecomingNoisy(true)
            .build()
    }

    init {
        trackSelector.parameters = trackSelector.buildUponParameters()
            .setPreferredTextLanguage("en")
            .setSelectUndeterminedTextLanguage(true)
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
            .build()
        mediaSession = MediaSession.Builder(appContext, player)
            .setId("reel_session_${System.nanoTime()}")
            .build()
        player.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                emitState()
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                emitState()
            }

            override fun onTracksChanged(tracks: Tracks) {
                parseTracks(tracks)
                emitState()
            }

            override fun onPlayerError(error: PlaybackException) {
                val msg = when (error.errorCode) {
                    PlaybackException.ERROR_CODE_DECODING_FAILED,
                    PlaybackException.ERROR_CODE_DECODER_INIT_FAILED,
                    PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED,
                    PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED ->
                        "Hardware decoder could not play this stream codec (${error.errorCodeName}). Switching to LibVLC is recommended."
                    PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED,
                    PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT ->
                        "Network connection interrupted. Check your connection and retry."
                    else -> error.localizedMessage ?: "Playback failed (${error.errorCodeName})"
                }
                val recommendVlc = error.errorCode in listOf(
                    PlaybackException.ERROR_CODE_DECODING_FAILED,
                    PlaybackException.ERROR_CODE_DECODER_INIT_FAILED,
                    PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED,
                    PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED,
                    PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED,
                    PlaybackException.ERROR_CODE_PARSING_MANIFEST_UNSUPPORTED
                )
                onError(msg, recommendVlc)
            }
        })
    }

    fun load(
        uriString: String,
        startPositionMs: Long,
        speed: Float,
        externalSubtitleUri: Uri?,
        signCookie: String = "",
        autoSubtitles: List<SubtitleTrackDto> = emptyList()
    ) {
        activeSignCookie = signCookie
        activeAutoSubtitles = autoSubtitles
        httpFactory.setDefaultRequestProperties(
            if (signCookie.isNotBlank()) mapOf("Cookie" to signCookie) else emptyMap()
        )
        val builder = MediaItem.Builder().setUri(Uri.parse(uriString))
        val configs = mutableListOf<MediaItem.SubtitleConfiguration>()

        if (externalSubtitleUri != null) {
            val mimeType = detectSubtitleMime(externalSubtitleUri.toString())
            configs.add(
                MediaItem.SubtitleConfiguration.Builder(externalSubtitleUri)
                    .setMimeType(mimeType)
                    .setSelectionFlags(C.SELECTION_FLAG_DEFAULT)
                    .setLabel("External Subtitles")
                    .build()
            )
        }

        val defaultSubIdx = autoSubtitles.indexOfFirst { it.lang.equals("en", ignoreCase = true) }
            .let { if (it >= 0) it else 0 }

        autoSubtitles.forEachIndexed { idx, sub ->
            val subRaw = sub.vttUrl.ifBlank { sub.url }
            if (subRaw.isNotBlank()) {
                val subUri = Uri.parse(subRaw)
                val mimeType = if (sub.vttUrl.isNotBlank()) MimeTypes.TEXT_VTT else detectSubtitleMime(subRaw)
                val flags = if (externalSubtitleUri == null && idx == defaultSubIdx) {
                    C.SELECTION_FLAG_DEFAULT
                } else {
                    0
                }
                configs.add(
                    MediaItem.SubtitleConfiguration.Builder(subUri)
                        .setMimeType(mimeType)
                        .setLanguage(sub.lang.ifBlank { "en" })
                        .setLabel(sub.label.ifBlank { sub.lang.uppercase() })
                        .setSelectionFlags(flags)
                        .build()
                )
            }
        }

        if (configs.isNotEmpty()) {
            builder.setSubtitleConfigurations(configs)
        }

        player.setMediaItem(builder.build())
        player.playbackParameters = PlaybackParameters(speed)
        if (startPositionMs > 0L) {
            player.seekTo(startPositionMs)
        }
        player.prepare()
        player.playWhenReady = true
    }

    fun attachExternalSubtitle(uri: Uri) {
        val currentPos = player.currentPosition
        val currentSpeed = player.playbackParameters.speed
        val currentUri = player.currentMediaItem?.localConfiguration?.uri?.toString() ?: return
        load(currentUri, currentPos, currentSpeed, uri, activeSignCookie, activeAutoSubtitles)
    }

    fun selectAudioTrack(option: MediaTrackOption) {
        val group = player.currentTracks.groups.getOrNull(option.groupIndex) ?: return
        trackSelector.parameters = trackSelector.buildUponParameters()
            .setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup, option.trackIndex))
            .build()
    }

    fun selectSubtitleTrack(option: MediaTrackOption?) {
        val builder = trackSelector.buildUponParameters()
        if (option == null || option.groupIndex < 0) {
            builder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
        } else {
            val group = player.currentTracks.groups.getOrNull(option.groupIndex) ?: return
            builder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
            builder.setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup, option.trackIndex))
        }
        trackSelector.parameters = builder.build()
    }

    fun setSpeed(speed: Float) {
        player.playbackParameters = PlaybackParameters(speed.coerceIn(0.5f, 2.0f))
    }

    fun play() {
        player.play()
    }

    fun pause() {
        player.pause()
    }

    fun seekTo(positionMs: Long) {
        player.seekTo(positionMs.coerceAtLeast(0L))
    }

    fun release() {
        mediaSession?.release()
        mediaSession = null
        player.release()
    }

    private fun emitState() {
        val buffering = player.playbackState == Player.STATE_BUFFERING
        val videoFmt = player.videoFormat
        val audioFmt = player.audioFormat
        val infoParts = buildList {
            if (videoFmt != null) {
                val res = if (videoFmt.height > 0) "${videoFmt.height}p" else ""
                val codec = videoFmt.sampleMimeType?.substringAfter("/")?.uppercase() ?: ""
                add(listOf(res, codec).filter { it.isNotBlank() }.joinToString(" "))
            }
            if (audioFmt != null) {
                add(audioFmt.sampleMimeType?.substringAfter("/")?.uppercase() ?: "")
            }
        }.filter { it.isNotBlank() }
        onStateChanged(player.isPlaying, buffering, infoParts.joinToString(" • "))
    }

    private fun parseTracks(tracks: Tracks) {
        val audio = mutableListOf<MediaTrackOption>()
        val subs = mutableListOf<MediaTrackOption>()
        tracks.groups.forEachIndexed { gIdx, group ->
            for (tIdx in 0 until group.length) {
                val format = group.getTrackFormat(tIdx)
                val selected = group.isTrackSelected(tIdx)
                val lang = format.language?.uppercase().orEmpty()
                val label = format.label
                    ?: listOfNotNull(
                        lang.takeIf { it.isNotBlank() },
                        format.codecs?.uppercase()
                    ).joinToString(" ").ifBlank { "Track ${tIdx + 1}" }

                when (group.type) {
                    C.TRACK_TYPE_AUDIO -> audio.add(
                        MediaTrackOption(
                            id = "exo_a_${gIdx}_$tIdx",
                            groupIndex = gIdx,
                            trackIndex = tIdx,
                            label = label,
                            language = lang,
                            isSelected = selected
                        )
                    )
                    C.TRACK_TYPE_TEXT -> subs.add(
                        MediaTrackOption(
                            id = "exo_s_${gIdx}_$tIdx",
                            groupIndex = gIdx,
                            trackIndex = tIdx,
                            label = label,
                            language = lang,
                            isSelected = selected
                        )
                    )
                }
            }
        }
        onTracksUpdated(audio, subs)
    }

    private fun detectSubtitleMime(path: String): String {
        val lower = path.lowercase()
        return when {
            lower.contains("format=vtt") || lower.endsWith(".vtt") -> MimeTypes.TEXT_VTT
            lower.endsWith(".ttml") || lower.endsWith(".xml") -> MimeTypes.APPLICATION_TTML
            lower.endsWith(".ass") || lower.endsWith(".ssa") -> MimeTypes.TEXT_SSA
            else -> MimeTypes.APPLICATION_SUBRIP
        }
    }
}
