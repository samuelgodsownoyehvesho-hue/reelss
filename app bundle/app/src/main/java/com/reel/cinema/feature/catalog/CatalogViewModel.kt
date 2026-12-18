package com.reel.cinema.feature.catalog

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.reel.cinema.core.network.TitleDto
import com.reel.cinema.core.repository.ReelRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

data class GenreFilterChip(val slug: String, val label: String)

val MOVIE_GENRE_CHIPS = listOf(
    GenreFilterChip("nollywood", "Nollywood"),
    GenreFilterChip("action", "Action"),
    GenreFilterChip("comedy", "Comedy"),
    GenreFilterChip("sci-fi", "Sci-Fi"),
    GenreFilterChip("horror", "Horror"),
    GenreFilterChip("drama", "Drama"),
    GenreFilterChip("animation", "Animation")
)

val NOLLYWOOD_SORT_CHIPS = listOf(
    GenreFilterChip("Hottest", "Hottest"),
    GenreFilterChip("Latest", "Latest"),
    GenreFilterChip("ForYou", "Yoruba & Classics")
)

sealed class CatalogUiState {
    data object Loading : CatalogUiState()
    data class Content(
        val items: List<TitleDto>,
        val activeGenre: String,
        val activeSort: String = "Hottest",
        val page: Int = 1,
        val hasMore: Boolean = false,
        val totalCount: Int = 0,
        val isLoadingMore: Boolean = false
    ) : CatalogUiState()
    data class Error(val message: String) : CatalogUiState()
}

@HiltViewModel
class CatalogViewModel @Inject constructor(
    private val repository: ReelRepository
) : ViewModel() {

    private val _uiState = MutableStateFlow<CatalogUiState>(CatalogUiState.Loading)
    val uiState: StateFlow<CatalogUiState> = _uiState.asStateFlow()

    fun load(
        genreSlug: String,
        forceRefresh: Boolean = false,
        sort: String = "Hottest"
    ) {
        viewModelScope.launch {
            _uiState.value = CatalogUiState.Loading
            val activeSort = if (genreSlug == "nollywood") sort else null
            repository.fetchGenreCatalog(
                genreSlug = genreSlug,
                forceRefresh = forceRefresh,
                page = 1,
                sort = activeSort
            )
                .onSuccess { res ->
                    _uiState.value = CatalogUiState.Content(
                        items = res.items,
                        activeGenre = genreSlug,
                        activeSort = sort,
                        page = res.page.coerceAtLeast(1),
                        hasMore = res.hasMore,
                        totalCount = res.totalCount,
                        isLoadingMore = false
                    )
                }
                .onFailure { err ->
                    _uiState.value = CatalogUiState.Error(
                        err.localizedMessage ?: "Failed to load titles"
                    )
                }
        }
    }

    fun loadMore() {
        val current = _uiState.value as? CatalogUiState.Content ?: return
        if (current.isLoadingMore || !current.hasMore) return

        val nextPage = current.page + 1
        _uiState.value = current.copy(isLoadingMore = true)

        viewModelScope.launch {
            val activeSort = if (current.activeGenre == "nollywood") current.activeSort else null
            repository.fetchGenreCatalog(
                genreSlug = current.activeGenre,
                forceRefresh = false,
                page = nextPage,
                sort = activeSort
            )
                .onSuccess { res ->
                    val existingKeys = current.items.map {
                        "${it.type}:${it.subjectId ?: it.id}"
                    }.toHashSet()
                    val merged = current.items.toMutableList()
                    for (item in res.items) {
                        val key = "${item.type}:${item.subjectId ?: item.id}"
                        if (existingKeys.add(key)) {
                            merged.add(item)
                        }
                    }
                    _uiState.value = current.copy(
                        items = merged,
                        page = nextPage,
                        hasMore = res.hasMore && res.items.isNotEmpty(),
                        totalCount = res.totalCount.coerceAtLeast(merged.size),
                        isLoadingMore = false
                    )
                }
                .onFailure {
                    _uiState.value = current.copy(isLoadingMore = false)
                }
        }
    }
}
