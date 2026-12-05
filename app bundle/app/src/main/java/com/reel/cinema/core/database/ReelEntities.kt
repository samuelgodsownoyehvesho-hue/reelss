package com.reel.cinema.core.database

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

object DownloadStatus {
    const val QUEUED = "QUEUED"
    const val DOWNLOADING = "DOWNLOADING"
    const val PAUSED = "PAUSED"
    const val COMPLETED = "COMPLETED"
    const val FAILED = "FAILED"
    const val CANCELLED = "CANCELLED"
}

@Entity(
    tableName = "downloads",
    indices = [
        Index(value = ["mediaKey"]),
        Index(value = ["mediaType", "seriesName", "seasonNumber", "episodeNumber"]),
        Index(value = ["status"])
    ]
)
data class DownloadedMediaEntity(
    @PrimaryKey
    val downloadId: String,
    val mediaKey: String,
    val titleId: String,
    val mediaType: String, // "movie" or "tv"
    val seriesName: String,
    val title: String,
    val year: String = "",
    val posterUrl: String? = null,
    val backdropUrl: String? = null,
    val seasonNumber: Int = 0,
    val episodeNumber: Int = 0,
    val episodeName: String = "",
    val qualityLabel: String = "HD",
    val codec: String = "H264",
    val isDataSaver: Boolean = false,
    val sourceUrl: String,
    val signCookie: String = "",
    val fileName: String,
    val relativeFolder: String,
    val localContentUri: String? = null,
    val localFilePath: String? = null,
    val partialFilePath: String? = null,
    val status: String = DownloadStatus.QUEUED,
    val bytesDownloaded: Long = 0L,
    val totalBytes: Long = 0L,
    val speedBytesPerSec: Long = 0L,
    val etaSeconds: Long = -1L,
    val errorMessage: String? = null,
    val workRequestId: String? = null,
    val createdAt: Long = System.currentTimeMillis(),
    val updatedAt: Long = System.currentTimeMillis()
)

@Entity(tableName = "watch_history")
data class WatchHistoryEntity(
    @PrimaryKey
    val historyKey: String, // "movie:{id}" or "tv:{id}:S{se}E{ep}" or "local:{downloadId}"
    val titleId: String,
    val mediaType: String,
    val title: String,
    val posterUrl: String? = null,
    val seasonNumber: Int = 0,
    val episodeNumber: Int = 0,
    val positionMs: Long = 0L,
    val durationMs: Long = 0L,
    val localUri: String? = null,
    val updatedAt: Long = System.currentTimeMillis()
)

@Entity(tableName = "cached_catalog")
data class CachedCatalogEntity(
    @PrimaryKey
    val cacheKey: String, // "home", "movies", "tv", "genre:{slug}"
    val jsonPayload: String,
    val updatedAt: Long = System.currentTimeMillis()
)
