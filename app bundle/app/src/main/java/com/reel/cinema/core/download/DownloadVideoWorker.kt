package com.reel.cinema.core.download

import android.Manifest
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.StatFs
import android.provider.MediaStore
import androidx.core.content.ContextCompat
import androidx.hilt.work.HiltWorker
import androidx.work.CoroutineWorker
import androidx.work.ForegroundInfo
import androidx.work.WorkerParameters
import com.reel.cinema.core.database.DownloadDao
import com.reel.cinema.core.database.DownloadStatus
import com.reel.cinema.core.database.DownloadedMediaEntity
import dagger.assisted.Assisted
import dagger.assisted.AssistedInject
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import kotlin.math.abs

@HiltWorker
class DownloadVideoWorker @AssistedInject constructor(
    @Assisted appContext: Context,
    @Assisted workerParams: WorkerParameters,
    private val downloadDao: DownloadDao,
    private val okHttpClient: OkHttpClient
) : CoroutineWorker(appContext, workerParams) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val downloadId = inputData.getString(KEY_DOWNLOAD_ID) ?: return@withContext Result.failure()
        val entity = downloadDao.getById(downloadId) ?: return@withContext Result.failure()
        val notificationId = abs(downloadId.hashCode()).coerceAtLeast(1001)

        val partialDir = File(applicationContext.filesDir, "partial").apply { mkdirs() }
        val safePartName = downloadId.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val partialFile = File(
            entity.partialFilePath ?: File(partialDir, "$safePartName.part").absolutePath
        )

        val displayTitle = if (entity.mediaType == "tv") {
            "${entity.seriesName} S${entity.seasonNumber.toString().padStart(2, '0')}E${entity.episodeNumber.toString().padStart(2, '0')}"
        } else {
            entity.title
        }

        val initialExistingBytes = if (partialFile.exists()) partialFile.length() else 0L
        downloadDao.upsert(
            entity.copy(
                status = DownloadStatus.DOWNLOADING,
                partialFilePath = partialFile.absolutePath,
                bytesDownloaded = initialExistingBytes,
                errorMessage = null,
                updatedAt = System.currentTimeMillis()
            )
        )

        setForeground(
            createForegroundInfo(
                notificationId = notificationId,
                title = displayTitle,
                downloadedBytes = initialExistingBytes,
                totalBytes = entity.totalBytes,
                speedBps = 0L,
                etaSeconds = -1L
            )
        )

        downloadConcurrencySemaphore.withPermit {
            if (isStopped) {
                downloadDao.updateProgress(
                    downloadId = downloadId,
                    status = DownloadStatus.PAUSED,
                    bytesDownloaded = initialExistingBytes,
                    totalBytes = entity.totalBytes,
                    speedBps = 0L,
                    etaSec = -1L,
                    errorMessage = null
                )
                return@withPermit Result.success()
            }

        try {
            // 1. Storage space safety pre-check
            val availableBytes = getAvailableStorageBytes()
            val minNeeded = (entity.totalBytes.takeIf { it > 0 } ?: 50L * 1024L * 1024L) - initialExistingBytes
            if (availableBytes < minNeeded + 64L * 1024L * 1024L) {
                val msg = "Not enough storage space (${DownloadOrganizer.formatBytes(availableBytes)} free)"
                downloadDao.updateProgress(
                    downloadId = downloadId,
                    status = DownloadStatus.FAILED,
                    bytesDownloaded = initialExistingBytes,
                    totalBytes = entity.totalBytes,
                    speedBps = 0L,
                    etaSec = -1L,
                    errorMessage = msg
                )
                DownloadNotificationHelper.showFailedNotification(applicationContext, notificationId, displayTitle, msg)
                return@withPermit Result.failure()
            }

            // 2. Open HTTP stream (Range resume if partial exists)
            var activeTotalBytes = entity.totalBytes
            val requestBuilder = Request.Builder()
                .url(entity.sourceUrl)
                .header("Accept", "*/*")
                .header("User-Agent", "ReelAndroid/1.0")
            if (entity.signCookie.isNotBlank()) {
                requestBuilder.header("Cookie", entity.signCookie)
            }
            if (initialExistingBytes > 0L) {
                requestBuilder.header("Range", "bytes=$initialExistingBytes-")
            }

            okHttpClient.newCall(requestBuilder.build()).execute().use { response ->
                if (response.code == 416 && initialExistingBytes > 0L) {
                    partialFile.delete()
                    downloadDao.updateProgress(
                        downloadId = downloadId,
                        status = DownloadStatus.QUEUED,
                        bytesDownloaded = 0L,
                        totalBytes = entity.totalBytes,
                        speedBps = 0L,
                        etaSec = -1L,
                        errorMessage = null
                    )
                    return@withPermit Result.retry()
                }
                if (!response.isSuccessful && response.code != 206) {
                    val msg = "Server returned HTTP ${response.code}"
                    downloadDao.updateProgress(
                        downloadId = downloadId,
                        status = DownloadStatus.FAILED,
                        bytesDownloaded = initialExistingBytes,
                        totalBytes = entity.totalBytes,
                        speedBps = 0L,
                        etaSec = -1L,
                        errorMessage = msg
                    )
                    return@withPermit if (response.code in listOf(408, 429, 502, 503, 504)) {
                        Result.retry()
                    } else {
                        DownloadNotificationHelper.showFailedNotification(applicationContext, notificationId, displayTitle, msg)
                        Result.failure()
                    }
                }

                val contentRangeHeader = response.header("Content-Range")
                val contentRangeStart = DownloadOrganizer.parseContentRangeStart(contentRangeHeader)
                val contentRangeTotal = DownloadOrganizer.parseContentRangeTotal(contentRangeHeader)
                val totalMatches = entity.totalBytes <= 0L ||
                    contentRangeTotal == null ||
                    contentRangeTotal == entity.totalBytes

                if (response.code == 206 &&
                    initialExistingBytes > 0L &&
                    ((contentRangeStart != null && contentRangeStart != initialExistingBytes && contentRangeStart != 0L) ||
                        (contentRangeStart == null) ||
                        !totalMatches)
                ) {
                    partialFile.delete()
                    throw IOException(
                        "Range resume mismatch (expected offset $initialExistingBytes, got ${contentRangeStart ?: "unknown"}); restarting cleanly"
                    )
                }

                val isResumed206 = response.code == 206 &&
                    initialExistingBytes > 0L &&
                    contentRangeStart == initialExistingBytes &&
                    totalMatches
                val body = response.body ?: error("Empty download response body")
                val contentType = response.header("Content-Type")
                val safeContentLength = response.header("X-Safe-Content-Length")?.toLongOrNull()?.takeIf { it > 0L }
                val bodyContentLength = body.contentLength().takeIf { it > 0L }
                val fullTotalFromHeaders = contentRangeTotal
                    ?: safeContentLength
                    ?: bodyContentLength?.let { if (isResumed206) initialExistingBytes + it else it }

                val resolvedTotalBytes = fullTotalFromHeaders
                    ?: entity.totalBytes.takeIf { it > 0L }
                    ?: 0L
                activeTotalBytes = resolvedTotalBytes

                if (!isResumed206 && partialFile.exists()) {
                    partialFile.delete()
                }

                var downloadedSoFar = if (isResumed206) initialExistingBytes else 0L
                val headerSample = ByteArray(128)
                var headerSampleLen = 0
                var headerVerified = isResumed206

                body.byteStream().use { input ->
                    FileOutputStream(partialFile, isResumed206).use { output ->
                        val buffer = ByteArray(32 * 1024)
                        var lastUiUpdateMs = System.currentTimeMillis()
                        var bytesSinceLastTick = 0L

                        while (true) {
                            if (isStopped) {
                                val currentEntity = downloadDao.getById(downloadId)
                                val nextStatus = if (currentEntity?.status == DownloadStatus.CANCELLED) {
                                    partialFile.delete()
                                    DownloadStatus.CANCELLED
                                } else {
                                    DownloadStatus.PAUSED
                                }
                                if (nextStatus == DownloadStatus.PAUSED) {
                                    downloadDao.updateProgress(
                                        downloadId = downloadId,
                                        status = DownloadStatus.PAUSED,
                                        bytesDownloaded = downloadedSoFar,
                                        totalBytes = resolvedTotalBytes,
                                        speedBps = 0L,
                                        etaSec = -1L,
                                        errorMessage = null
                                    )
                                }
                                return@withPermit Result.success()
                            }

                            val read = input.read(buffer)
                            if (read == -1) break

                            if (!headerVerified && headerSampleLen < headerSample.size) {
                                val copyLen = minOf(read, headerSample.size - headerSampleLen)
                                System.arraycopy(buffer, 0, headerSample, headerSampleLen, copyLen)
                                headerSampleLen += copyLen
                                if (headerSampleLen >= 16) {
                                    val slice = headerSample.copyOf(headerSampleLen)
                                    if (!DownloadOrganizer.isValidVideoHeader(slice, contentType)) {
                                        partialFile.delete()
                                        error("Source did not return valid video data (received non-media stream)")
                                    }
                                    headerVerified = true
                                }
                            }

                            output.write(buffer, 0, read)
                            downloadedSoFar += read
                            bytesSinceLastTick += read

                            val now = System.currentTimeMillis()
                            val elapsedMs = now - lastUiUpdateMs
                            if (elapsedMs >= 650L) {
                                val speedBps = (bytesSinceLastTick * 1000L) / elapsedMs.coerceAtLeast(1L)
                                val etaSec = if (resolvedTotalBytes > downloadedSoFar && speedBps > 0L) {
                                    (resolvedTotalBytes - downloadedSoFar) / speedBps
                                } else {
                                    -1L
                                }
                                downloadDao.updateProgress(
                                    downloadId = downloadId,
                                    status = DownloadStatus.DOWNLOADING,
                                    bytesDownloaded = downloadedSoFar,
                                    totalBytes = resolvedTotalBytes,
                                    speedBps = speedBps,
                                    etaSec = etaSec,
                                    errorMessage = null
                                )
                                setForegroundAsync(
                                    createForegroundInfo(
                                        notificationId = notificationId,
                                        title = displayTitle,
                                        downloadedBytes = downloadedSoFar,
                                        totalBytes = resolvedTotalBytes,
                                        speedBps = speedBps,
                                        etaSeconds = etaSec
                                    )
                                )
                                lastUiUpdateMs = now
                                bytesSinceLastTick = 0L
                            }
                        }
                        output.flush()
                    }
                }

                // Final integrity verification
                val finalSize = partialFile.length()
                if (finalSize < DownloadOrganizer.MIN_VALID_VIDEO_BYTES) {
                    partialFile.delete()
                    error("Downloaded file too small (${DownloadOrganizer.formatBytes(finalSize)}) — invalid video")
                }

                // Guard against premature stream EOF or oversized spliced files
                if (resolvedTotalBytes > 0L && finalSize < (resolvedTotalBytes - 64L * 1024L)) {
                    val missingBytes = resolvedTotalBytes - finalSize
                    val msg = "Premature stream termination: received ${DownloadOrganizer.formatBytes(finalSize)} of ${DownloadOrganizer.formatBytes(resolvedTotalBytes)} (${DownloadOrganizer.formatBytes(missingBytes)} remaining)"
                    throw IOException(msg)
                }
                if (resolvedTotalBytes > 0L && finalSize > (resolvedTotalBytes + 64L * 1024L)) {
                    partialFile.delete()
                    val msg = "Corrupted file size detected (${DownloadOrganizer.formatBytes(finalSize)} > ${DownloadOrganizer.formatBytes(resolvedTotalBytes)}); restarting cleanly"
                    throw IOException(msg)
                }

                // 3. Export cleanly to device public Movies library (API 24-28 vs API 29+)
                val savedLocation = exportToDeviceMoviesLibrary(entity, partialFile)
                partialFile.delete()

                downloadDao.markCompleted(
                    downloadId = downloadId,
                    contentUri = savedLocation.contentUri,
                    filePath = savedLocation.filePath,
                    finalBytes = finalSize
                )
                DownloadNotificationHelper.showCompletedNotification(
                    context = applicationContext,
                    notificationId = notificationId,
                    title = displayTitle,
                    finalSizeBytes = finalSize
                )
                return@withPermit Result.success()
            }
        } catch (t: Throwable) {
            val existing = if (partialFile.exists()) partialFile.length() else 0L
            val latest = downloadDao.getById(downloadId)
            if (latest?.status == DownloadStatus.PAUSED || latest?.status == DownloadStatus.CANCELLED) {
                if (latest.status == DownloadStatus.CANCELLED) partialFile.delete()
                return@withPermit Result.success()
            }
            val msg = t.message ?: "Network interruption while downloading"
            downloadDao.updateProgress(
                downloadId = downloadId,
                status = DownloadStatus.FAILED,
                bytesDownloaded = existing,
                totalBytes = if (activeTotalBytes > 0L) activeTotalBytes else if (entity.totalBytes > 0L) entity.totalBytes else existing,
                speedBps = 0L,
                etaSec = -1L,
                errorMessage = msg
            )
            DownloadNotificationHelper.showFailedNotification(
                context = applicationContext,
                notificationId = notificationId,
                title = displayTitle,
                error = msg
            )
            return@withPermit Result.retry()
        }
        }
    }

    private fun createForegroundInfo(
        notificationId: Int,
        title: String,
        downloadedBytes: Long,
        totalBytes: Long,
        speedBps: Long,
        etaSeconds: Long
    ): ForegroundInfo {
        val notification = DownloadNotificationHelper.buildProgressNotification(
            context = applicationContext,
            title = title,
            downloadedBytes = downloadedBytes,
            totalBytes = totalBytes,
            speedBps = speedBps,
            etaSeconds = etaSeconds
        )
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ForegroundInfo(
                notificationId,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            )
        } else {
            ForegroundInfo(notificationId, notification)
        }
    }

    private fun getAvailableStorageBytes(): Long {
        return runCatching {
            val stat = StatFs(applicationContext.filesDir.absolutePath)
            stat.availableBytes
        }.getOrDefault(Long.MAX_VALUE)
    }

    private data class SavedVideoLocation(
        val contentUri: String?,
        val filePath: String?
    )

    private fun exportToDeviceMoviesLibrary(
        entity: DownloadedMediaEntity,
        sourcePartFile: File
    ): SavedVideoLocation {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val resolver = applicationContext.contentResolver
            val values = ContentValues().apply {
                put(MediaStore.Video.Media.DISPLAY_NAME, entity.fileName)
                put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
                put(MediaStore.Video.Media.RELATIVE_PATH, entity.relativeFolder)
                put(MediaStore.Video.Media.IS_PENDING, 1)
            }
            val itemUri = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values)
                ?: error("Could not create MediaStore entry")

            try {
                resolver.openOutputStream(itemUri)?.use { out ->
                    FileInputStream(sourcePartFile).use { input ->
                        input.copyTo(out, bufferSize = 64 * 1024)
                    }
                } ?: error("Could not open MediaStore output stream")

                val doneValues = ContentValues().apply {
                    put(MediaStore.Video.Media.IS_PENDING, 0)
                }
                resolver.update(itemUri, doneValues, null, null)
                return SavedVideoLocation(contentUri = itemUri.toString(), filePath = null)
            } catch (err: Throwable) {
                runCatching { resolver.delete(itemUri, null, null) }
                throw err
            }
        }

        // Android 7.0 - 9.0 (API 24 - 28): Write directly to public Movies/Reel/... if permission granted
        val subPath = entity.relativeFolder.removePrefix("Movies/")
        val hasLegacyWritePerm = ContextCompat.checkSelfPermission(
            applicationContext,
            Manifest.permission.WRITE_EXTERNAL_STORAGE
        ) == PackageManager.PERMISSION_GRANTED

        val targetDir = if (hasLegacyWritePerm) {
            @Suppress("DEPRECATION")
            File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES), subPath)
        } else {
            File(applicationContext.getExternalFilesDir(Environment.DIRECTORY_MOVIES), subPath)
        }
        targetDir.mkdirs()

        val destFile = File(targetDir, entity.fileName)
        FileInputStream(sourcePartFile).use { input ->
            FileOutputStream(destFile).use { output ->
                input.copyTo(output, bufferSize = 64 * 1024)
                output.flush()
            }
        }

        MediaScannerConnection.scanFile(
            applicationContext,
            arrayOf(destFile.absolutePath),
            arrayOf("video/mp4"),
            null
        )

        return SavedVideoLocation(
            contentUri = Uri.fromFile(destFile).toString(),
            filePath = destFile.absolutePath
        )
    }

    companion object {
        const val KEY_DOWNLOAD_ID = "download_id"
        private val downloadConcurrencySemaphore = Semaphore(permits = 2)
    }
}
