package com.reel.cinema.core.network

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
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
}
