package com.reel.cinema.feature.downloads

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.Toast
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.OpenInNew
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.hilt.navigation.compose.hiltViewModel
import coil.compose.AsyncImage
import com.reel.cinema.core.database.DownloadStatus
import com.reel.cinema.core.database.DownloadedMediaEntity
import com.reel.cinema.core.download.DownloadOrganizer
import com.reel.cinema.core.download.SeasonDownloadGroup
import com.reel.cinema.core.download.SeriesDownloadGroup
import com.reel.cinema.core.network.resolveMediaImageUrl
import com.reel.cinema.feature.player.PlaybackRequest
import com.reel.cinema.ui.theme.ReelBlack
import com.reel.cinema.ui.theme.ReelGold
import com.reel.cinema.ui.theme.ReelGreen
import com.reel.cinema.ui.theme.ReelRed
import com.reel.cinema.ui.theme.ReelSurface
import com.reel.cinema.ui.theme.ReelSurfaceElevated
import com.reel.cinema.ui.theme.ReelTextMuted
import java.io.File

@Composable
fun DownloadsScreen(
    onPlayOffline: (PlaybackRequest) -> Unit,
    viewModel: DownloadsViewModel = hiltViewModel()
) {
    val state by viewModel.uiState.collectAsState()
    val context = LocalContext.current
    val expandedSeasons = remember { mutableStateMapOf<String, Boolean>() }
    var pendingSeasonDelete by remember { mutableStateOf<SeasonDownloadGroup?>(null) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(ReelBlack)
            .statusBarsPadding()
    ) {
        // Header + Storage Info
        Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp)) {
            Text(
                text = "Offline Downloads Vault",
                style = MaterialTheme.typography.headlineSmall,
                fontWeight = FontWeight.Bold,
                color = Color.White
            )
            Text(
                text = "Vault: ${DownloadOrganizer.formatBytes(state.totalUsedBytes)} • Free on phone: ${DownloadOrganizer.formatBytes(state.freeStorageBytes)} • Saved in Movies/Reel",
                style = MaterialTheme.typography.labelSmall,
                color = ReelGold
            )
        }

        // Search Downloads
        OutlinedTextField(
            value = state.searchQuery,
            onValueChange = viewModel::setSearchQuery,
            placeholder = { Text("Search saved movies, shows, seasons...") },
            singleLine = true,
            leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
            colors = OutlinedTextFieldDefaults.colors(
                focusedContainerColor = ReelSurfaceElevated,
                unfocusedContainerColor = ReelSurfaceElevated,
                focusedTextColor = Color.White,
                unfocusedTextColor = Color.White,
                focusedBorderColor = ReelRed,
                unfocusedBorderColor = Color.Transparent
            ),
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp)
        )

        // Filter Tabs
        LazyRow(
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            items(DownloadsFilterTab.entries) { tab ->
                FilterChip(
                    selected = state.activeTab == tab,
                    onClick = { viewModel.setActiveTab(tab) },
                    label = { Text(tab.label) },
                    colors = FilterChipDefaults.filterChipColors(
                        selectedContainerColor = ReelRed,
                        selectedLabelColor = Color.White,
                        containerColor = ReelSurfaceElevated,
                        labelColor = Color.LightGray
                    )
                )
            }
        }

        val showQueue = state.activeTab == DownloadsFilterTab.ALL || state.activeTab == DownloadsFilterTab.QUEUE
        val showSeries = state.activeTab == DownloadsFilterTab.ALL || state.activeTab == DownloadsFilterTab.SERIES
        val showMovies = state.activeTab == DownloadsFilterTab.ALL || state.activeTab == DownloadsFilterTab.MOVIES

        val hasAny = (showQueue && state.queueItems.isNotEmpty()) ||
            (showSeries && state.organizedSeries.isNotEmpty()) ||
            (showMovies && state.completedMovies.isNotEmpty())

        if (!hasAny) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(24.dp),
                contentAlignment = Alignment.Center
            ) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Icon(Icons.Default.FolderOpen, contentDescription = null, tint = ReelTextMuted, modifier = Modifier.size(44.dp))
                    Text("Your Offline Vault is Empty", color = Color.White, style = MaterialTheme.typography.titleMedium)
                    Text(
                        text = "Downloaded movies and TV seasons appear here organized by Show -> Season -> Episode and play offline.",
                        color = ReelTextMuted,
                        style = MaterialTheme.typography.bodyMedium
                    )
                }
            }
        } else {
            LazyColumn(
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                if (showQueue && state.queueItems.isNotEmpty()) {
                    item {
                        Text("Active & Queued", style = MaterialTheme.typography.titleMedium, color = ReelGold)
                    }
                    items(state.queueItems, key = { it.downloadId }) { item ->
                        QueueDownloadCard(
                            item = item,
                            onPause = { viewModel.pauseDownload(item.downloadId) },
                            onResumeOrRetry = { viewModel.resumeOrRetry(item.downloadId) },
                            onDelete = { viewModel.deleteDownload(item.downloadId) }
                        )
                    }
                }

                if (showSeries && state.organizedSeries.isNotEmpty()) {
                    item {
                        Text(
                            text = "TV Series (Organized by Season & Episode)",
                            style = MaterialTheme.typography.titleMedium,
                            color = ReelGold,
                            modifier = Modifier.padding(top = 6.dp)
                        )
                    }
                    items(state.organizedSeries, key = { "series_${it.seriesName}" }) { seriesGroup ->
                        SeriesVaultCard(
                            group = seriesGroup,
                            expandedSeasons = expandedSeasons,
                            onToggleSeason = { key ->
                                val current = expandedSeasons[key] ?: true
                                expandedSeasons[key] = !current
                            },
                            onPlayEpisode = { ep -> playOfflineEntity(ep, onPlayOffline) },
                            onOpenExternal = { ep -> openInExternalPlayer(context, ep) },
                            onDeleteEpisode = { ep -> viewModel.deleteDownload(ep.downloadId) },
                            onRequestDeleteSeason = { seasonGroup -> pendingSeasonDelete = seasonGroup }
                        )
                    }
                }

                if (showMovies && state.completedMovies.isNotEmpty()) {
                    item {
                        Text(
                            text = "Movies",
                            style = MaterialTheme.typography.titleMedium,
                            color = ReelGold,
                            modifier = Modifier.padding(top = 6.dp)
                        )
                    }
                    items(state.completedMovies, key = { it.downloadId }) { movie ->
                        CompletedMovieCard(
                            item = movie,
                            onPlay = { playOfflineEntity(movie, onPlayOffline) },
                            onOpenExternal = { openInExternalPlayer(context, movie) },
                            onDelete = { viewModel.deleteDownload(movie.downloadId) }
                        )
                    }
                }
            }
        }
    }

    pendingSeasonDelete?.let { seasonGroup ->
        AlertDialog(
            onDismissRequest = { pendingSeasonDelete = null },
            containerColor = ReelSurface,
            titleContentColor = Color.White,
            textContentColor = Color.LightGray,
            title = { Text("Delete Season ${seasonGroup.seasonNumber}?") },
            text = {
                Text("Delete all ${seasonGroup.episodes.size} episodes of ${seasonGroup.seriesName} Season ${seasonGroup.seasonNumber} (${DownloadOrganizer.formatBytes(seasonGroup.totalBytes)}) from phone storage?")
            },
            confirmButton = {
                TextButton(onClick = {
                    viewModel.deleteSeason(seasonGroup.seriesName, seasonGroup.seasonNumber)
                    pendingSeasonDelete = null
                }) {
                    Text("Delete Season", color = ReelRed)
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingSeasonDelete = null }) {
                    Text("Cancel", color = Color.White)
                }
            }
        )
    }
}

@Composable
private fun QueueDownloadCard(
    item: DownloadedMediaEntity,
    onPause: () -> Unit,
    onResumeOrRetry: () -> Unit,
    onDelete: () -> Unit
) {
    Surface(
        color = ReelSurface,
        shape = RoundedCornerShape(10.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    val label = if (item.mediaType == "tv") {
                        "${item.seriesName} • S${item.seasonNumber.toString().padStart(2, '0')}E${item.episodeNumber.toString().padStart(2, '0')}"
                    } else {
                        item.title
                    }
                    Text(label, color = Color.White, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    val statusLine = buildString {
                        append(item.status)
                        append(" • ")
                        append(DownloadOrganizer.formatBytes(item.bytesDownloaded))
                        if (item.totalBytes > 0L) {
                            append(" / ${DownloadOrganizer.formatBytes(item.totalBytes)}")
                        }
                        if (item.status == DownloadStatus.DOWNLOADING && item.speedBytesPerSec > 0L) {
                            append(" • ${DownloadOrganizer.formatSpeed(item.speedBytesPerSec)}")
                        }
                    }
                    Text(statusLine, color = ReelGold, style = MaterialTheme.typography.labelSmall)
                }

                if (item.status == DownloadStatus.DOWNLOADING || item.status == DownloadStatus.QUEUED) {
                    IconButton(onClick = onPause) {
                        Icon(Icons.Default.Pause, contentDescription = "Pause", tint = Color.White)
                    }
                } else {
                    IconButton(onClick = onResumeOrRetry) {
                        Icon(Icons.Default.Refresh, contentDescription = "Resume / Retry", tint = ReelGreen)
                    }
                }
                IconButton(onClick = onDelete) {
                    Icon(Icons.Default.Close, contentDescription = "Cancel & Delete", tint = ReelRed)
                }
            }

            if (item.totalBytes > 0L) {
                val frac = (item.bytesDownloaded.toFloat() / item.totalBytes.toFloat()).coerceIn(0f, 1f)
                LinearProgressIndicator(
                    progress = { frac },
                    modifier = Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(2.dp)),
                    color = if (item.status == DownloadStatus.FAILED) ReelRed else ReelGreen,
                    trackColor = Color.White.copy(alpha = 0.15f)
                )
            } else if (item.status == DownloadStatus.DOWNLOADING) {
                LinearProgressIndicator(modifier = Modifier.fillMaxWidth(), color = ReelRed)
            }

            item.errorMessage?.let { err ->
                Text(err, color = ReelRed, style = MaterialTheme.typography.labelSmall)
            }
        }
    }
}

@Composable
private fun SeriesVaultCard(
    group: SeriesDownloadGroup,
    expandedSeasons: Map<String, Boolean>,
    onToggleSeason: (String) -> Unit,
    onPlayEpisode: (DownloadedMediaEntity) -> Unit,
    onOpenExternal: (DownloadedMediaEntity) -> Unit,
    onDeleteEpisode: (DownloadedMediaEntity) -> Unit,
    onRequestDeleteSeason: (SeasonDownloadGroup) -> Unit
) {
    Surface(
        color = ReelSurface,
        shape = RoundedCornerShape(12.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                val seriesPoster = resolveMediaImageUrl(group.posterUrl, "w342")
                if (seriesPoster != null) {
                    AsyncImage(
                        model = seriesPoster,
                        contentDescription = group.seriesName,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .size(width = 50.dp, height = 72.dp)
                            .clip(RoundedCornerShape(6.dp))
                    )
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(group.seriesName, style = MaterialTheme.typography.titleMedium, color = Color.White, fontWeight = FontWeight.Bold)
                    Text(
                        text = "${group.seasons.size} season(s) • ${group.totalEpisodes} episode(s) • ${DownloadOrganizer.formatBytes(group.totalBytes)}",
                        style = MaterialTheme.typography.labelSmall,
                        color = ReelGold
                    )
                }
            }

            group.seasons.forEach { seasonGroup ->
                val expandKey = "${group.seriesName}:S${seasonGroup.seasonNumber}"
                val isExpanded = expandedSeasons[expandKey] ?: true
                Surface(
                    color = ReelSurfaceElevated,
                    shape = RoundedCornerShape(8.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(10.dp)) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { onToggleSeason(expandKey) },
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                imageVector = if (isExpanded) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
                                contentDescription = null,
                                tint = Color.White
                            )
                            Spacer(modifier = Modifier.width(6.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = "Season ${seasonGroup.seasonNumber} (${seasonGroup.episodes.size} eps)",
                                    color = Color.White,
                                    fontWeight = FontWeight.SemiBold,
                                    style = MaterialTheme.typography.bodyMedium
                                )
                                Text(
                                    text = DownloadOrganizer.formatBytes(seasonGroup.totalBytes),
                                    color = ReelTextMuted,
                                    style = MaterialTheme.typography.labelSmall
                                )
                            }
                            IconButton(onClick = { onRequestDeleteSeason(seasonGroup) }) {
                                Icon(Icons.Default.Delete, contentDescription = "Delete Season ${seasonGroup.seasonNumber}", tint = ReelRed)
                            }
                        }

                        if (isExpanded) {
                            Spacer(modifier = Modifier.height(6.dp))
                            seasonGroup.episodes.forEach { ep ->
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(vertical = 6.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = "E${ep.episodeNumber.toString().padStart(2, '0')} • ${ep.episodeName.ifBlank { "Episode ${ep.episodeNumber}" }}",
                                            color = Color.White,
                                            style = MaterialTheme.typography.bodyMedium,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                        Text(
                                            text = "${ep.qualityLabel} • ${DownloadOrganizer.formatBytes(ep.bytesDownloaded)}",
                                            color = ReelGold,
                                            style = MaterialTheme.typography.labelSmall
                                        )
                                    }
                                    IconButton(onClick = { onPlayEpisode(ep) }) {
                                        Icon(Icons.Default.PlayArrow, contentDescription = "Play Offline", tint = ReelGreen)
                                    }
                                    IconButton(onClick = { onOpenExternal(ep) }) {
                                        Icon(Icons.Default.OpenInNew, contentDescription = "Open in External Player", tint = Color.White)
                                    }
                                    IconButton(onClick = { onDeleteEpisode(ep) }) {
                                        Icon(Icons.Default.Delete, contentDescription = "Delete Episode", tint = ReelTextMuted)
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

@Composable
private fun CompletedMovieCard(
    item: DownloadedMediaEntity,
    onPlay: () -> Unit,
    onOpenExternal: () -> Unit,
    onDelete: () -> Unit
) {
    Surface(
        color = ReelSurface,
        shape = RoundedCornerShape(10.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(
            modifier = Modifier.padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            val moviePoster = resolveMediaImageUrl(item.posterUrl, "w342")
            if (moviePoster != null) {
                AsyncImage(
                    model = moviePoster,
                    contentDescription = item.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .size(width = 50.dp, height = 72.dp)
                        .clip(RoundedCornerShape(6.dp))
                )
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(item.title, color = Color.White, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(
                    text = "${item.qualityLabel} • ${DownloadOrganizer.formatBytes(item.bytesDownloaded)}",
                    color = ReelGold,
                    style = MaterialTheme.typography.labelSmall
                )
                Text("Saved to ${item.relativeFolder}", color = ReelTextMuted, style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            IconButton(onClick = onPlay) {
                Icon(Icons.Default.PlayArrow, contentDescription = "Play Offline", tint = ReelGreen)
            }
            IconButton(onClick = onOpenExternal) {
                Icon(Icons.Default.OpenInNew, contentDescription = "Open in External Player", tint = Color.White)
            }
            IconButton(onClick = onDelete) {
                Icon(Icons.Default.Delete, contentDescription = "Delete Movie", tint = ReelRed)
            }
        }
    }
}

private fun playOfflineEntity(
    entity: DownloadedMediaEntity,
    onPlayOffline: (PlaybackRequest) -> Unit
) {
    val uriStr = entity.localContentUri
        ?: entity.localFilePath?.let { Uri.fromFile(File(it)).toString() }
        ?: return
    onPlayOffline(
        PlaybackRequest(
            titleId = entity.titleId,
            mediaType = entity.mediaType,
            title = if (entity.mediaType == "tv") "${entity.seriesName} S${entity.seasonNumber}E${entity.episodeNumber}" else entity.title,
            posterUrl = entity.posterUrl,
            season = entity.seasonNumber,
            episode = entity.episodeNumber,
            streamUrl = uriStr,
            isLocalOffline = true,
            historyKey = entity.mediaKey
        )
    )
}

private fun openInExternalPlayer(context: Context, entity: DownloadedMediaEntity) {
    val playableUri: Uri? = when {
        !entity.localFilePath.isNullOrBlank() -> {
            val file = File(entity.localFilePath)
            if (file.exists()) {
                FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
            } else {
                entity.localContentUri?.let { Uri.parse(it) }
            }
        }
        !entity.localContentUri.isNullOrBlank() -> Uri.parse(entity.localContentUri)
        else -> null
    }

    if (playableUri == null) {
        Toast.makeText(context, "Offline file not found on storage", Toast.LENGTH_SHORT).show()
        return
    }

    val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(playableUri, "video/*")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    val chooser = Intent.createChooser(intent, "Open video with")
    runCatching { context.startActivity(chooser) }.onFailure {
        Toast.makeText(context, "No external video player app found", Toast.LENGTH_SHORT).show()
    }
}
