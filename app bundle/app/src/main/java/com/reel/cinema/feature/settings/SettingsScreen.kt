package com.reel.cinema.feature.settings

import android.os.Build
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import com.reel.cinema.BuildConfig
import com.reel.cinema.core.datastore.PlayerEnginePreference
import com.reel.cinema.ui.theme.ReelBlack
import com.reel.cinema.ui.theme.ReelGold
import com.reel.cinema.ui.theme.ReelRed
import com.reel.cinema.ui.theme.ReelSurface
import com.reel.cinema.ui.theme.ReelSurfaceElevated
import com.reel.cinema.ui.theme.ReelTextMuted

@Composable
fun SettingsScreen(
    viewModel: SettingsViewModel = hiltViewModel()
) {
    val settings by viewModel.settings.collectAsState()
    val healthStatus by viewModel.healthStatus.collectAsState()
    var urlInput by remember { mutableStateOf(settings.backendBaseUrl) }
    var hasEditedUrl by remember { mutableStateOf(false) }

    LaunchedEffect(settings.backendBaseUrl) {
        if (!hasEditedUrl) urlInput = settings.backendBaseUrl
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(ReelBlack)
            .statusBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        Text(
            text = "Settings",
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold,
            color = Color.White
        )

        // Backend Server Card
        Surface(color = ReelSurface, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Reel Backend Server", style = MaterialTheme.typography.titleMedium, color = Color.White)
                OutlinedTextField(
                    value = urlInput,
                    onValueChange = {
                        urlInput = it
                        hasEditedUrl = true
                    },
                    label = { Text("Server URL") },
                    singleLine = true,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedContainerColor = ReelSurfaceElevated,
                        unfocusedContainerColor = ReelSurfaceElevated,
                        focusedTextColor = Color.White,
                        unfocusedTextColor = Color.White
                    ),
                    modifier = Modifier.fillMaxWidth()
                )
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Button(
                        onClick = {
                            hasEditedUrl = false
                            viewModel.updateBackendUrl(urlInput)
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = ReelRed),
                        modifier = Modifier.weight(1f)
                    ) {
                        Text("Save URL")
                    }
                    OutlinedButton(
                        onClick = {
                            hasEditedUrl = false
                            viewModel.testConnection(urlInput)
                        },
                        modifier = Modifier.weight(1f)
                    ) {
                        Text("Test Server", color = Color.White)
                    }
                }
                healthStatus?.let { status ->
                    Text(status, color = ReelGold, style = MaterialTheme.typography.labelMedium)
                }
            }
        }

        // Download Preferences
        Surface(color = ReelSurface, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Downloads & Storage", style = MaterialTheme.typography.titleMedium, color = Color.White)

                Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Default Data Saver (<= 200 MB)", color = Color.White)
                        Text("Uses server FFmpeg encoding before saving MP4 to phone", color = ReelTextMuted, style = MaterialTheme.typography.labelSmall)
                    }
                    Switch(checked = settings.dataSaverEnabled, onCheckedChange = viewModel::setDataSaverDefault)
                }

                Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Wi-Fi Only Downloads", color = Color.White)
                        Text("Pause queued background downloads on mobile data", color = ReelTextMuted, style = MaterialTheme.typography.labelSmall)
                    }
                    Switch(checked = settings.wifiOnlyDownloads, onCheckedChange = viewModel::setWifiOnly)
                }

                Text("Preferred Quality", color = Color.White, style = MaterialTheme.typography.labelMedium)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("360p", "480p", "720p", "1080p").forEach { q ->
                        FilterChip(
                            selected = settings.preferredQuality == q,
                            onClick = { viewModel.setPreferredQuality(q) },
                            label = { Text(q) },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = ReelRed,
                                selectedLabelColor = Color.White,
                                containerColor = ReelSurfaceElevated,
                                labelColor = Color.LightGray
                            )
                        )
                    }
                }
            }
        }

        // Video Player Engine Preferences
        Surface(color = ReelSurface, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Native Video Player Engine", style = MaterialTheme.typography.titleMedium, color = Color.White)
                PlayerEnginePreference.entries.forEach { engine ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { viewModel.setPlayerEngine(engine) }
                            .padding(vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        RadioButton(
                            selected = settings.playerEngine == engine,
                            onClick = { viewModel.setPlayerEngine(engine) }
                        )
                        Text(engine.label, color = Color.White, style = MaterialTheme.typography.bodyMedium)
                    }
                }

                Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Auto-Next Episode", color = Color.White)
                    }
                    Switch(checked = settings.autoNextEpisode, onCheckedChange = viewModel::setAutoNextEpisode)
                }
            }
        }

        // App & Compatibility Info
        Surface(color = ReelSurface, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("App Info", style = MaterialTheme.typography.titleMedium, color = Color.White)
                Text("Version: ${BuildConfig.VERSION_NAME} (Code ${BuildConfig.VERSION_CODE})", color = ReelTextMuted, style = MaterialTheme.typography.labelMedium)
                Text("Android API: ${Build.VERSION.SDK_INT} (Supports Android 7.0+)", color = ReelTextMuted, style = MaterialTheme.typography.labelMedium)
                Text("Device Sync ID: ${settings.deviceId.ifBlank { "Initializing..." }}", color = ReelGold, style = MaterialTheme.typography.labelSmall)
            }
        }

        Spacer(modifier = Modifier.height(16.dp))
    }
}
