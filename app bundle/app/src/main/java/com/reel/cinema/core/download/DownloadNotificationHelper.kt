package com.reel.cinema.core.download

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import com.reel.cinema.MainActivity
import com.reel.cinema.ReelApplication

object DownloadNotificationHelper {

    fun buildProgressNotification(
        context: Context,
        title: String,
        downloadedBytes: Long,
        totalBytes: Long,
        speedBps: Long,
        etaSeconds: Long
    ): Notification {
        ReelApplication.ensureDownloadNotificationChannel(context)
        val openIntent = PendingIntent.getActivity(
            context,
            0,
            Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra(MainActivity.EXTRA_START_TAB, "downloads")
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val percent = if (totalBytes > 0L) {
            ((downloadedBytes * 100L) / totalBytes).toInt().coerceIn(0, 100)
        } else {
            0
        }

        val sizeText = if (totalBytes > 0L) {
            "${DownloadOrganizer.formatBytes(downloadedBytes)} / ${DownloadOrganizer.formatBytes(totalBytes)}"
        } else {
            DownloadOrganizer.formatBytes(downloadedBytes)
        }
        val speedText = if (speedBps > 0L) " • ${DownloadOrganizer.formatSpeed(speedBps)}" else ""
        val etaText = if (etaSeconds > 0L) " • ${DownloadOrganizer.formatEta(etaSeconds)}" else ""

        return NotificationCompat.Builder(context, ReelApplication.DOWNLOAD_CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(title)
            .setContentText("$sizeText$speedText$etaText")
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setProgress(100, percent, totalBytes <= 0L)
            .setContentIntent(openIntent)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }

    fun showCompletedNotification(
        context: Context,
        notificationId: Int,
        title: String,
        finalSizeBytes: Long
    ) {
        ReelApplication.ensureDownloadNotificationChannel(context)
        val openIntent = PendingIntent.getActivity(
            context,
            notificationId,
            Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra(MainActivity.EXTRA_START_TAB, "downloads")
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(context, ReelApplication.DOWNLOAD_CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle("Saved to Movies/Reel: $title")
            .setContentText("Offline ready (${DownloadOrganizer.formatBytes(finalSizeBytes)})")
            .setAutoCancel(true)
            .setContentIntent(openIntent)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()

        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        runCatching { manager.notify(notificationId + 5000, notification) }
    }

    fun showFailedNotification(
        context: Context,
        notificationId: Int,
        title: String,
        error: String
    ) {
        ReelApplication.ensureDownloadNotificationChannel(context)
        val notification = NotificationCompat.Builder(context, ReelApplication.DOWNLOAD_CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_notify_error)
            .setContentTitle("Download paused/failed: $title")
            .setContentText(error)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()

        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        runCatching { manager.notify(notificationId + 5000, notification) }
    }
}
