package com.reel.cinema.feature.home

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import com.reel.cinema.core.database.WatchHistoryEntity
import com.reel.cinema.core.network.TitleDto
import com.reel.cinema.ui.components.ErrorStateBox
import com.reel.cinema.ui.components.HeroBillboard
import com.reel.cinema.ui.components.LoadingStateBox
import com.reel.cinema.ui.components.PosterCard
import com.reel.cinema.ui.components.SectionHeader
import com.reel.cinema.ui.theme.ReelBlack
import com.reel.cinema.ui.theme.ReelGold
import com.reel.cinema.ui.theme.ReelRed
import com.reel.cinema.ui.theme.ReelSurfaceElevated
import com.reel.cinema.ui.theme.ReelTextMuted

@Composable
fun HomeScreen(
    onOpenSearch: () -> Unit,
    onOpenDetail: (type: String, id: String) -> Unit,
    onResumeLocal: (WatchHistoryEntity) -> Unit,
    onOpenDownloadsTab: () -> Unit,
    viewModel: HomeViewModel = hiltViewModel()
) {
    val state by viewModel.uiState.collectAsState()
    val history by viewModel.continueWatching.collectAsState()

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(ReelBlack)
    ) {
        // Top Header Bar
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .statusBarsPadding()
                .padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = "REEL",
                style = MaterialTheme.typography.headlineSmall,
                fontWeight = FontWeight.ExtraBold,
                color = ReelRed
            )
            Spacer(modifier = Modifier.width(6.dp))
            Text(
                text = "CINEMA",
                style = MaterialTheme.typography.labelMedium,
                color = ReelGold
            )
            Spacer(modifier = Modifier.weight(1f))
            IconButton(onClick = { viewModel.loadCatalog(forceRefresh = true) }) {
                Icon(Icons.Default.Refresh, contentDescription = "Refresh Catalog", tint = Color.White)
            }
            IconButton(onClick = onOpenSearch) {
                Icon(Icons.Default.Search, contentDescription = "Search Movies & TV", tint = Color.White)
            }
        }

        when (val s = state) {
            is HomeUiState.Loading -> LoadingStateBox()
            is HomeUiState.Error -> ErrorStateBox(
                message = s.message,
                onRetry = { viewModel.loadCatalog(forceRefresh = true) },
                onOpenDownloads = onOpenDownloadsTab
            )
            is HomeUiState.Content -> {
                if (s.isRefreshing) {
                    LinearProgressIndicator(
                        modifier = Modifier.fillMaxWidth(),
                        color = ReelRed
                    )
                }

                val catalog = s.catalog
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(bottom = 24.dp),
                    verticalArrangement = Arrangement.spacedBy(18.dp)
                ) {
                    catalog.billboard.firstOrNull()?.let { hero ->
                        item {
                            val heroId = hero.subjectId?.takeIf { it.isNotBlank() } ?: hero.id
                            HeroBillboard(
                                item = hero,
                                onWatchNow = { onOpenDetail(hero.type, heroId) },
                                onOpenDetails = { onOpenDetail(hero.type, heroId) }
                            )
                        }
                    }

                    if (history.isNotEmpty()) {
                        item {
                            SectionHeader(title = "Continue Watching")
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = 16.dp),
                                horizontalArrangement = Arrangement.spacedBy(12.dp)
                            ) {
                                items(history, key = { it.historyKey }) { entry ->
                                    ContinueWatchingCard(
                                        entry = entry,
                                        onClick = {
                                            if (!entry.localUri.isNullOrBlank()) {
                                                onResumeLocal(entry)
                                            } else {
                                                onOpenDetail(entry.mediaType, entry.titleId)
                                            }
                                        }
                                    )
                                }
                            }
                        }
                    }

                    if (catalog.trending.isNotEmpty()) {
                        item {
                            HorizontalTitleSection(
                                title = "Trending Now",
                                items = catalog.trending,
                                onOpenDetail = onOpenDetail
                            )
                        }
                    }

                    if (catalog.topTen.isNotEmpty()) {
                        item {
                            SectionHeader(title = "Top 10 Picks")
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = 16.dp),
                                horizontalArrangement = Arrangement.spacedBy(12.dp)
                            ) {
                                itemsIndexed(catalog.topTen.take(10)) { index, item ->
                                    val routeId = item.subjectId?.takeIf { it.isNotBlank() } ?: item.id
                                    PosterCard(
                                        title = item,
                                        rankBadge = index + 1,
                                        onClick = { onOpenDetail(item.type, routeId) }
                                    )
                                }
                            }
                        }
                    }

                    if (catalog.newReleases.isNotEmpty()) {
                        item {
                            HorizontalTitleSection(
                                title = "New Releases",
                                items = catalog.newReleases,
                                onOpenDetail = onOpenDetail
                            )
                        }
                    }

                    if (catalog.christmas.isNotEmpty()) {
                        item {
                            HorizontalTitleSection(
                                title = "Holiday Cinema",
                                subtitle = "Seasonal features ready for offline vault",
                                items = catalog.christmas,
                                onOpenDetail = onOpenDetail
                            )
                        }
                    }

                    items(catalog.genreRows, key = { it.slug }) { row ->
                        if (row.items.isNotEmpty()) {
                            HorizontalTitleSection(
                                title = row.name,
                                items = row.items,
                                onOpenDetail = onOpenDetail
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun HorizontalTitleSection(
    title: String,
    items: List<TitleDto>,
    onOpenDetail: (type: String, id: String) -> Unit,
    subtitle: String? = null
) {
    Column {
        SectionHeader(title = title, subtitle = subtitle)
        LazyRow(
            contentPadding = PaddingValues(horizontal = 16.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            itemsIndexed(
                items,
                key = { index, item -> "${index}:${item.type}:${item.id}:${item.subjectId ?: ""}" }
            ) { _, item ->
                val routeId = item.subjectId?.takeIf { it.isNotBlank() } ?: item.id
                PosterCard(
                    title = item,
                    onClick = { onOpenDetail(item.type, routeId) }
                )
            }
        }
    }
}

@Composable
private fun ContinueWatchingCard(
    entry: WatchHistoryEntity,
    onClick: () -> Unit
) {
    Surface(
        color = ReelSurfaceElevated,
        shape = RoundedCornerShape(10.dp),
        modifier = Modifier
            .width(196.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onClick)
    ) {
        Column(modifier = Modifier.padding(12.dp)) {
            Text(
                text = entry.title,
                style = MaterialTheme.typography.titleMedium,
                color = Color.White,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            val sub = buildString {
                if (entry.mediaType == "tv" && entry.seasonNumber > 0) {
                    append("S${entry.seasonNumber} E${entry.episodeNumber} • ")
                }
                append(if (!entry.localUri.isNullOrBlank()) "Offline File" else "Stream")
            }
            Text(
                text = sub,
                style = MaterialTheme.typography.labelSmall,
                color = ReelGold
            )
            Spacer(modifier = Modifier.height(8.dp))
            val fraction = if (entry.durationMs > 0L) {
                (entry.positionMs.toFloat() / entry.durationMs.toFloat()).coerceIn(0.02f, 1f)
            } else 0.1f
            LinearProgressIndicator(
                progress = { fraction },
                modifier = Modifier
                    .fillMaxWidth()
                    .height(4.dp)
                    .clip(RoundedCornerShape(2.dp)),
                color = ReelRed,
                trackColor = Color.White.copy(alpha = 0.18f)
            )
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = "${entry.positionMs / 60000L}m watched",
                style = MaterialTheme.typography.labelSmall,
                color = ReelTextMuted
            )
        }
    }
}
