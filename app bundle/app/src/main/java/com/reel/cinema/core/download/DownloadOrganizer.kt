package com.reel.cinema.core.download

import com.reel.cinema.core.database.DownloadedMediaEntity
import java.net.URLEncoder
import java.util.Locale

data class SeasonDownloadGroup(
    val seriesName: String,
    val seasonNumber: Int,
    val episodes: List<DownloadedMediaEntity>,
    val totalBytes: Long
)

data class SeriesDownloadGroup(
    val seriesName: String,
    val posterUrl: String?,
    val seasons: List<SeasonDownloadGroup>,
    val totalEpisodes: Int,
    val totalBytes: Long
)

object DownloadOrganizer {

    const val MIN_VALID_VIDEO_BYTES = 64L * 1024L // 64 KB
    const val STRICT_DATA_SAVER_MAX_BYTES = 199_000_000L

    fun sanitizeFilePart(raw: String, maxLen: Int = 80): String {
        val cleaned = raw
            .replace(Regex("[\\\\/:*?\"<>|]+"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()
            .trim('.')
        if (cleaned.isEmpty()) return "Video"
        return if (cleaned.length > maxLen) cleaned.substring(0, maxLen).trim() else cleaned
    }

    fun buildMediaKey(
        mediaType: String,
        titleId: String,
        season: Int = 0,
        episode: Int = 0
    ): String {
        return if (mediaType == "tv") {
            "tv:$titleId:S${season.coerceAtLeast(1)}E${episode.coerceAtLeast(1)}"
        } else {
            "movie:$titleId"
        }
    }

    fun buildRelativeFolder(
        mediaType: String,
        seriesName: String,
        seasonNumber: Int
    ): String {
        return if (mediaType == "tv") {
            val safeSeries = sanitizeFilePart(seriesName, 64)
            val seasonStr = seasonNumber.coerceAtLeast(1).toString().padStart(2, '0')
            "Movies/Reel/TV Series/$safeSeries/Season $seasonStr"
        } else {
            "Movies/Reel/Movies"
        }
    }

    fun buildVideoFileName(
        mediaType: String,
        title: String,
        seriesName: String,
        seasonNumber: Int,
        episodeNumber: Int,
        qualityLabel: String,
        isDataSaver: Boolean
    ): String {
        val tag = if (isDataSaver) "360p DataSaver" else sanitizeFilePart(qualityLabel, 24)
        return if (mediaType == "tv") {
            val safeSeries = sanitizeFilePart(seriesName, 56)
            val se = seasonNumber.coerceAtLeast(1).toString().padStart(2, '0')
            val ep = episodeNumber.coerceAtLeast(1).toString().padStart(2, '0')
            "$safeSeries - S${se}E${ep} ($tag).mp4"
        } else {
            val safeTitle = sanitizeFilePart(title, 64)
            "$safeTitle ($tag).mp4"
        }
    }

    fun buildDataSaverEndpointUrl(
        baseUrl: String,
        mediaType: String,
        titleId: String,
        title: String,
        year: String?,
        season: Int,
        episode: Int,
        directSourceUrl: String?,
        signCookie: String?
    ): String {
        val enc = { s: String -> URLEncoder.encode(s, "UTF-8") }
        val base = baseUrl.trimEnd('/')
        val sb = StringBuilder("$base/api/datasaver?format=mp4")
        sb.append("&type=").append(enc(mediaType))
        sb.append("&id=").append(enc(titleId))
        sb.append("&title=").append(enc(title))
        if (!year.isNullOrBlank()) sb.append("&year=").append(enc(year))
        if (mediaType == "tv") {
            sb.append("&se=").append(season.coerceAtLeast(1))
            sb.append("&ep=").append(episode.coerceAtLeast(1))
        }
        if (!directSourceUrl.isNullOrBlank()) sb.append("&u=").append(enc(directSourceUrl))
        if (!signCookie.isNullOrBlank()) sb.append("&c=").append(enc(signCookie))
        return sb.toString()
    }

    fun isValidVideoHeader(headerBytes: ByteArray, contentType: String?): Boolean {
        val lowerCt = contentType?.lowercase(Locale.US).orEmpty()
        if (lowerCt.contains("text/html") ||
            lowerCt.contains("application/json") ||
            lowerCt.contains("application/dash+xml") ||
            lowerCt.contains("mpegurl") ||
            lowerCt.contains("text/plain") ||
            lowerCt.contains("application/xml") ||
            lowerCt.contains("text/xml")
        ) {
            return false
        }
        if (headerBytes.size < 12) return false

        val prefixText = headerBytes
            .take(64)
            .toByteArray()
            .toString(Charsets.UTF_8)
            .trimStart()
            .lowercase(Locale.US)

        if (prefixText.startsWith("<!doctype") ||
            prefixText.startsWith("<html") ||
            prefixText.startsWith("{") ||
            prefixText.startsWith("<?xml") ||
            prefixText.startsWith("<mpd") ||
            prefixText.startsWith("#extm3u")
        ) {
            return false
        }

        // MP4 / ISO BMFF: bytes 4..7 == "ftyp"
        if (headerBytes[4] == 'f'.code.toByte() &&
            headerBytes[5] == 't'.code.toByte() &&
            headerBytes[6] == 'y'.code.toByte() &&
            headerBytes[7] == 'p'.code.toByte()
        ) {
            return true
        }

        // Matroska / WebM: 1A 45 DF A3
        if (headerBytes[0] == 0x1A.toByte() &&
            headerBytes[1] == 0x45.toByte() &&
            headerBytes[2] == 0xDF.toByte() &&
            headerBytes[3] == 0xA3.toByte()
        ) {
            return true
        }

        // AVI: "RIFF"
        if (headerBytes[0] == 'R'.code.toByte() &&
            headerBytes[1] == 'I'.code.toByte() &&
            headerBytes[2] == 'F'.code.toByte() &&
            headerBytes[3] == 'F'.code.toByte()
        ) {
            return true
        }

        // MPEG-TS sync byte 0x47
        if (headerBytes[0] == 0x47.toByte()) {
            return true
        }

        return lowerCt.startsWith("video/") || lowerCt == "application/octet-stream"
    }

    fun groupEpisodesBySeriesAndSeason(
        episodes: List<DownloadedMediaEntity>
    ): List<SeriesDownloadGroup> {
        return episodes
            .filter { it.mediaType == "tv" }
            .groupBy { it.seriesName.ifBlank { it.title } }
            .entries
            .sortedBy { it.key.lowercase(Locale.US) }
            .map { (seriesName, seriesEpisodes) ->
                val seasonGroups = seriesEpisodes
                    .groupBy { it.seasonNumber.coerceAtLeast(1) }
                    .entries
                    .sortedBy { it.key }
                    .map { (seasonNum, seasonEps) ->
                        val orderedEps = seasonEps.sortedBy { it.episodeNumber }
                        SeasonDownloadGroup(
                            seriesName = seriesName,
                            seasonNumber = seasonNum,
                            episodes = orderedEps,
                            totalBytes = orderedEps.sumOf { it.bytesDownloaded }
                        )
                    }
                SeriesDownloadGroup(
                    seriesName = seriesName,
                    posterUrl = seriesEpisodes.firstOrNull { !it.posterUrl.isNullOrBlank() }?.posterUrl,
                    seasons = seasonGroups,
                    totalEpisodes = seriesEpisodes.size,
                    totalBytes = seriesEpisodes.sumOf { it.bytesDownloaded }
                )
            }
    }

    fun formatBytes(bytes: Long): String {
        if (bytes <= 0L) return "0 MB"
        val kb = 1024.0
        val mb = kb * 1024.0
        val gb = mb * 1024.0
        return when {
            bytes >= gb -> String.format(Locale.US, "%.2f GB", bytes / gb)
            bytes >= mb -> String.format(Locale.US, "%.1f MB", bytes / mb)
            else -> String.format(Locale.US, "%.0f KB", bytes / kb)
        }
    }

    fun formatSpeed(bytesPerSec: Long): String {
        if (bytesPerSec <= 0L) return "0 KB/s"
        val mbPerSec = bytesPerSec / (1024.0 * 1024.0)
        return if (mbPerSec >= 1.0) {
            String.format(Locale.US, "%.1f MB/s", mbPerSec)
        } else {
            String.format(Locale.US, "%.0f KB/s", bytesPerSec / 1024.0)
        }
    }

    fun formatEta(seconds: Long): String {
        if (seconds < 0L) return ""
        val mins = seconds / 60L
        val secs = seconds % 60L
        return if (mins > 0L) "${mins}m ${secs}s left" else "${secs}s left"
    }

    fun parseContentRangeStart(header: String?): Long? {
        if (header.isNullOrBlank()) return null
        val match = Regex("""bytes\s+(\d+)-(\d+)/(\d+|\*)""", RegexOption.IGNORE_CASE)
            .find(header)
            ?: return null
        return match.groupValues[1].toLongOrNull()?.takeIf { it >= 0L }
    }

    fun parseContentRangeTotal(header: String?): Long? {
        if (header.isNullOrBlank()) return null
        val slashIndex = header.lastIndexOf('/')
        if (slashIndex != -1 && slashIndex + 1 < header.length) {
            val totalStr = header.substring(slashIndex + 1).trim()
            if (totalStr != "*") {
                return totalStr.toLongOrNull()?.takeIf { it > 0L }
            }
        }
        return null
    }
}
