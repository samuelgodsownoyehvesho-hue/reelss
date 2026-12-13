package com.reel.cinema.feature.detail

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.BookmarkBorder
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.OfflinePin
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.hilt.navigation.compose.hiltViewModel
import coil.compose.AsyncImage
import com.reel.cinema.core.network.MovieboxLinkDto
import com.reel.cinema.core.network.resolveMediaImageUrl
import com.reel.cinema.feature.player.PlaybackRequest
import com.reel.cinema.ui.components.ErrorStateBox
import com.reel.cinema.ui.components.LoadingStateBox
import com.reel.cinema.ui.components.PosterCard
import com.reel.cinema.ui.theme.ReelBlack
import com.reel.cinema.ui.theme.ReelGold
import com.reel.cinema.ui.theme.ReelGreen
import com.reel.cinema.ui.theme.ReelRed
import com.reel.cinema.ui.theme.ReelSurface
import com.reel.cinema.ui.theme.ReelSurfaceElevated
import com.reel.cinema.ui.theme.ReelTextMuted
import kotlinx.coroutines.launch
import java.util.Locale

@Composable
fun TitleDetailScreen(
    type: String,
    id: String,
    onBack: () -> Unit,
    onPlay: (PlaybackRequest) -> Unit,
    onOpenSimilar: (type: String, id: String) -> Unit,
    onOpenDownloadsTab: () -> Unit,
    viewModel: TitleDetailViewModel = hiltViewModel()
) {
    val state by viewModel.uiState.collectAsState()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var pendingDownloadLink by remember { mutableStateOf<MovieboxLinkDto?>(null) }
    var pendingBatchSeason by remember { mutableStateOf<Int?>(null) }

    val permissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions()
    ) {
        pendingDownloadLink?.let { link ->
            viewModel.startDownload(link)
            pendingDownloadLink = null
        }
        pendingBatchSeason?.let { seasonNum ->
            viewModel.downloadSeasonBatch(seasonNum)
            pendingBatchSeason = null
        }
    }

    fun collectNeededDownloadPermissions(): List<String> {
        val needed = mutableListOf<String>()
        // Android 7.0 - 9.0 (API 24 - 28): request WRITE_EXTERNAL_STORAGE for Movies/Reel public storage
        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.WRITE_EXTERNAL_STORAGE)
        }
        // Android 13+ (API 33+): request POST_NOTIFICATIONS for background progress notifications
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        return needed
    }

    fun requestPermissionsAndDownload(link: MovieboxLinkDto) {
        val needed = collectNeededDownloadPermissions()
        if (needed.isEmpty()) {
            viewModel.startDownload(link)
        } else {
            pendingDownloadLink = link
            permissionLauncher.launch(needed.toTypedArray())
        }
    }

    fun requestPermissionsAndDownloadSeason(seasonNumber: Int) {
        val needed = collectNeededDownloadPermissions()
        if (needed.isEmpty()) {
            viewModel.downloadSeasonBatch(seasonNumber)
        } else {
            pendingBatchSeason = seasonNumber
            permissionLauncher.launch(needed.toTypedArray())
        }
    }

    LaunchedEffect(type, id) {
        viewModel.load(type, id)
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(ReelBlack)
    ) {
        when {
            state.isLoading -> LoadingStateBox("Loading title details...")
            state.error != null -> ErrorStateBox(
                message = state.error ?: "Unable to load title",
                onRetry = { viewModel.load(type, id) },
                onOpenDownloads = onOpenDownloadsTab
            )
            state.detail != null -> {
                val detail = state.detail!!
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(bottom = 32.dp)
                ) {
                    // Backdrop Hero
                    item {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(290.dp)
                        ) {
                            val heroImg = resolveMediaImageUrl(
                                detail.backdrop?.takeIf { it.isNotBlank() } ?: detail.poster,
                                tmdbWidth = if (!detail.backdrop.isNullOrBlank()) "w1280" else "w500"
                            )
                            if (heroImg != null) {
                                AsyncImage(
                                    model = heroImg,
                                    contentDescription = detail.title,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier.fillMaxSize()
                                )
                            }
                            Box(
                                modifier = Modifier
                                    .fillMaxSize()
                                    .background(
                                        Brush.verticalGradient(
                                            listOf(
                                                Color.Black.copy(alpha = 0.35f),
                                                ReelBlack.copy(alpha = 0.72f),
                                                ReelBlack
                                            )
                                        )
                                    )
                            )
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .statusBarsPadding()
                                    .padding(horizontal = 12.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                IconButton(
                                    onClick = onBack,
                                    modifier = Modifier.background(Color.Black.copy(alpha = 0.5f), CircleShape)
                                ) {
                                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = Color.White)
                                }
                                Spacer(modifier = Modifier.weight(1f))
                                IconButton(
                                    onClick = { viewModel.toggleWatchlist() },
                                    modifier = Modifier.background(Color.Black.copy(alpha = 0.5f), CircleShape)
                                ) {
                                    Icon(
                                        imageVector = if (state.isInWatchlist) Icons.Default.Bookmark else Icons.Default.BookmarkBorder,
                                        contentDescription = "Save to Watchlist",
                                        tint = if (state.isInWatchlist) ReelGold else Color.White
                                    )
                                }
                            }
                        }
                    }

                    // Title Info + Primary Actions
                    item {
                        Column(
                            modifier = Modifier.padding(horizontal = 16.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Text(
                                text = detail.title,
                                style = MaterialTheme.typography.headlineLarge,
                                color = Color.White
                            )
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                if (detail.year.isNotBlank()) {
                                    Text(detail.year, color = ReelGold, style = MaterialTheme.typography.labelMedium)
                                }
                                if (detail.rating > 0.0) {
                                    Text("★ ${String.format(Locale.US, "%.1f", detail.rating)}", color = ReelGold, style = MaterialTheme.typography.labelMedium)
                                }
                                detail.runtime?.let { rt ->
                                    if (rt > 0) Text("${rt}m", color = ReelTextMuted, style = MaterialTheme.typography.labelMedium)
                                }
                                Text(
                                    text = if (detail.type == "tv") "TV SERIES" else "MOVIE",
                                    color = ReelRed,
                                    style = MaterialTheme.typography.labelSmall,
                                    fontWeight = FontWeight.Bold
                                )
                            }

                            if (detail.genres.isNotEmpty()) {
                                Text(
                                    text = detail.genres.joinToString(" • ") { it.name },
                                    color = ReelTextMuted,
                                    style = MaterialTheme.typography.labelMedium
                                )
                            }

                            if (detail.overview.isNotBlank()) {
                                Text(
                                    text = detail.overview,
                                    color = Color.LightGray,
                                    style = MaterialTheme.typography.bodyMedium
                                )
                            }

                            // Offline Ready Indicator OR Play Button
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(10.dp)
                            ) {
                                Button(
                                    onClick = {
                                        scope.launch {
                                            viewModel.buildPlaybackRequest()?.let(onPlay)
                                        }
                                    },
                                    enabled = state.offlineMatch != null || state.links.isNotEmpty(),
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = if (state.offlineMatch != null) ReelGreen else ReelRed
                                    ),
                                    modifier = Modifier.weight(1f)
                                ) {
                                    Icon(
                                        imageVector = if (state.offlineMatch != null) Icons.Default.OfflinePin else Icons.Default.PlayArrow,
                                        contentDescription = null,
                                        modifier = Modifier.size(18.dp)
                                    )
                                    Spacer(modifier = Modifier.width(6.dp))
                                    Text(
                                        text = if (state.offlineMatch != null) "Play Offline" else "Play Now",
                                        fontWeight = FontWeight.Bold
                                    )
                                }

                                val defaultDl = viewModel.pickPreferredLink(state.links)
                                OutlinedButton(
                                    onClick = {
                                        if (state.offlineMatch != null) {
                                            onOpenDownloadsTab()
                                        } else if (defaultDl != null) {
                                            requestPermissionsAndDownload(defaultDl)
                                        }
                                    },
                                    enabled = state.offlineMatch != null || defaultDl != null,
                                    modifier = Modifier.weight(1f)
                                ) {
                                    Icon(Icons.Default.Download, contentDescription = null, tint = Color.White, modifier = Modifier.size(18.dp))
                                    Spacer(modifier = Modifier.width(6.dp))
                                    Text(
                                        text = if (state.offlineMatch != null) "In Vault" else "Save to Phone",
                                        color = Color.White
                                    )
                                }
                            }

                            state.statusBanner?.let { banner ->
                                Surface(
                                    color = ReelSurfaceElevated,
                                    shape = RoundedCornerShape(8.dp),
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable(onClick = onOpenDownloadsTab)
                                ) {
                                    Text(
                                        text = "$banner  (Tap to open Downloads)",
                                        color = ReelGold,
                                        style = MaterialTheme.typography.labelMedium,
                                        modifier = Modifier.padding(12.dp)
                                    )
                                }
                            }
                        }
                    }

                    // TV Series Season & Episode Selector
                    if (detail.type == "tv" && state.seasons.isNotEmpty()) {
                        item {
                            Column(modifier = Modifier.padding(top = 18.dp)) {
                                val currentSeasonEpisodes = state.seasons
                                    .firstOrNull { it.seasonNumber == state.selectedSeason }
                                    ?.episodes
                                    .orEmpty()
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(horizontal = 16.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Text(
                                        text = "Seasons & Episodes",
                                        style = MaterialTheme.typography.titleMedium,
                                        color = Color.White
                                    )
                                    if (state.isBatchDownloading) {
                                        OutlinedButton(
                                            onClick = { viewModel.cancelBatchDownload() }
                                        ) {
                                            CircularProgressIndicator(
                                                modifier = Modifier.size(14.dp),
                                                color = ReelRed,
                                                strokeWidth = 2.dp
                                            )
                                            Spacer(modifier = Modifier.width(6.dp))
                                            Text("Cancel Batch", color = Color.White)
                                        }
                                    } else if (currentSeasonEpisodes.isNotEmpty()) {
                                        OutlinedButton(
                                            onClick = { requestPermissionsAndDownloadSeason(state.selectedSeason) }
                                        ) {
                                            Icon(
                                                Icons.Default.Download,
                                                contentDescription = null,
                                                tint = ReelGold,
                                                modifier = Modifier.size(16.dp)
                                            )
                                            Spacer(modifier = Modifier.width(6.dp))
                                            Text(
                                                "Download S${state.selectedSeason} (${currentSeasonEpisodes.size})",
                                                color = Color.White
                                            )
                                        }
                                    }
                                }
                                state.batchProgressText?.let { progressMsg ->
                                    Text(
                                        text = progressMsg,
                                        color = ReelGold,
                                        style = MaterialTheme.typography.labelSmall,
                                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)
                                    )
                                }
                                LazyRow(
                                    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    items(state.seasons) { season ->
                                        val selected = season.seasonNumber == state.selectedSeason
                                        FilterChip(
                                            selected = selected,
                                            onClick = {
                                                val firstEp = season.episodes.firstOrNull()?.episode ?: 1
                                                viewModel.selectSeasonAndEpisode(season.seasonNumber, firstEp)
                                            },
                                            label = { Text("Season ${season.seasonNumber}") },
                                            colors = FilterChipDefaults.filterChipColors(
                                                selectedContainerColor = ReelRed,
                                                selectedLabelColor = Color.White,
                                                containerColor = ReelSurfaceElevated,
                                                labelColor = Color.LightGray
                                            )
                                        )
                                    }
                                }

                                val episodes = state.seasons
                                    .firstOrNull { it.seasonNumber == state.selectedSeason }
                                    ?.episodes
                                    .orEmpty()

                                LazyRow(
                                    contentPadding = PaddingValues(horizontal = 16.dp),
                                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    items(episodes) { ep ->
                                        val selected = ep.episode == state.selectedEpisode
                                        Surface(
                                            color = if (selected) ReelRed else ReelSurfaceElevated,
                                            shape = RoundedCornerShape(8.dp),
                                            modifier = Modifier
                                                .width(156.dp)
                                                .clip(RoundedCornerShape(8.dp))
                                                .clickable {
                                                    viewModel.selectSeasonAndEpisode(state.selectedSeason, ep.episode)
                                                }
                                        ) {
                                            Column(modifier = Modifier.padding(10.dp)) {
                                                Text(
                                                    text = "E${ep.episode}",
                                                    color = if (selected) Color.White else ReelGold,
                                                    style = MaterialTheme.typography.labelSmall,
                                                    fontWeight = FontWeight.Bold
                                                )
                                                Text(
                                                    text = ep.name.ifBlank { "Episode ${ep.episode}" },
                                                    color = Color.White,
                                                    style = MaterialTheme.typography.labelMedium,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Stream & Offline Download Quality Picker
                    item {
                        Surface(
                            color = ReelSurface,
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 16.dp, vertical = 16.dp)
                        ) {
                            Column(
                                modifier = Modifier.padding(14.dp),
                                verticalArrangement = Arrangement.spacedBy(10.dp)
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text("Available Streams & Downloads", style = MaterialTheme.typography.titleMedium, color = Color.White)
                                        Text(
                                            text = if (detail.type == "tv") "Season ${state.selectedSeason}, Episode ${state.selectedEpisode}" else "Select quality to stream or save",
                                            color = ReelTextMuted,
                                            style = MaterialTheme.typography.labelSmall
                                        )
                                    }
                                    IconButton(onClick = { viewModel.refreshLinks() }) {
                                        Icon(Icons.Default.Refresh, contentDescription = "Refresh Sources", tint = Color.White)
                                    }
                                }

                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text("Data Saver Mode (<= 200 MB)", color = Color.White, style = MaterialTheme.typography.bodyMedium)
                                        Text("Encodes compact MP4 on server before saving to phone", color = ReelTextMuted, style = MaterialTheme.typography.labelSmall)
                                    }
                                    Switch(
                                        checked = state.dataSaverSelected,
                                        onCheckedChange = viewModel::setDataSaverSelected
                                    )
                                }

                                when {
                                    state.isResolvingLinks -> {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                                        ) {
                                            CircularProgressIndicator(modifier = Modifier.size(18.dp), color = ReelRed, strokeWidth = 2.dp)
                                            Text("Resolving media sources...", color = ReelTextMuted, style = MaterialTheme.typography.bodyMedium)
                                        }
                                    }
                                    state.linksError != null && state.links.isEmpty() -> {
                                        Text(state.linksError!!, color = ReelGold, style = MaterialTheme.typography.bodyMedium)
                                    }
                                    else -> {
                                        state.links.forEach { link ->
                                            Surface(
                                                color = ReelSurfaceElevated,
                                                shape = RoundedCornerShape(8.dp),
                                                modifier = Modifier.fillMaxWidth()
                                            ) {
                                                Row(
                                                    modifier = Modifier
                                                        .fillMaxWidth()
                                                        .padding(horizontal = 12.dp, vertical = 10.dp),
                                                    verticalAlignment = Alignment.CenterVertically
                                                ) {
                                                    Column(modifier = Modifier.weight(1f)) {
                                                        Text(
                                                            text = "${link.quality} • ${link.codec}",
                                                            color = Color.White,
                                                            style = MaterialTheme.typography.bodyMedium,
                                                            fontWeight = FontWeight.SemiBold
                                                        )
                                                        Text(
                                                            text = if (state.dataSaverSelected) "Server Data Saver <= 200 MB" else link.sizeLabel,
                                                            color = ReelGold,
                                                            style = MaterialTheme.typography.labelSmall
                                                        )
                                                    }
                                                    IconButton(onClick = {
                                                        scope.launch {
                                                            viewModel.buildPlaybackRequest(link)?.let(onPlay)
                                                        }
                                                    }) {
                                                        Icon(Icons.Default.PlayArrow, contentDescription = "Stream ${link.quality}", tint = Color.White)
                                                    }
                                                    IconButton(onClick = { requestPermissionsAndDownload(link) }) {
                                                        Icon(Icons.Default.Download, contentDescription = "Download ${link.quality}", tint = ReelRed)
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Similar Titles
                    if (detail.similar.isNotEmpty()) {
                        item {
                            Column {
                                Text(
                                    text = "More Like This",
                                    style = MaterialTheme.typography.titleMedium,
                                    color = Color.White,
                                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp)
                                )
                                LazyRow(
                                    contentPadding = PaddingValues(horizontal = 16.dp),
                                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                                ) {
                                    itemsIndexed(
                                        detail.similar,
                                        key = { index, sim -> "${index}:${sim.type}:${sim.id}:${sim.subjectId ?: ""}" }
                                    ) { _, sim ->
                                        val simId = sim.subjectId?.takeIf { it.isNotBlank() } ?: sim.id
                                        PosterCard(
                                            title = sim,
                                            onClick = { onOpenSimilar(sim.type, simId) }
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
