package com.reel.cinema.core.network

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReelDtosTest {

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    }

    @Test
    fun `decodes both integer and string IDs cleanly via FlexibleIdSerializer`() {
        val payload = """
            {
              "code": 0,
              "results": [
                { "id": 27205, "type": "movie", "title": "Inception", "year": "2010" },
                { "id": "tt0903747", "type": "tv", "title": "Breaking Bad", "year": "2008" },
                { "id": "4838291038471234", "subjectId": "4838291038471234", "type": "movie", "title": "Sample", "year": "2024" }
              ]
            }
        """.trimIndent()

        val parsed = json.decodeFromString<SearchResponse>(payload)
        assertEquals(3, parsed.results.size)
        assertEquals("27205", parsed.results[0].id)
        assertEquals("tt0903747", parsed.results[1].id)
        assertEquals("4838291038471234", parsed.results[2].subjectId)
    }

    @Test
    fun `decodes home catalog and moviebox link responses with optional fields missing`() {
        val catalogJson = """
            {
              "code": 0,
              "billboard": [{ "id": 27205, "type": "movie", "title": "Inception", "rating": 8.4 }],
              "trending": [],
              "genreRows": [{ "slug": "action", "name": "Action", "items": [{ "id": "999", "type": "tv", "title": "Andor" }] }]
            }
        """.trimIndent()

        val catalog = json.decodeFromString<HomeCatalogResponse>(catalogJson)
        assertEquals(1, catalog.billboard.size)
        assertEquals("27205", catalog.billboard.first().id)
        assertEquals("action", catalog.genreRows.first().slug)

        val linksJson = """
            {
              "code": 0,
              "title": "Inception",
              "links": [
                {
                  "id": "link-720",
                  "quality": "720p",
                  "resolution": 720,
                  "codec": "H264",
                  "url": "https://cdn.example.com/movie.mp4",
                  "size": 524288000,
                  "sizeLabel": "500 MB",
                  "direct": true,
                  "signCookie": "token=abc",
                  "streamUrl": "/api/stream?u=https%3A%2F%2Fcdn.example.com%2Fmovie.mp4",
                  "downloadUrl": "/api/download?u=https%3A%2F%2Fcdn.example.com%2Fmovie.mp4"
                }
              ]
            }
        """.trimIndent()

        val resolved = json.decodeFromString<MovieboxResolveResponse>(linksJson)
        assertEquals(1, resolved.links.size)
        assertNotNull(resolved.links.firstOrNull())
        assertTrue(resolved.links.first().direct)
        assertEquals("720p", resolved.links.first().quality)
    }

    @Test
    fun `resolves relative TMDB paths while preserving full CDN URLs`() {
        assertEquals(
            "https://image.tmdb.org/t/p/w342/abc.jpg",
            resolveMediaImageUrl("/abc.jpg", "w342")
        )
        assertEquals(
            "https://pbcdnw.aoneroom.com/image/poster.jpg",
            resolveMediaImageUrl("https://pbcdnw.aoneroom.com/image/poster.jpg", "w342")
        )
        assertEquals(null, resolveMediaImageUrl("  ", "w500"))
    }
}
