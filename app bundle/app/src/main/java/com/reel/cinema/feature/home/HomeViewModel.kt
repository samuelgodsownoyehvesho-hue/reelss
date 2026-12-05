package com.reel.cinema.feature.home

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.reel.cinema.core.database.WatchHistoryEntity
import com.reel.cinema.core.network.HomeCatalogResponse
import com.reel.cinema.core.repository.ReelRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

sealed class HomeUiState {
    data object Loading : HomeUiState()
    data class Content(val catalog: HomeCatalogResponse, val isRefreshing: Boolean = false) : HomeUiState()
    data class Error(val message: String) : HomeUiState()
}

@HiltViewModel
class HomeViewModel @Inject constructor(
    private val repository: ReelRepository
) : ViewModel() {

    private val _uiState = MutableStateFlow<HomeUiState>(HomeUiState.Loading)
    val uiState: StateFlow<HomeUiState> = _uiState.asStateFlow()

    val continueWatching: StateFlow<List<WatchHistoryEntity>> = repository
        .observeLocalWatchHistory()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    init {
        loadCatalog(forceRefresh = false)
    }

    fun loadCatalog(forceRefresh: Boolean = false) {
        viewModelScope.launch {
            val current = _uiState.value
            if (current is HomeUiState.Content && forceRefresh) {
                _uiState.value = current.copy(isRefreshing = true)
            } else {
                _uiState.value = HomeUiState.Loading
            }

            repository.fetchHomeCatalog(forceRefresh)
                .onSuccess { catalog ->
                    _uiState.value = HomeUiState.Content(catalog = catalog, isRefreshing = false)
                }
                .onFailure { err ->
                    _uiState.value = HomeUiState.Error(
                        err.localizedMessage ?: "Unable to connect to Reel backend. You can still watch offline downloads."
                    )
                }
        }
    }
}
