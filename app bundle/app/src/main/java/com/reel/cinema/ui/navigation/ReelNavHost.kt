package com.reel.cinema.ui.navigation

import android.net.Uri
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Tv
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.reel.cinema.core.download.DownloadOrganizer
import com.reel.cinema.core.network.SubtitleTrackDto
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import com.reel.cinema.feature.catalog.CatalogScreen
import com.reel.cinema.feature.detail.TitleDetailScreen
import com.reel.cinema.feature.downloads.DownloadsScreen
import com.reel.cinema.feature.home.HomeScreen
import com.reel.cinema.feature.player.PlaybackRequest
import com.reel.cinema.feature.player.ReelPlayerScreen
import com.reel.cinema.feature.search.SearchScreen
import com.reel.cinema.feature.settings.SettingsScreen
import com.reel.cinema.ui.theme.ReelBlack
import com.reel.cinema.ui.theme.ReelRed
import com.reel.cinema.ui.theme.ReelSurface
import com.reel.cinema.ui.theme.ReelTextMuted

private val playerNavJson = Json { ignoreUnknownKeys = true }

enum class BottomTab(val route: String, val label: String, val icon: ImageVector) {
    HOME("tab_home", "Home", Icons.Default.Home),
    MOVIES("tab_movies", "Movies", Icons.Default.Movie),
    SERIES("tab_series", "TV Series", Icons.Default.Tv),
    DOWNLOADS("tab_downloads", "Downloads", Icons.Default.Download),
    SETTINGS("tab_settings", "Settings", Icons.Default.Settings)
}

@Composable
fun ReelNavHost(startTab: String? = null) {
    val navController = rememberNavController()
    val backStackEntry by navController.currentBackStackEntryAsState()
    val currentRoute = backStackEntry?.destination?.route

    val showBottomBar = BottomTab.entries.any { it.route == currentRoute }
    val startDestination = if (startTab == "downloads") BottomTab.DOWNLOADS.route else BottomTab.HOME.route

    LaunchedEffect(startTab) {
        if (startTab == "downloads" && currentRoute != BottomTab.DOWNLOADS.route) {
            navController.navigate(BottomTab.DOWNLOADS.route) {
                popUpTo(BottomTab.HOME.route) { saveState = true }
                launchSingleTop = true
                restoreState = true
            }
        }
    }

    fun navigateToDetail(type: String, id: String) {
        navController.navigate("detail/$type/${Uri.encode(id)}")
    }

    fun navigateToPlayer(req: PlaybackRequest) {
        val subsJson = if (req.subtitles.isNotEmpty()) {
            runCatching { playerNavJson.encodeToString(req.subtitles.take(8)) }.getOrDefault("")
        } else {
            ""
        }
        val route = buildString {
            append("player?")
            append("titleId=").append(Uri.encode(req.titleId))
            append("&imdbId=").append(Uri.encode(req.imdbId ?: ""))
            append("&mediaType=").append(Uri.encode(req.mediaType))
            append("&title=").append(Uri.encode(req.title))
            append("&poster=").append(Uri.encode(req.posterUrl ?: ""))
            append("&season=").append(req.season)
            append("&episode=").append(req.episode)
            append("&url=").append(Uri.encode(req.streamUrl))
            append("&cookie=").append(Uri.encode(req.signCookie))
            append("&local=").append(req.isLocalOffline)
            append("&hkey=").append(Uri.encode(req.historyKey))
            append("&fallbackDur=").append(req.fallbackDurationMs.coerceAtLeast(0L))
            append("&subs=").append(Uri.encode(subsJson))
        }
        navController.navigate(route)
    }

    Scaffold(
        containerColor = ReelBlack,
        bottomBar = {
            if (showBottomBar) {
                NavigationBar(containerColor = ReelSurface) {
                    BottomTab.entries.forEach { tab ->
                        val selected = currentRoute == tab.route
                        NavigationBarItem(
                            selected = selected,
                            onClick = {
                                navController.navigate(tab.route) {
                                    popUpTo(BottomTab.HOME.route) { saveState = true }
                                    launchSingleTop = true
                                    restoreState = true
                                }
                            },
                            icon = { Icon(tab.icon, contentDescription = tab.label) },
                            label = { Text(tab.label, maxLines = 1) },
                            colors = NavigationBarItemDefaults.colors(
                                selectedIconColor = ReelRed,
                                selectedTextColor = Color.White,
                                unselectedIconColor = ReelTextMuted,
                                unselectedTextColor = ReelTextMuted,
                                indicatorColor = ReelRed.copy(alpha = 0.16f)
                            )
                        )
                    }
                }
            }
        }
    ) { innerPadding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(bottom = innerPadding.calculateBottomPadding())
        ) {
            NavHost(
                navController = navController,
                startDestination = startDestination
            ) {
                composable(BottomTab.HOME.route) {
                    HomeScreen(
                        onOpenSearch = { navController.navigate("search") },
                        onOpenDetail = ::navigateToDetail,
                        onResumeLocal = { entry ->
                            val local = entry.localUri
                            if (!local.isNullOrBlank()) {
                                navigateToPlayer(
                                    PlaybackRequest(
                                        titleId = entry.titleId,
                                        mediaType = entry.mediaType,
                                        title = entry.title,
                                        posterUrl = entry.posterUrl,
                                        season = entry.seasonNumber,
                                        episode = entry.episodeNumber,
                                        streamUrl = local,
                                        isLocalOffline = true,
                                        historyKey = entry.historyKey,
                                        fallbackDurationMs = entry.durationMs.coerceAtLeast(0L)
                                    )
                                )
                            } else {
                                navigateToDetail(entry.mediaType, entry.titleId)
                            }
                        },
                        onOpenDownloadsTab = { navController.navigate(BottomTab.DOWNLOADS.route) }
                    )
                }

                composable(BottomTab.MOVIES.route) {
                    CatalogScreen(
                        isTvSeriesMode = false,
                        onOpenSearch = { navController.navigate("search") },
                        onOpenDetail = ::navigateToDetail,
                        onOpenDownloadsTab = { navController.navigate(BottomTab.DOWNLOADS.route) }
                    )
                }

                composable(BottomTab.SERIES.route) {
                    CatalogScreen(
                        isTvSeriesMode = true,
                        onOpenSearch = { navController.navigate("search") },
                        onOpenDetail = ::navigateToDetail,
                        onOpenDownloadsTab = { navController.navigate(BottomTab.DOWNLOADS.route) }
                    )
                }

                composable(BottomTab.DOWNLOADS.route) {
                    DownloadsScreen(onPlayOffline = ::navigateToPlayer)
                }

                composable(BottomTab.SETTINGS.route) {
                    SettingsScreen()
                }

                composable("search") {
                    SearchScreen(
                        onBack = { navController.popBackStack() },
                        onOpenDetail = ::navigateToDetail
                    )
                }

                composable(
                    route = "detail/{type}/{id}",
                    arguments = listOf(
                        navArgument("type") { type = NavType.StringType },
                        navArgument("id") { type = NavType.StringType }
                    )
                ) { entry ->
                    val type = entry.arguments?.getString("type") ?: "movie"
                    val id = entry.arguments?.getString("id") ?: ""
                    TitleDetailScreen(
                        type = type,
                        id = id,
                        onBack = { navController.popBackStack() },
                        onPlay = ::navigateToPlayer,
                        onOpenSimilar = ::navigateToDetail,
                        onOpenDownloadsTab = { navController.navigate(BottomTab.DOWNLOADS.route) }
                    )
                }

                composable(
                    route = "player?titleId={titleId}&imdbId={imdbId}&mediaType={mediaType}&title={title}&poster={poster}&season={season}&episode={episode}&url={url}&cookie={cookie}&local={local}&hkey={hkey}&fallbackDur={fallbackDur}&subs={subs}",
                    arguments = listOf(
                        navArgument("titleId") { type = NavType.StringType; defaultValue = "" },
                        navArgument("imdbId") { type = NavType.StringType; defaultValue = "" },
                        navArgument("mediaType") { type = NavType.StringType; defaultValue = "movie" },
                        navArgument("title") { type = NavType.StringType; defaultValue = "Video" },
                        navArgument("poster") { type = NavType.StringType; defaultValue = "" },
                        navArgument("season") { type = NavType.IntType; defaultValue = 0 },
                        navArgument("episode") { type = NavType.IntType; defaultValue = 0 },
                        navArgument("url") { type = NavType.StringType; defaultValue = "" },
                        navArgument("cookie") { type = NavType.StringType; defaultValue = "" },
                        navArgument("local") { type = NavType.BoolType; defaultValue = false },
                        navArgument("hkey") { type = NavType.StringType; defaultValue = "" },
                        navArgument("fallbackDur") { type = NavType.LongType; defaultValue = 0L },
                        navArgument("subs") { type = NavType.StringType; defaultValue = "" }
                    )
                ) { entry ->
                    val args = entry.arguments!!
                    val titleId = args.getString("titleId").orEmpty()
                    val imdbId = args.getString("imdbId")?.takeIf { it.isNotBlank() }
                    val mediaType = args.getString("mediaType").orEmpty()
                    val se = args.getInt("season")
                    val ep = args.getInt("episode")
                    val hkey = args.getString("hkey").orEmpty()
                        .ifBlank { DownloadOrganizer.buildMediaKey(mediaType, titleId, se, ep) }
                    val fallbackDur = args.getLong("fallbackDur", 0L).coerceAtLeast(0L)
                    val subsJson = args.getString("subs").orEmpty()
                    val parsedSubs = if (subsJson.isNotBlank()) {
                        runCatching { playerNavJson.decodeFromString<List<SubtitleTrackDto>>(subsJson) }
                            .getOrDefault(emptyList())
                    } else {
                        emptyList()
                    }

                    ReelPlayerScreen(
                        request = PlaybackRequest(
                            titleId = titleId,
                            imdbId = imdbId,
                            mediaType = mediaType,
                            title = args.getString("title").orEmpty(),
                            posterUrl = args.getString("poster")?.takeIf { it.isNotBlank() },
                            season = se,
                            episode = ep,
                            streamUrl = args.getString("url").orEmpty(),
                            signCookie = args.getString("cookie").orEmpty(),
                            isLocalOffline = args.getBoolean("local"),
                            historyKey = hkey,
                            fallbackDurationMs = fallbackDur,
                            subtitles = parsedSubs
                        ),
                        onBack = { navController.popBackStack() }
                    )
                }
            }
        }
    }
}
