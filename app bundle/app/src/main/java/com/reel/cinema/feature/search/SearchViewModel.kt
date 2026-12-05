package com.reel.cinema.feature.search

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.reel.cinema.core.network.SearchResultDto
import com.reel.cinema.core.repository.ReelRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

data class SearchUiState(
    val query: String = "",
    val isLoading: Boolean = false,
    val results: List<SearchResultDto> = emptyList(),
    val error: String? = null
)

@HiltViewModel
class SearchViewModel @Inject constructor(
    private val repository: ReelRepository
) : ViewModel() {

    private val _uiState = MutableStateFlow(SearchUiState())
    val uiState: StateFlow<SearchUiState> = _uiState.asStateFlow()

    private var searchJob: Job? = null

    fun onQueryChange(newQuery: String) {
        _uiState.value = _uiState.value.copy(query = newQuery, error = null)
        searchJob?.cancel()
        if (newQuery.trim().length < 2) {
            _uiState.value = _uiState.value.copy(isLoading = false, results = emptyList())
            return
        }
        searchJob = viewModelScope.launch {
            delay(380)
            executeSearch(newQuery.trim())
        }
    }

    fun submitSearch() {
        val q = _uiState.value.query.trim()
        if (q.isEmpty()) return
        searchJob?.cancel()
        viewModelScope.launch { executeSearch(q) }
    }

    private suspend fun executeSearch(query: String) {
        _uiState.value = _uiState.value.copy(isLoading = true, error = null)
        repository.search(query)
            .onSuccess { list ->
                _uiState.value = _uiState.value.copy(isLoading = false, results = list)
            }
            .onFailure { err ->
                _uiState.value = _uiState.value.copy(
                    isLoading = false,
                    error = err.localizedMessage ?: "Search failed"
                )
            }
    }
}
