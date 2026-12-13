package com.reel.cinema.feature.player

import android.app.Activity
import android.app.PictureInPictureParams
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.ActivityInfo
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.util.Rational
import android.view.ViewGroup
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.AspectRatio
import androidx.compose.material.icons.filled.ClosedCaption
import androidx.compose.material.icons.filled.Forward10
import androidx.compose.material.icons.filled.Fullscreen
import androidx.compose.material.icons.filled.FullscreenExit
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.LockOpen
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PictureInPictureAlt
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Replay10
import androidx.compose.material.icons.filled.Speed
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.media3.common.util.UnstableApi
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import org.videolan.libvlc.util.VLCVideoLayout
import java.util.Locale
import kotlin.math.roundToInt

@kotlin.OptIn(ExperimentalMaterial3Api::class)
@OptIn(UnstableApi::class)
@Composable
fun ReelPlayerScreen(
    request: PlaybackRequest,
    onBack: () -> Unit,
    viewModel: PlayerViewModel = hiltViewModel()
) {
    val uiState by viewModel.uiState.collectAsState()
    val context = LocalContext.current
    val activity = remember(context) { context.findActivity() }
    var isFullscreenLandscape by remember { mutableStateOf(true) }
    var containerWidthPx by remember { mutableFloatStateOf(1080f) }

    val subtitlePicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri != null) {
            val label = resolveFileName(context, uri) ?: "External Subtitles"
            viewModel.attachExternalSubtitle(uri, label)
        }
    }

    LaunchedEffect(request) {
        viewModel.startPlayback(request)
    }

    LaunchedEffect(isFullscreenLandscape) {
        activity?.let { act ->
            act.requestedOrientation = if (isFullscreenLandscape) {
                ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            } else {
                ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
            }
            val controller = WindowCompat.getInsetsController(act.window, act.window.decorView)
            if (isFullscreenLandscape) {
                controller.systemBarsBehavior =
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                controller.hide(WindowInsetsCompat.Type.systemBars())
            } else {
                controller.show(WindowInsetsCompat.Type.systemBars())
            }
        }
    }

    DisposableEffect(Unit) {
        onDispose {
            viewModel.persistProgressNow()
            viewModel.detachVlcLayout()
            activity?.let { act ->
                act.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                val controller = WindowCompat.getInsetsController(act.window, act.window.decorView)
                controller.show(WindowInsetsCompat.Type.systemBars())
            }
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black)
            .onSizeChanged { size -> containerWidthPx = size.width.toFloat().coerceAtLeast(1f) }
            .pointerInput(uiState.isLocked) {
                detectTapGestures(
                    onTap = { viewModel.toggleControlsVisible() },
                    onDoubleTap = { offset ->
                        if (!uiState.isLocked) {
                            if (offset.x < containerWidthPx / 2f) {
                                viewModel.seekBy(-10_000L)
                            } else {
                                viewModel.seekBy(10_000L)
                            }
                        }
                    }
                )
            }
            .pointerInput(uiState.isLocked, containerWidthPx) {
                if (uiState.isLocked) return@pointerInput
                var startX = 0f
                detectVerticalDragGestures(
                    onDragStart = { offset -> startX = offset.x },
                    onVerticalDrag = { _, dragAmount ->
                        val deltaPercent = (-dragAmount / 550f)
                        if (startX < containerWidthPx / 2f) {
                            activity?.let { act ->
                                val lp = act.window.attributes
                                val base = if (lp.screenBrightness < 0f) 0.5f else lp.screenBrightness
                                val next = (base + deltaPercent).coerceIn(0.05f, 1.0f)
                                lp.screenBrightness = next
                                act.window.attributes = lp
                                viewModel.showTransientFeedback("Brightness ${(next * 100).roundToInt()}%")
                            }
                        } else {
                            val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
                            val maxVol = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
                            val curVol = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC)
                            val step = when {
                                dragAmount < -18f -> 1
                                dragAmount > 18f -> -1
                                else -> 0
                            }
                            if (step != 0) {
                                val nextVol = (curVol + step).coerceIn(0, maxVol)
                                audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, nextVol, 0)
                                val pct = ((nextVol.toFloat() / maxVol.toFloat()) * 100f).roundToInt()
                                viewModel.showTransientFeedback("Volume $pct%")
                            }
                        }
                    }
                )
            }
    ) {
        // Active Engine Video Surface
        if (uiState.activeEngine == ActivePlaybackEngine.EXOPLAYER) {
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = { ctx ->
                    PlayerView(ctx).apply {
                        useController = false
                        player = viewModel.exoEngine.player
                        layoutParams = ViewGroup.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT
                        )
                    }
                },
                update = { view ->
                    view.resizeMode = when (uiState.aspectMode) {
                        VideoAspectMode.FIT -> AspectRatioFrameLayout.RESIZE_MODE_FIT
                        VideoAspectMode.FILL -> AspectRatioFrameLayout.RESIZE_MODE_FILL
                        VideoAspectMode.ZOOM -> AspectRatioFrameLayout.RESIZE_MODE_ZOOM
                    }
                }
            )
        } else {
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = { ctx ->
                    VLCVideoLayout(ctx).apply {
                        layoutParams = ViewGroup.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT
                        )
                        viewModel.attachVlcLayout(this)
                    }
                }
            )
        }

        // Buffering Indicator
        if (uiState.isLoading || uiState.isBuffering) {
            CircularProgressIndicator(
                modifier = Modifier
                    .align(Alignment.Center)
                    .size(48.dp),
                color = MaterialTheme.colorScheme.primary
            )
        }

        // Gesture / Seek Feedback Pill
        uiState.gestureFeedback?.let { feedback ->
            Surface(
                modifier = Modifier.align(Alignment.Center),
                color = Color.Black.copy(alpha = 0.72f),
                shape = RoundedCornerShape(12.dp)
            ) {
                Text(
                    text = feedback,
                    color = Color.White,
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.padding(horizontal = 20.dp, vertical = 10.dp)
                )
            }
        }

        // Playback Error Overlay
        uiState.errorMessage?.let { error ->
            Surface(
                modifier = Modifier
                    .align(Alignment.Center)
                    .padding(24.dp),
                color = Color(0xEE1A1A1A),
                shape = RoundedCornerShape(16.dp)
            ) {
                Column(
                    modifier = Modifier.padding(20.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Text(
                        text = "Playback Issue",
                        color = Color.White,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold
                    )
                    Text(
                        text = error,
                        color = Color.LightGray,
                        style = MaterialTheme.typography.bodyMedium
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        OutlinedButton(onClick = { viewModel.retryPlayback() }) {
                            Text("Retry")
                        }
                        if (uiState.activeEngine == ActivePlaybackEngine.EXOPLAYER) {
                            Button(
                                onClick = { viewModel.switchEngine(ActivePlaybackEngine.LIBVLC) },
                                colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary)
                            ) {
                                Text("Use LibVLC Engine")
                            }
                        }
                    }
                }
            }
        }

        // Controls Overlay
        AnimatedVisibility(
            visible = uiState.controlsVisible,
            enter = fadeIn(),
            exit = fadeOut(),
            modifier = Modifier.fillMaxSize()
        ) {
            if (uiState.isLocked) {
                Box(modifier = Modifier.fillMaxSize()) {
                    IconButton(
                        onClick = { viewModel.setLocked(false) },
                        modifier = Modifier
                            .align(Alignment.CenterStart)
                            .padding(20.dp)
                            .background(Color.Black.copy(alpha = 0.6f), CircleShape)
                    ) {
                        Icon(Icons.Default.LockOpen, contentDescription = "Unlock", tint = Color.White)
                    }
                }
            } else {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(
                            Brush.verticalGradient(
                                colors = listOf(
                                    Color.Black.copy(alpha = 0.72f),
                                    Color.Transparent,
                                    Color.Transparent,
                                    Color.Black.copy(alpha = 0.82f)
                                )
                            )
                        )
                ) {
                    // Top Bar
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .statusBarsPadding()
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        IconButton(onClick = onBack) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = Color.White)
                        }
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = request.title,
                                color = Color.White,
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = buildString {
                                    if (request.mediaType == "tv" && request.season > 0) {
                                        append("S${request.season} E${request.episode} • ")
                                    }
                                    append(uiState.activeEngine.label)
                                    if (uiState.codecInfoLabel.isNotBlank()) {
                                        append(" • ${uiState.codecInfoLabel}")
                                    }
                                },
                                color = Color(0xFFD8B979),
                                style = MaterialTheme.typography.labelSmall,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }

                        // Manual ExoPlayer <-> LibVLC switcher
                        IconButton(onClick = {
                            val next = if (uiState.activeEngine == ActivePlaybackEngine.EXOPLAYER) {
                                ActivePlaybackEngine.LIBVLC
                            } else {
                                ActivePlaybackEngine.EXOPLAYER
                            }
                            viewModel.switchEngine(next)
                        }) {
                            Icon(Icons.Default.SwapHoriz, contentDescription = "Switch Player Engine", tint = Color.White)
                        }
                        IconButton(onClick = { viewModel.toggleTracksSheet(true) }) {
                            Icon(Icons.Default.ClosedCaption, contentDescription = "Audio & Subtitles", tint = Color.White)
                        }
                        IconButton(onClick = { viewModel.toggleSpeedSheet(true) }) {
                            Icon(Icons.Default.Speed, contentDescription = "Speed", tint = Color.White)
                        }
                        if (uiState.isPipSupported && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && activity != null) {
                            IconButton(onClick = {
                                val params = PictureInPictureParams.Builder()
                                    .setAspectRatio(Rational(16, 9))
                                    .build()
                                activity.enterPictureInPictureMode(params)
                            }) {
                                Icon(Icons.Default.PictureInPictureAlt, contentDescription = "Picture in Picture", tint = Color.White)
                            }
                        }
                        IconButton(onClick = { viewModel.setLocked(true) }) {
                            Icon(Icons.Default.Lock, contentDescription = "Lock Controls", tint = Color.White)
                        }
                    }

                    // Center Transport
                    Row(
                        modifier = Modifier.align(Alignment.Center),
                        horizontalArrangement = Arrangement.spacedBy(28.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        IconButton(
                            onClick = { viewModel.seekBy(-10_000L) },
                            modifier = Modifier
                                .size(52.dp)
                                .background(Color.Black.copy(alpha = 0.45f), CircleShape)
                        ) {
                            Icon(Icons.Default.Replay10, contentDescription = "Rewind 10s", tint = Color.White, modifier = Modifier.size(30.dp))
                        }

                        IconButton(
                            onClick = { viewModel.togglePlayPause() },
                            modifier = Modifier
                                .size(68.dp)
                                .background(MaterialTheme.colorScheme.primary, CircleShape)
                        ) {
                            Icon(
                                imageVector = if (uiState.isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow,
                                contentDescription = if (uiState.isPlaying) "Pause" else "Play",
                                tint = Color.White,
                                modifier = Modifier.size(38.dp)
                            )
                        }

                        IconButton(
                            onClick = { viewModel.seekBy(10_000L) },
                            modifier = Modifier
                                .size(52.dp)
                                .background(Color.Black.copy(alpha = 0.45f), CircleShape)
                        ) {
                            Icon(Icons.Default.Forward10, contentDescription = "Forward 10s", tint = Color.White, modifier = Modifier.size(30.dp))
                        }
                    }

                    // Bottom Scrubber & Options
                    Column(
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 14.dp)
                    ) {
                        val hasDuration = uiState.durationMs > 0L
                        val safeTotal = if (hasDuration) uiState.durationMs else 1L
                        var isScrubbing by remember { mutableStateOf(false) }
                        var scrubFraction by remember { mutableFloatStateOf(0f) }
                        val sliderFraction = when {
                            isScrubbing -> scrubFraction
                            hasDuration -> (uiState.positionMs.toFloat() / safeTotal.toFloat()).coerceIn(0f, 1f)
                            else -> 0f
                        }
                        Slider(
                            value = sliderFraction,
                            enabled = hasDuration,
                            onValueChange = { frac ->
                                if (hasDuration) {
                                    isScrubbing = true
                                    scrubFraction = frac.coerceIn(0f, 1f)
                                }
                            },
                            onValueChangeFinished = {
                                if (hasDuration) {
                                    viewModel.seekTo((scrubFraction * safeTotal.toFloat()).toLong())
                                }
                                isScrubbing = false
                            },
                            colors = SliderDefaults.colors(
                                thumbColor = MaterialTheme.colorScheme.primary,
                                activeTrackColor = MaterialTheme.colorScheme.primary,
                                inactiveTrackColor = Color.White.copy(alpha = 0.25f)
                            )
                        )
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = "${formatTimeMs(uiState.positionMs)} / ${formatTimeMs(uiState.durationMs)}",
                                color = Color.White,
                                style = MaterialTheme.typography.labelMedium
                            )
                            Spacer(modifier = Modifier.weight(1f))
                            Text(
                                text = "${uiState.playbackSpeed}x",
                                color = Color.White,
                                style = MaterialTheme.typography.labelMedium,
                                modifier = Modifier
                                    .clickable { viewModel.toggleSpeedSheet(true) }
                                    .padding(horizontal = 10.dp, vertical = 4.dp)
                            )
                            IconButton(onClick = { viewModel.cycleAspectMode() }) {
                                Icon(Icons.Default.AspectRatio, contentDescription = "Aspect Ratio", tint = Color.White)
                            }
                            IconButton(onClick = { isFullscreenLandscape = !isFullscreenLandscape }) {
                                Icon(
                                    imageVector = if (isFullscreenLandscape) Icons.Default.FullscreenExit else Icons.Default.Fullscreen,
                                    contentDescription = "Orientation",
                                    tint = Color.White
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    // Audio & Subtitle Track Sheet
    if (uiState.showTracksSheet) {
        ModalBottomSheet(
            onDismissRequest = { viewModel.toggleTracksSheet(false) },
            containerColor = Color(0xFF1E1E1E),
            contentColor = Color.White
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text("Audio & Subtitles", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                Button(
                    onClick = { subtitlePicker.launch(arrayOf("*/*")) },
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text("Load External Subtitle (.srt / .vtt / .ttml)")
                }
                uiState.externalSubtitleName?.let { subName ->
                    Text("Loaded: $subName", color = Color(0xFFD8B979), style = MaterialTheme.typography.labelMedium)
                }

                LazyColumn(modifier = Modifier.height(220.dp)) {
                    item {
                        Text("Audio Tracks", color = Color.Gray, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(vertical = 4.dp))
                    }
                    if (uiState.audioTracks.isEmpty()) {
                        item { Text("Default Audio Track", color = Color.LightGray, modifier = Modifier.padding(vertical = 6.dp)) }
                    } else {
                        items(uiState.audioTracks) { track ->
                            Text(
                                text = (if (track.isSelected) "✓ " else "") + track.label,
                                color = if (track.isSelected) Color(0xFFD8B979) else Color.White,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable { viewModel.selectAudioTrack(track) }
                                    .padding(vertical = 10.dp)
                            )
                        }
                    }

                    item {
                        Text("Subtitles", color = Color.Gray, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(top = 12.dp, bottom = 4.dp))
                    }
                    item {
                        Text(
                            text = "Off",
                            color = if (uiState.subtitleTracks.none { it.isSelected }) Color(0xFFD8B979) else Color.White,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { viewModel.selectSubtitleTrack(null) }
                                .padding(vertical = 10.dp)
                        )
                    }
                    items(uiState.subtitleTracks) { track ->
                        Text(
                            text = (if (track.isSelected) "✓ " else "") + track.label,
                            color = if (track.isSelected) Color(0xFFD8B979) else Color.White,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { viewModel.selectSubtitleTrack(track) }
                                .padding(vertical = 10.dp)
                        )
                    }
                }
                Spacer(modifier = Modifier.height(16.dp))
            }
        }
    }

    // Playback Speed Sheet
    if (uiState.showSpeedSheet) {
        ModalBottomSheet(
            onDismissRequest = { viewModel.toggleSpeedSheet(false) },
            containerColor = Color(0xFF1E1E1E),
            contentColor = Color.White
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Text("Playback Speed", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                listOf(0.5f, 0.75f, 1.0f, 1.25f, 1.5f, 1.75f, 2.0f).forEach { speed ->
                    val selected = uiState.playbackSpeed == speed
                    Text(
                        text = (if (selected) "✓ " else "") + "${speed}x",
                        color = if (selected) Color(0xFFD8B979) else Color.White,
                        style = MaterialTheme.typography.bodyLarge,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { viewModel.setPlaybackSpeed(speed) }
                            .padding(vertical = 10.dp)
                    )
                }
                Spacer(modifier = Modifier.height(16.dp))
            }
        }
    }
}

private fun formatTimeMs(ms: Long): String {
    val totalSec = (ms / 1000L).coerceAtLeast(0L)
    val hrs = totalSec / 3600L
    val mins = (totalSec % 3600L) / 60L
    val secs = totalSec % 60L
    return if (hrs > 0L) {
        String.format(Locale.US, "%d:%02d:%02d", hrs, mins, secs)
    } else {
        String.format(Locale.US, "%02d:%02d", mins, secs)
    }
}

private fun resolveFileName(context: Context, uri: Uri): String? {
    return runCatching {
        context.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
            val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            if (idx >= 0 && cursor.moveToFirst()) cursor.getString(idx) else null
        }
    }.getOrNull()
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}
