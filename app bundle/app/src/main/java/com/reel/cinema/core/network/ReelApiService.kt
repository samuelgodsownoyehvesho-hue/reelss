package com.reel.cinema.core.network

import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

interface ReelApiService {

    @GET("api/catalog")
    suspend fun getHomeCatalog(
        @Query("refresh") refresh: String? = null
    ): HomeCatalogResponse

    @GET("api/catalog")
    suspend fun getGenreCatalog(
        @Query("genre") genre: String,
        @Query("page") page: Int? = null,
        @Query("sort") sort: String? = null,
        @Query("type") type: String? = null,
        @Query("subgenre") subGenre: String? = null,
        @Query("refresh") refresh: String? = null
    ): GenreCatalogResponse

    @GET("api/title-detail")
    suspend fun getTitleDetail(
        @Query("type") type: String,
        @Query("id") id: String
    ): TitleDetailResponse

    @GET("api/search")
    suspend fun searchTitles(
        @Query("q") query: String
    ): SearchResponse

    @GET("api/series")
    suspend fun getCompleteSeries(
        @Query("id") id: String,
        @Query("title") title: String? = null,
        @Query("year") year: String? = null,
        @Query("imdbId") imdbId: String? = null
    ): CompleteSeriesResponse

    @GET("api/seasons/{id}/{season}")
    suspend fun getSeasonEpisodes(
        @Path("id") id: String,
        @Path("season") season: Int
    ): SeasonEpisodesResponse

    @GET("api/moviebox")
    suspend fun resolveMovieboxLinks(
        @Query("type") type: String,
        @Query("id") id: String,
        @Query("title") title: String? = null,
        @Query("year") year: String? = null,
        @Query("se") season: Int? = null,
        @Query("ep") episode: Int? = null,
        @Query("absEp") absEp: Int? = null,
        @Query("allow4k") allow4k: String? = null,
        @Query("refresh") refresh: String? = null
    ): MovieboxResolveResponse

    @GET("api/subtitles")
    suspend fun getSubtitles(
        @Query("type") type: String,
        @Query("id") id: String? = null,
        @Query("imdbId") imdbId: String? = null,
        @Query("title") title: String? = null,
        @Query("year") year: String? = null,
        @Query("se") season: Int? = null,
        @Query("ep") episode: Int? = null
    ): SubtitleListResponse

    @GET("api/watchlist")
    suspend fun getWatchlist(
        @Query("deviceId") deviceId: String
    ): WatchlistResponse

    @POST("api/watchlist")
    suspend fun addToWatchlist(
        @Body request: WatchlistRequest
    ): WatchlistMutationResponse

    @DELETE("api/watchlist")
    suspend fun removeFromWatchlist(
        @Query("deviceId") deviceId: String,
        @Query("tmdbId") tmdbId: Long,
        @Query("type") type: String
    ): WatchlistMutationResponse

    @GET("api/progress")
    suspend fun getProgress(
        @Query("deviceId") deviceId: String,
        @Query("tmdbId") tmdbId: Long? = null,
        @Query("type") type: String? = null
    ): ProgressResponse

    @POST("api/progress")
    suspend fun saveProgress(
        @Body request: ProgressPostRequest
    ): ProgressPostResponse

    @GET("api/health")
    suspend fun getHealth(): HealthResponse
}
