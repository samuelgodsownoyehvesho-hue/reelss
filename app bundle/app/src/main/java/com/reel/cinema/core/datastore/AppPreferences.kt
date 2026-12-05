package com.reel.cinema.core.datastore

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.floatPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import com.reel.cinema.BuildConfig
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

enum class PlayerEnginePreference(val label: String) {
    AUTO("Auto (ExoPlayer + LibVLC Fallback)"),
    EXOPLAYER("Media3 ExoPlayer (Hardware)"),
    LIBVLC("LibVLC (Extended Codecs)")
}

data class UserSettings(
    val deviceId: String = "",
    val backendBaseUrl: String = BuildConfig.DEFAULT_BACKEND_URL,
    val preferredQuality: String = "720p",
    val wifiOnlyDownloads: Boolean = false,
    val dataSaverEnabled: Boolean = false,
    val playerEngine: PlayerEnginePreference = PlayerEnginePreference.AUTO,
    val defaultPlaybackSpeed: Float = 1.0f,
    val autoNextEpisode: Boolean = true
)

@Singleton
class AppPreferences @Inject constructor(
    private val dataStore: DataStore<Preferences>
) {
    private object Keys {
        val DEVICE_ID = stringPreferencesKey("device_id")
        val BACKEND_BASE_URL = stringPreferencesKey("backend_base_url")
        val PREFERRED_QUALITY = stringPreferencesKey("preferred_quality")
        val WIFI_ONLY = booleanPreferencesKey("wifi_only_downloads")
        val DATA_SAVER = booleanPreferencesKey("data_saver_enabled")
        val PLAYER_ENGINE = stringPreferencesKey("player_engine")
        val PLAYBACK_SPEED = floatPreferencesKey("default_playback_speed")
        val AUTO_NEXT_EPISODE = booleanPreferencesKey("auto_next_episode")
    }

    val settingsFlow: Flow<UserSettings> = dataStore.data.map { prefs ->
        val engineName = prefs[Keys.PLAYER_ENGINE] ?: PlayerEnginePreference.AUTO.name
        val engine = runCatching { PlayerEnginePreference.valueOf(engineName) }
            .getOrDefault(PlayerEnginePreference.AUTO)

        UserSettings(
            deviceId = prefs[Keys.DEVICE_ID] ?: "",
            backendBaseUrl = normalizeBackendUrl(
                prefs[Keys.BACKEND_BASE_URL] ?: BuildConfig.DEFAULT_BACKEND_URL
            ),
            preferredQuality = prefs[Keys.PREFERRED_QUALITY] ?: "720p",
            wifiOnlyDownloads = prefs[Keys.WIFI_ONLY] ?: false,
            dataSaverEnabled = prefs[Keys.DATA_SAVER] ?: false,
            playerEngine = engine,
            defaultPlaybackSpeed = (prefs[Keys.PLAYBACK_SPEED] ?: 1.0f).coerceIn(0.5f, 2.0f),
            autoNextEpisode = prefs[Keys.AUTO_NEXT_EPISODE] ?: true
        )
    }

    suspend fun getOrCreateDeviceId(): String {
        val current = dataStore.data.first()[Keys.DEVICE_ID]
        if (!current.isNullOrBlank()) return current
        val generated = UUID.randomUUID().toString().lowercase()
        dataStore.edit { prefs ->
            val existing = prefs[Keys.DEVICE_ID]
            if (existing.isNullOrBlank()) {
                prefs[Keys.DEVICE_ID] = generated
            }
        }
        return dataStore.data.first()[Keys.DEVICE_ID] ?: generated
    }

    suspend fun getBackendBaseUrl(): String {
        val raw = dataStore.data.first()[Keys.BACKEND_BASE_URL]
        return normalizeBackendUrl(raw ?: BuildConfig.DEFAULT_BACKEND_URL)
    }

    suspend fun setBackendBaseUrl(url: String) {
        dataStore.edit { it[Keys.BACKEND_BASE_URL] = normalizeBackendUrl(url) }
    }

    suspend fun setPreferredQuality(quality: String) {
        dataStore.edit { it[Keys.PREFERRED_QUALITY] = quality }
    }

    suspend fun setWifiOnlyDownloads(enabled: Boolean) {
        dataStore.edit { it[Keys.WIFI_ONLY] = enabled }
    }

    suspend fun setDataSaverEnabled(enabled: Boolean) {
        dataStore.edit { it[Keys.DATA_SAVER] = enabled }
    }

    suspend fun setPlayerEngine(engine: PlayerEnginePreference) {
        dataStore.edit { it[Keys.PLAYER_ENGINE] = engine.name }
    }

    suspend fun setDefaultPlaybackSpeed(speed: Float) {
        dataStore.edit { it[Keys.PLAYBACK_SPEED] = speed.coerceIn(0.5f, 2.0f) }
    }

    suspend fun setAutoNextEpisode(enabled: Boolean) {
        dataStore.edit { it[Keys.AUTO_NEXT_EPISODE] = enabled }
    }

    companion object {
        fun normalizeBackendUrl(raw: String): String {
            val trimmed = raw.trim().trimEnd('/')
            if (trimmed.isEmpty()) return BuildConfig.DEFAULT_BACKEND_URL.trimEnd('/')
            return if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
                trimmed
            } else {
                "https://$trimmed"
            }
        }
    }
}
