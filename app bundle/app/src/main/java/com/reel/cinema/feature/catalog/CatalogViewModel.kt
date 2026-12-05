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
    GenreFilterChip("action", "Action"),
    GenreFilterChip("comedy", "Comedy"),
    GenreFilterChip("sci-fi", "Sci-Fi"),
    GenreFilterChip("horror", "Horror"),
    GenreFilterChip("drama", "Drama"),
    GenreFilterChip("animation", "Animation")
)

sealed class CatalogUiState {
    data object Loading : CatalogUiState()
    data class Content(val items: List<TitleDto>, val activeGenre: String) : CatalogUiState()
    data class Error(val message: String) : CatalogUiState()
}

@HiltViewModel
class CatalogViewModel @Inject constructor(
    private val repository: ReelRepository
) : ViewModel() {

    private val _uiState = MutableStateFlow<CatalogUiState>(CatalogUiState.Loading)
    val uiState: StateFlow<CatalogUiState> = _uiState.asStateFlow()

    fun load(genreSlug: String, forceRefresh: Boolean = false) {
        viewModelScope.launch {
            _uiState.value = CatalogUiState.Loading
            repository.fetchGenreCatalog(genreSlug, forceRefresh)
                .onSuccess { res ->
                    _uiState.value = CatalogUiState.Content(
                        items = res.items,
                        activeGenre = genreSlug
                    )
                }
                .onFailure { err ->
                    _uiState.value = CatalogUiState.Error(
                        err.localizedMessage ?: "Failed to load titles"
                    )
                }
        }
    }
}
