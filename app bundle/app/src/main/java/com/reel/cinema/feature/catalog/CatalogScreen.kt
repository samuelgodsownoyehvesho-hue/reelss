package com.reel.cinema.feature.catalog

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import com.reel.cinema.ui.components.ErrorStateBox
import com.reel.cinema.ui.components.LoadingStateBox
import com.reel.cinema.ui.components.PosterCard
import com.reel.cinema.ui.theme.ReelBlack
import com.reel.cinema.ui.theme.ReelRed
import com.reel.cinema.ui.theme.ReelSurfaceElevated

@Composable
fun CatalogScreen(
    isTvSeriesMode: Boolean,
    onOpenSearch: () -> Unit,
    onOpenDetail: (type: String, id: String) -> Unit,
    onOpenDownloadsTab: () -> Unit,
    viewModel: CatalogViewModel = hiltViewModel()
) {
    var selectedGenre by remember(isTvSeriesMode) {
        mutableStateOf(if (isTvSeriesMode) "tv" else "nollywood")
    }
    var selectedSort by remember { mutableStateOf("Hottest") }
    val state by viewModel.uiState.collectAsState()

    LaunchedEffect(selectedGenre, selectedSort) {
        viewModel.load(selectedGenre, sort = selectedSort)
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(ReelBlack)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .statusBarsPadding()
                .padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = if (isTvSeriesMode) "TV Series" else "Movies",
                style = MaterialTheme.typography.headlineSmall,
                fontWeight = FontWeight.Bold,
                color = Color.White
            )
            Spacer(modifier = Modifier.weight(1f))
            IconButton(onClick = onOpenSearch) {
                Icon(Icons.Default.Search, contentDescription = "Search", tint = Color.White)
            }
        }

        if (!isTvSeriesMode) {
            LazyRow(
                contentPadding = PaddingValues(horizontal = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                items(MOVIE_GENRE_CHIPS) { chip ->
                    val active = selectedGenre == chip.slug
                    FilterChip(
                        selected = active,
                        onClick = { selectedGenre = chip.slug },
                        label = { Text(chip.label) },
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = ReelRed,
                            selectedLabelColor = Color.White,
                            containerColor = ReelSurfaceElevated,
                            labelColor = Color.LightGray
                        )
                    )
                }
            }

            if (selectedGenre == "nollywood") {
                LazyRow(
                    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 4.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    items(NOLLYWOOD_SORT_CHIPS) { sortChip ->
                        val active = selectedSort == sortChip.slug
                        FilterChip(
                            selected = active,
                            onClick = { selectedSort = sortChip.slug },
                            label = { Text(sortChip.label) },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = Color.White,
                                selectedLabelColor = Color.Black,
                                containerColor = ReelSurfaceElevated,
                                labelColor = Color.LightGray
                            )
                        )
                    }
                }
            }
        }

        when (val s = state) {
            is CatalogUiState.Loading -> LoadingStateBox()
            is CatalogUiState.Error -> ErrorStateBox(
                message = s.message,
                onRetry = { viewModel.load(selectedGenre, forceRefresh = true, sort = selectedSort) },
                onOpenDownloads = onOpenDownloadsTab
            )
            is CatalogUiState.Content -> {
                LazyVerticalGrid(
                    columns = GridCells.Adaptive(minSize = 112.dp),
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.fillMaxSize()
                ) {
                    itemsIndexed(
                        s.items,
                        key = { index, item -> "${index}:${item.type}:${item.id}:${item.subjectId ?: ""}" }
                    ) { _, item ->
                        val effectiveType = if (isTvSeriesMode) "tv" else item.type
                        val routeId = item.subjectId?.takeIf { it.isNotBlank() } ?: item.id
                        PosterCard(
                            title = item.copy(type = effectiveType),
                            onClick = { onOpenDetail(effectiveType, routeId) },
                            modifier = Modifier.fillMaxWidth()
                        )
                    }

                    if (s.hasMore) {
                        item(span = { GridItemSpan(maxLineSpan) }) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(vertical = 12.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                Button(
                                    onClick = { viewModel.loadMore() },
                                    enabled = !s.isLoadingMore,
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = ReelRed,
                                        contentColor = Color.White
                                    )
                                ) {
                                    if (s.isLoadingMore) {
                                        CircularProgressIndicator(
                                            modifier = Modifier.size(16.dp),
                                            color = Color.White,
                                            strokeWidth = 2.dp
                                        )
                                        Spacer(modifier = Modifier.width(8.dp))
                                        Text("Loading Page ${s.page + 1}...")
                                    } else {
                                        Text("Load More (Page ${s.page + 1})")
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
