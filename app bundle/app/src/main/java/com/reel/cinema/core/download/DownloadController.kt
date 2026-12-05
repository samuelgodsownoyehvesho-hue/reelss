package com.reel.cinema.core.download

import android.content.Context
import android.net.Uri
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.workDataOf
import com.reel.cinema.core.database.DownloadDao
import com.reel.cinema.core.database.DownloadStatus
import com.reel.cinema.core.database.DownloadedMediaEntity
import com.reel.cinema.core.datastore.AppPreferences
import com.reel.cinema.core.network.MovieboxLinkDto
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.first
import java.io.File
import java.util.UUID
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

sealed class EnqueueOutcome {
    data class Started(val downloadId: String) : EnqueueOutcome()
    data class AlreadyDownloaded(val entity: DownloadedMediaEntity) : EnqueueOutcome()
    data class AlreadyInQueue(val entity: DownloadedMediaEntity) : EnqueueOutcome()
}

@Singleton
class DownloadController @Inject constructor(
    @ApplicationContext private val context: Context,
    private val downloadDao: DownloadDao,
    private val workManager: WorkManager,
    private val appPreferences: AppPreferences
) {
    suspend fun enqueueDownload(
        mediaType: String,
        titleId: String,
        title: String,
        seriesName: String,
        year: String,
        posterUrl: String?,
        backdropUrl: String?,
        seasonNumber: Int,
        episodeNumber: Int,
        episodeName: String,
        link: MovieboxLinkDto,
        useDataSaver: Boolean
    ): EnqueueOutcome {
        val mediaKey = DownloadOrganizer.buildMediaKey(mediaType, titleId, seasonNumber, episodeNumber)
        val existing = downloadDao.getByMediaKey(mediaKey)
        if (existing != null) {
            when (existing.status) {
                DownloadStatus.COMPLETED -> return EnqueueOutcome.AlreadyDownloaded(existing)
                DownloadStatus.QUEUED, DownloadStatus.DOWNLOADING -> return EnqueueOutcome.AlreadyInQueue(existing)
                DownloadStatus.PAUSED, DownloadStatus.FAILED -> {
                    resumeOrRetry(existing.downloadId)
                    return EnqueueOutcome.Started(existing.downloadId)
                }
            }
        }

        val settings = appPreferences.settingsFlow.first()
        val qualityLabel = if (useDataSaver) "360p DataSaver" else link.quality
        val downloadId = "${mediaKey}:${if (useDataSaver) "ds" else link.quality}"
        val relativeFolder = DownloadOrganizer.buildRelativeFolder(mediaType, seriesName, seasonNumber)
        val fileName = DownloadOrganizer.buildVideoFileName(
            mediaType = mediaType,
            title = title,
            seriesName = seriesName,
            seasonNumber = seasonNumber,
            episodeNumber = episodeNumber,
            qualityLabel = qualityLabel,
            isDataSaver = useDataSaver
        )

        val base = settings.backendBaseUrl.trimEnd('/')
        val resolvedSourceUrl = if (useDataSaver) {
            DownloadOrganizer.buildDataSaverEndpointUrl(
                baseUrl = base,
                mediaType = mediaType,
                titleId = titleId,
                title = seriesName.ifBlank { title },
                year = year,
                season = seasonNumber,
                episode = episodeNumber,
                directSourceUrl = link.url.takeIf { it.isNotBlank() },
                signCookie = link.signCookie.takeIf { it.isNotBlank() }
            )
        } else {
            val rawPath = link.downloadUrl.ifBlank { link.url }
            when {
                rawPath.startsWith("http://") || rawPath.startsWith("https://") -> rawPath
                rawPath.startsWith("/") -> "$base$rawPath"
                else -> "$base/$rawPath"
            }
        }

        val workId = UUID.randomUUID()
        val entity = DownloadedMediaEntity(
            downloadId = downloadId,
            mediaKey = mediaKey,
            titleId = titleId,
            mediaType = mediaType,
            seriesName = seriesName.ifBlank { title },
            title = title,
            year = year,
            posterUrl = posterUrl,
            backdropUrl = backdropUrl,
            seasonNumber = if (mediaType == "tv") seasonNumber.coerceAtLeast(1) else 0,
            episodeNumber = if (mediaType == "tv") episodeNumber.coerceAtLeast(1) else 0,
            episodeName = episodeName,
            qualityLabel = qualityLabel,
            codec = link.codec,
            isDataSaver = useDataSaver,
            sourceUrl = resolvedSourceUrl,
            signCookie = if (useDataSaver) "" else link.signCookie,
            fileName = fileName,
            relativeFolder = relativeFolder,
            status = DownloadStatus.QUEUED,
            totalBytes = if (useDataSaver) 0L else link.size.coerceAtLeast(0L),
            workRequestId = workId.toString()
        )
        downloadDao.upsert(entity)
        enqueueWorker(downloadId, settings.wifiOnlyDownloads)
        return EnqueueOutcome.Started(downloadId)
    }

    suspend fun pauseDownload(downloadId: String) {
        val entity = downloadDao.getById(downloadId) ?: return
        downloadDao.upsert(entity.copy(status = DownloadStatus.PAUSED, updatedAt = System.currentTimeMillis()))
        workManager.cancelUniqueWork(uniqueWorkName(downloadId))
    }

    suspend fun resumeOrRetry(downloadId: String) {
        val entity = downloadDao.getById(downloadId) ?: return
        val settings = appPreferences.settingsFlow.first()
        downloadDao.upsert(
            entity.copy(
                status = DownloadStatus.QUEUED,
                errorMessage = null,
                updatedAt = System.currentTimeMillis()
            )
        )
        enqueueWorker(downloadId, settings.wifiOnlyDownloads)
    }

    suspend fun deleteDownload(downloadId: String) {
        val entity = downloadDao.getById(downloadId) ?: return
        downloadDao.upsert(entity.copy(status = DownloadStatus.CANCELLED))
        workManager.cancelUniqueWork(uniqueWorkName(downloadId))
        removePhysicalFiles(entity)
        downloadDao.deleteById(downloadId)
    }

    suspend fun deleteSeason(seriesName: String, seasonNumber: Int) {
        val episodes = downloadDao.getBySeriesSeason(seriesName, seasonNumber)
        episodes.forEach { ep ->
            workManager.cancelUniqueWork(uniqueWorkName(ep.downloadId))
            removePhysicalFiles(ep)
        }
        downloadDao.deleteSeason(seriesName, seasonNumber)
    }

    private suspend fun enqueueWorker(downloadId: String, wifiOnly: Boolean) {
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(if (wifiOnly) NetworkType.UNMETERED else NetworkType.CONNECTED)
            .setRequiresStorageNotLow(true)
            .build()

        val request = OneTimeWorkRequestBuilder<DownloadVideoWorker>()
            .setConstraints(constraints)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
            .setInputData(workDataOf(DownloadVideoWorker.KEY_DOWNLOAD_ID to downloadId))
            .build()

        workManager.enqueueUniqueWork(
            uniqueWorkName(downloadId),
            ExistingWorkPolicy.REPLACE,
            request
        )
    }

    private fun removePhysicalFiles(entity: DownloadedMediaEntity) {
        entity.partialFilePath?.let { path ->
            runCatching { File(path).delete() }
        }
        entity.localFilePath?.let { path ->
            runCatching { File(path).delete() }
        }
        entity.localContentUri?.let { uriStr ->
            runCatching {
                val uri = Uri.parse(uriStr)
                if (uri.scheme == "content") {
                    context.contentResolver.delete(uri, null, null)
                } else if (uri.scheme == "file" && uri.path != null) {
                    File(uri.path!!).delete()
                }
            }
        }
    }

    private fun uniqueWorkName(downloadId: String): String = "reel_dl_$downloadId"
}
