package com.reel.cinema.feature.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.reel.cinema.core.datastore.AppPreferences
import com.reel.cinema.core.datastore.PlayerEnginePreference
import com.reel.cinema.core.datastore.UserSettings
import com.reel.cinema.core.network.DynamicBaseUrlInterceptor
import com.reel.cinema.core.repository.ReelRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class SettingsViewModel @Inject constructor(
    private val appPreferences: AppPreferences,
    private val repository: ReelRepository,
    private val baseUrlInterceptor: DynamicBaseUrlInterceptor
) : ViewModel() {

    val settings: StateFlow<UserSettings> = appPreferences.settingsFlow
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), UserSettings())

    private val _healthStatus = MutableStateFlow<String?>(null)
    val healthStatus: StateFlow<String?> = _healthStatus.asStateFlow()

    init {
        viewModelScope.launch { appPreferences.getOrCreateDeviceId() }
    }

    fun updateBackendUrl(url: String) {
        viewModelScope.launch {
            val normalized = AppPreferences.normalizeBackendUrl(url)
            appPreferences.setBackendBaseUrl(normalized)
            baseUrlInterceptor.updateCachedBaseUrl(normalized)
            _healthStatus.value = "Saved backend URL ($normalized)"
        }
    }

    fun testConnection(candidateUrl: String? = null) {
        viewModelScope.launch {
            _healthStatus.value = "Checking backend..."
            repository.checkServerHealth(candidateUrl)
                .onSuccess { result ->
                    val res = result.health
                    if (res.ok) {
                        appPreferences.setBackendBaseUrl(result.resolvedBaseUrl)
                        baseUrlInterceptor.updateCachedBaseUrl(result.resolvedBaseUrl)
                        val ff = if (res.ffmpeg) "FFmpeg Data Saver Ready" else "FFmpeg unavailable (passthrough only)"
                        _healthStatus.value = "Connected & Saved (${result.resolvedBaseUrl}) • $ff"
                    } else {
                        _healthStatus.value = res.error ?: "Server reported unhealthy state"
                    }
                }
                .onFailure { err ->
                    _healthStatus.value = "Connection failed: ${err.localizedMessage ?: "Unreachable"}"
                }
        }
    }

    fun setPreferredQuality(quality: String) {
        viewModelScope.launch { appPreferences.setPreferredQuality(quality) }
    }

    fun setWifiOnly(enabled: Boolean) {
        viewModelScope.launch { appPreferences.setWifiOnlyDownloads(enabled) }
    }

    fun setDataSaverDefault(enabled: Boolean) {
        viewModelScope.launch { appPreferences.setDataSaverEnabled(enabled) }
    }

    fun setPlayerEngine(engine: PlayerEnginePreference) {
        viewModelScope.launch { appPreferences.setPlayerEngine(engine) }
    }

    fun setAutoNextEpisode(enabled: Boolean) {
        viewModelScope.launch { appPreferences.setAutoNextEpisode(enabled) }
    }
}
