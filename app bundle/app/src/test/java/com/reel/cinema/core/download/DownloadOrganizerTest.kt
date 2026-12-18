package com.reel.cinema.core.download

import com.reel.cinema.core.database.DownloadStatus
import com.reel.cinema.core.database.DownloadedMediaEntity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DownloadOrganizerTest {

    @Test
    fun `tv folder and filename sanitize illegal characters cleanly`() {
        val folder = DownloadOrganizer.buildRelativeFolder(
            mediaType = "tv",
            seriesName = "Marvel's What If...?: Season/Show",
            seasonNumber = 2
        )
        assertEquals("Movies/Reel/TV Series/Marvel's What If Season Show/Season 02", folder)

        val file = DownloadOrganizer.buildVideoFileName(
            mediaType = "tv",
            title = "Episode",
            seriesName = "Breaking Bad",
            seasonNumber = 1,
            episodeNumber = 4,
            qualityLabel = "720p",
            isDataSaver = false
        )
        assertEquals("Breaking Bad - S01E04 (720p).mp4", file)
    }

    @Test
    fun `groups TV episodes hierarchically by show, ascending season, and ascending episode`() {
        val sample = listOf(
            fakeEpisode("Breaking Bad", 2, 3, 300_000L),
            fakeEpisode("Breaking Bad", 1, 2, 200_000L),
            fakeEpisode("Breaking Bad", 1, 1, 150_000L),
            fakeEpisode("Andor", 1, 1, 100_000L)
        )

        val grouped = DownloadOrganizer.groupEpisodesBySeriesAndSeason(sample)
        assertEquals(2, grouped.size)
        assertEquals("Andor", grouped[0].seriesName)
        assertEquals("Breaking Bad", grouped[1].seriesName)

        val bb = grouped[1]
        assertEquals(2, bb.seasons.size)
        assertEquals(1, bb.seasons[0].seasonNumber)
        assertEquals(2, bb.seasons[1].seasonNumber)
        assertEquals(listOf(1, 2), bb.seasons[0].episodes.map { it.episodeNumber })
        assertEquals(650_000L, bb.totalBytes)
    }

    @Test
    fun `validates MP4 ftyp header and rejects HTML and manifest payloads`() {
        val validMp4 = byteArrayOf(0x00, 0x00, 0x00, 0x20, 'f'.code.toByte(), 't'.code.toByte(), 'y'.code.toByte(), 'p'.code.toByte(), 'i'.code.toByte(), 's'.code.toByte(), 'o'.code.toByte(), 'm'.code.toByte(), 0, 0, 0, 0)
        assertTrue(DownloadOrganizer.isValidVideoHeader(validMp4, "video/mp4"))

        val htmlBytes = "<!DOCTYPE html><html><body>Error 403</body></html>".toByteArray()
        assertFalse(DownloadOrganizer.isValidVideoHeader(htmlBytes, "text/html"))

        val mpdBytes = "<MPD xmlns=\"urn:mpeg:dash:schema:mpd:2011\"></MPD>".toByteArray()
        assertFalse(DownloadOrganizer.isValidVideoHeader(mpdBytes, "application/dash+xml"))

        val m3u8Bytes = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:10".toByteArray()
        assertFalse(DownloadOrganizer.isValidVideoHeader(m3u8Bytes, "application/vnd.apple.mpegurl"))
    }

    @Test
    fun `parses Content-Range start offset and total bytes safely`() {
        assertEquals(1048576L, DownloadOrganizer.parseContentRangeStart("bytes 1048576-2097151/10485760"))
        assertEquals(10485760L, DownloadOrganizer.parseContentRangeTotal("bytes 1048576-2097151/10485760"))
        assertEquals(0L, DownloadOrganizer.parseContentRangeStart("bytes 0-1023/*"))
        assertNull(DownloadOrganizer.parseContentRangeTotal("bytes 0-1023/*"))
        assertNull(DownloadOrganizer.parseContentRangeStart("invalid-header"))
    }

    @Test
    fun `builds Data Saver server URL with encoded parameters`() {
        val url = DownloadOrganizer.buildDataSaverEndpointUrl(
            baseUrl = "https://example.com/",
            mediaType = "tv",
            titleId = "1396",
            title = "Breaking Bad",
            year = "2008",
            season = 1,
            episode = 4,
            directSourceUrl = "https://cdn.example.com/v.mp4",
            signCookie = null
        )
        assertTrue(url.startsWith("https://example.com/api/datasaver?format=mp4"))
        assertTrue(url.contains("type=tv"))
        assertTrue(url.contains("se=1&ep=4"))
    }

    private fun fakeEpisode(series: String, season: Int, ep: Int, size: Long) = DownloadedMediaEntity(
        downloadId = "tv:$series:S${season}E$ep",
        mediaKey = "tv:$series:S${season}E$ep",
        titleId = "1396",
        mediaType = "tv",
        seriesName = series,
        title = series,
        seasonNumber = season,
        episodeNumber = ep,
        episodeName = "Episode $ep",
        sourceUrl = "https://example.com/video.mp4",
        fileName = "$series - S0${season}E0${ep}.mp4",
        relativeFolder = "Movies/Reel/TV Series/$series/Season 0$season",
        status = DownloadStatus.COMPLETED,
        bytesDownloaded = size,
        totalBytes = size
    )
}
