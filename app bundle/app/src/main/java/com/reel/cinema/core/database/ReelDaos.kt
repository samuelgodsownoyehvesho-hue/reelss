package com.reel.cinema.core.database

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import kotlinx.coroutines.flow.Flow

@Dao
interface DownloadDao {

    @Query("SELECT * FROM downloads ORDER BY updatedAt DESC")
    fun observeAllDownloads(): Flow<List<DownloadedMediaEntity>>

    @Query(
        """
        SELECT * FROM downloads
        WHERE status = 'COMPLETED' AND mediaType = 'movie'
        ORDER BY updatedAt DESC
        """
    )
    fun observeCompletedMovies(): Flow<List<DownloadedMediaEntity>>

    @Query(
        """
        SELECT * FROM downloads
        WHERE status = 'COMPLETED' AND mediaType = 'tv'
        ORDER BY seriesName COLLATE NOCASE ASC, seasonNumber ASC, episodeNumber ASC
        """
    )
    fun observeCompletedEpisodes(): Flow<List<DownloadedMediaEntity>>

    @Query(
        """
        SELECT * FROM downloads
        WHERE status IN ('QUEUED', 'DOWNLOADING', 'PAUSED', 'FAILED')
        ORDER BY updatedAt DESC
        """
    )
    fun observeQueueAndFailed(): Flow<List<DownloadedMediaEntity>>

    @Query("SELECT * FROM downloads WHERE downloadId = :downloadId LIMIT 1")
    suspend fun getById(downloadId: String): DownloadedMediaEntity?

    @Query("SELECT * FROM downloads WHERE mediaKey = :mediaKey LIMIT 1")
    suspend fun getByMediaKey(mediaKey: String): DownloadedMediaEntity?

    @Query("SELECT * FROM downloads WHERE mediaKey = :mediaKey AND status = 'COMPLETED' LIMIT 1")
    fun observeCompletedByMediaKey(mediaKey: String): Flow<DownloadedMediaEntity?>

    @Query(
        """
        SELECT * FROM downloads
        WHERE mediaType = 'tv' AND seriesName = :seriesName AND seasonNumber = :seasonNumber
        ORDER BY episodeNumber ASC
        """
    )
    suspend fun getBySeriesSeason(seriesName: String, seasonNumber: Int): List<DownloadedMediaEntity>

    @Query(
        """
        SELECT * FROM downloads
        WHERE mediaType = 'tv'
          AND seriesName = :seriesName COLLATE NOCASE
          AND seasonNumber = :seasonNumber
          AND episodeNumber = :episodeNumber
        ORDER BY updatedAt DESC
        """
    )
    suspend fun getBySeriesEpisode(
        seriesName: String,
        seasonNumber: Int,
        episodeNumber: Int
    ): List<DownloadedMediaEntity>

    @Query("SELECT COALESCE(SUM(bytesDownloaded), 0) FROM downloads WHERE status = 'COMPLETED'")
    fun observeTotalDownloadedBytes(): Flow<Long>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(item: DownloadedMediaEntity)

    @Query(
        """
        UPDATE downloads
        SET status = :status,
            bytesDownloaded = :bytesDownloaded,
            totalBytes = :totalBytes,
            speedBytesPerSec = :speedBps,
            etaSeconds = :etaSec,
            errorMessage = :errorMessage,
            updatedAt = :updatedAt
        WHERE downloadId = :downloadId
        """
    )
    suspend fun updateProgress(
        downloadId: String,
        status: String,
        bytesDownloaded: Long,
        totalBytes: Long,
        speedBps: Long,
        etaSec: Long,
        errorMessage: String?,
        updatedAt: Long = System.currentTimeMillis()
    )

    @Query(
        """
        UPDATE downloads
        SET status = 'COMPLETED',
            localContentUri = :contentUri,
            localFilePath = :filePath,
            partialFilePath = NULL,
            bytesDownloaded = :finalBytes,
            totalBytes = :finalBytes,
            speedBytesPerSec = 0,
            etaSeconds = 0,
            errorMessage = NULL,
            updatedAt = :updatedAt
        WHERE downloadId = :downloadId
        """
    )
    suspend fun markCompleted(
        downloadId: String,
        contentUri: String?,
        filePath: String?,
        finalBytes: Long,
        updatedAt: Long = System.currentTimeMillis()
    )

    @Query("DELETE FROM downloads WHERE downloadId = :downloadId")
    suspend fun deleteById(downloadId: String)

    @Query("DELETE FROM downloads WHERE mediaType = 'tv' AND seriesName = :seriesName AND seasonNumber = :seasonNumber")
    suspend fun deleteSeason(seriesName: String, seasonNumber: Int)
}

@Dao
interface WatchHistoryDao {

    @Query("SELECT * FROM watch_history ORDER BY updatedAt DESC LIMIT 30")
    fun observeRecentHistory(): Flow<List<WatchHistoryEntity>>

    @Query("SELECT * FROM watch_history WHERE historyKey = :historyKey LIMIT 1")
    suspend fun getByKey(historyKey: String): WatchHistoryEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(entry: WatchHistoryEntity)
}

@Dao
interface CachedCatalogDao {

    @Query("SELECT * FROM cached_catalog WHERE cacheKey = :cacheKey LIMIT 1")
    suspend fun getByKey(cacheKey: String): CachedCatalogEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(entry: CachedCatalogEntity)
}
