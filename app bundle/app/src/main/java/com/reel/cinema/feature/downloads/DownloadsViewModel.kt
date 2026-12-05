package com.reel.cinema.feature.downloads

import android.app.Application
import android.os.StatFs
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.reel.cinema.core.database.DownloadDao
import com.reel.cinema.core.database.DownloadedMediaEntity
import com.reel.cinema.core.download.DownloadController
import com.reel.cinema.core.download.DownloadOrganizer
import com.reel.cinema.core.download.SeriesDownloadGroup
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

enum class DownloadsFilterTab(val label: String) {
    ALL("All"),
    SERIES("TV Series"),
    MOVIES("Movies"),
    QUEUE("Active / Queue")
}

data class DownloadsUiState(
    val searchQuery: String = "",
    val activeTab: DownloadsFilterTab = DownloadsFilterTab.ALL,
    val queueItems: List<DownloadedMediaEntity> = emptyList(),
    val completedMovies: List<DownloadedMediaEntity> = emptyList(),
    val organizedSeries: List<SeriesDownloadGroup> = emptyList(),
    val totalUsedBytes: Long = 0L,
    val freeStorageBytes: Long = 0L
)

@HiltViewModel
class DownloadsViewModel @Inject constructor(
    private val application: Application,
    downloadDao: DownloadDao,
    private val downloadController: DownloadController
) : ViewModel() {

    private val searchQuery = MutableStateFlow("")
    private val activeTab = MutableStateFlow(DownloadsFilterTab.ALL)

    private val filterFlow = combine(searchQuery, activeTab) { q, tab -> q to tab }
    private val dbFlow = combine(
        downloadDao.observeQueueAndFailed(),
        downloadDao.observeCompletedMovies(),
        downloadDao.observeCompletedEpisodes(),
        downloadDao.observeTotalDownloadedBytes()
    ) { queue, movies, episodes, totalBytes ->
        DbSnapshot(queue, movies, episodes, totalBytes)
    }

    val uiState: StateFlow<DownloadsUiState> = combine(filterFlow, dbFlow) { (rawQuery, tab), db ->
        val query = rawQuery.trim().lowercase()
        val filteredQueue = if (query.isEmpty()) db.queue else db.queue.filter {
            it.title.lowercase().contains(query) || it.seriesName.lowercase().contains(query)
        }
        val filteredMovies = if (query.isEmpty()) db.movies else db.movies.filter {
            it.title.lowercase().contains(query) || it.fileName.lowercase().contains(query)
        }
        val filteredEpisodes = if (query.isEmpty()) db.episodes else db.episodes.filter {
            it.seriesName.lowercase().contains(query) ||
                it.episodeName.lowercase().contains(query) ||
                it.fileName.lowercase().contains(query)
        }

        DownloadsUiState(
            searchQuery = rawQuery,
            activeTab = tab,
            queueItems = filteredQueue,
            completedMovies = filteredMovies,
            organizedSeries = DownloadOrganizer.groupEpisodesBySeriesAndSeason(filteredEpisodes),
            totalUsedBytes = db.totalBytes,
            freeStorageBytes = readFreeStorageBytes()
        )
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), DownloadsUiState())

    private data class DbSnapshot(
        val queue: List<DownloadedMediaEntity>,
        val movies: List<DownloadedMediaEntity>,
        val episodes: List<DownloadedMediaEntity>,
        val totalBytes: Long
    )

    fun setSearchQuery(q: String) {
        searchQuery.value = q
    }

    fun setActiveTab(tab: DownloadsFilterTab) {
        activeTab.value = tab
    }

    fun pauseDownload(downloadId: String) {
        viewModelScope.launch { downloadController.pauseDownload(downloadId) }
    }

    fun resumeOrRetry(downloadId: String) {
        viewModelScope.launch { downloadController.resumeOrRetry(downloadId) }
    }

    fun deleteDownload(downloadId: String) {
        viewModelScope.launch { downloadController.deleteDownload(downloadId) }
    }

    fun deleteSeason(seriesName: String, seasonNumber: Int) {
        viewModelScope.launch { downloadController.deleteSeason(seriesName, seasonNumber) }
    }

    private fun readFreeStorageBytes(): Long {
        return runCatching {
            StatFs(application.filesDir.absolutePath).availableBytes
        }.getOrDefault(0L)
    }
}
