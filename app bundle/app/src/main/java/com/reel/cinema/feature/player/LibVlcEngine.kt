
package com.reel.cinema.feature.player

import android.content.Context
import android.net.Uri
import android.os.ParcelFileDescriptor
import com.reel.cinema.core.network.SubtitleTrackDto
import org.videolan.libvlc.LibVLC
import org.videolan.libvlc.Media
import org.videolan.libvlc.MediaPlayer
import org.videolan.libvlc.util.VLCVideoLayout

class LibVlcEngine(
    context: Context,
    private val onStateChanged: (
        isPlaying: Boolean,
        isBuffering: Boolean,
        positionMs: Long,
        durationMs: Long
    ) -> Unit,
    private val onTracksUpdated: (
        audio: List<MediaTrackOption>,
        subtitles: List<MediaTrackOption>
    ) -> Unit,
    private val onError: (message: String) -> Unit
) {
    private val appContext = context.applicationContext

    private var libVlc: LibVLC? = null
    private var mediaPlayer: MediaPlayer? = null
    private var activePfd: ParcelFileDescriptor? = null
    private var attachedLayout: VLCVideoLayout? = null
    private var lastDurationMs: Long = 0L

    private fun ensureInitialized(): MediaPlayer {
        mediaPlayer?.let { return it }

        val options = arrayListOf(
            "--no-drop-late-frames",
            "--no-skip-frames",
            "--network-caching=1500",
            "--file-caching=500"
        )

        val vlc = LibVLC(appContext, options)
        val player = MediaPlayer(vlc)

        player.setEventListener { event ->
            when (event.type) {
                MediaPlayer.Event.Buffering -> {
                    onStateChanged(
                        player.isPlaying,
                        event.buffering < 99.5f,
                        player.time,
                        lastDurationMs
                    )
                }

                MediaPlayer.Event.Playing -> {
                    lastDurationMs = player.length.coerceAtLeast(0L)
                    publishTracks(player)
                    onStateChanged(
                        true,
                        false,
                        player.time,
                        lastDurationMs
                    )
                }

                MediaPlayer.Event.Paused -> {
                    onStateChanged(
                        false,
                        false,
                        player.time,
                        lastDurationMs
                    )
                }

                MediaPlayer.Event.TimeChanged -> {
                    lastDurationMs =
                        player.length.coerceAtLeast(lastDurationMs)

                    onStateChanged(
                        player.isPlaying,
                        false,
                        event.timeChanged,
                        lastDurationMs
                    )
                }

                MediaPlayer.Event.LengthChanged -> {
                    lastDurationMs =
                        event.lengthChanged.coerceAtLeast(0L)
                }

                MediaPlayer.Event.ESAdded,
                MediaPlayer.Event.ESSelected -> {
                    publishTracks(player)
                }

                MediaPlayer.Event.EncounteredError -> {
                    onError(
                        "LibVLC encountered an error decoding or streaming this source."
                    )
                }
            }
        }

        libVlc = vlc
        mediaPlayer = player

        attachedLayout?.let { layout ->
            player.attachViews(layout, null, false, false)
        }

        return player
    }

    fun attachVideoLayout(layout: VLCVideoLayout) {
        attachedLayout = layout

        mediaPlayer?.let { player ->
            runCatching { player.detachViews() }
            player.attachViews(layout, null, false, false)
        }
    }

    fun detachVideoLayout() {
        mediaPlayer?.let { player ->
            runCatching { player.detachViews() }
        }

        attachedLayout = null
    }

    fun load(
        uriString: String,
        startPositionMs: Long,
        speed: Float,
        externalSubtitleUri: Uri?,
        autoSubtitles: List<SubtitleTrackDto> = emptyList()
    ) {
        val player = ensureInitialized()
        val vlc = libVlc ?: return

        closePfd()

        val parsedUri = Uri.parse(uriString)

        val media = if (parsedUri.scheme == "content") {
            val pfd = appContext.contentResolver
                .openFileDescriptor(parsedUri, "r")

            if (pfd != null) {
                activePfd = pfd
                Media(vlc, pfd.fileDescriptor)
            } else {
                Media(vlc, parsedUri)
            }
        } else {
            Media(vlc, parsedUri)
        }

        media.setHWDecoderEnabled(true, false)

        player.media = media
        media.release()

        player.rate = speed.coerceIn(0.5f, 2.0f)
        player.play()

        if (startPositionMs > 0L) {
            player.time = startPositionMs
        }

        if (externalSubtitleUri != null) {
            attachExternalSubtitle(externalSubtitleUri)
        } else {
            val preferredSub = autoSubtitles.firstOrNull { it.lang.equals("en", ignoreCase = true) }
                ?: autoSubtitles.firstOrNull()
            val subUrl = preferredSub?.let { it.vttUrl.ifBlank { it.url } }.orEmpty()
            if (subUrl.isNotBlank()) {
                runCatching {
                    player.addSlave(0, Uri.parse(subUrl), true)
                }
            }
        }
    }

    /**
     * Attach an external subtitle using the LibVLC 3.x
     * subtitle slave type.
     */
    fun attachExternalSubtitle(uri: Uri) {
        val player = mediaPlayer ?: return

        runCatching {
            player.addSlave(0, uri, true)
        }.onFailure { error ->
            onError(
                "Unable to load external subtitles: ${error.message}"
            )
        }
    }

    fun selectAudioTrack(trackId: Int) {
        mediaPlayer?.setAudioTrack(trackId)
    }

    fun selectSubtitleTrack(trackId: Int) {
        mediaPlayer?.setSpuTrack(trackId)
    }

    fun play() {
        mediaPlayer?.play()
    }

    fun pause() {
        mediaPlayer?.pause()
    }

    fun seekTo(positionMs: Long) {
        mediaPlayer?.time = positionMs.coerceAtLeast(0L)
    }

    fun setSpeed(speed: Float) {
        mediaPlayer?.rate = speed.coerceIn(0.5f, 2.0f)
    }

    fun currentPositionMs(): Long {
        return mediaPlayer?.time?.coerceAtLeast(0L) ?: 0L
    }

    fun release() {
        mediaPlayer?.let { player ->
            runCatching {
                player.stop()
                player.detachViews()
                player.release()
            }
        }

        mediaPlayer = null

        libVlc?.let { vlc ->
            runCatching { vlc.release() }
        }

        libVlc = null

        closePfd()
    }

    private fun closePfd() {
        activePfd?.let { pfd ->
            runCatching { pfd.close() }
        }

        activePfd = null
    }

    private fun publishTracks(player: MediaPlayer) {
        val currentAudio = player.audioTrack
        val currentSub = player.spuTrack

        val audio = player.audioTracks
            ?.map { track ->
                MediaTrackOption(
                    id = "vlc_a_${track.id}",
                    numericId = track.id,
                    label = track.name ?: "Audio ${track.id}",
                    isSelected = track.id == currentAudio
                )
            }
            .orEmpty()
            .filter { it.numericId >= 0 }

        val subtitles = player.spuTracks
            ?.map { track ->
                MediaTrackOption(
                    id = "vlc_s_${track.id}",
                    numericId = track.id,
                    label = track.name ?: "Subtitles ${track.id}",
                    isSelected = track.id == currentSub
                )
            }
            .orEmpty()
            .filter { it.numericId >= 0 }

        onTracksUpdated(audio, subtitles)
    }
}
