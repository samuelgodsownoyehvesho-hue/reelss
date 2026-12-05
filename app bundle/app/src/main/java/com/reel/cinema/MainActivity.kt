package com.reel.cinema

import android.app.PictureInPictureParams
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.util.Rational
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.reel.cinema.ui.navigation.ReelNavHost
import com.reel.cinema.ui.theme.ReelTheme
import dagger.hilt.android.AndroidEntryPoint

@AndroidEntryPoint
class MainActivity : ComponentActivity() {

    private var requestedStartTab by mutableStateOf<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        requestedStartTab = intent?.getStringExtra(EXTRA_START_TAB)

        setContent {
            ReelTheme {
                ReelNavHost(startTab = requestedStartTab)
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        intent.getStringExtra(EXTRA_START_TAB)?.let { tab ->
            requestedStartTab = tab
        }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        // Safe API 26+ check; on Android 7.0-7.1 (API 24-25) system PiP is skipped cleanly
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && isInPictureInPictureMode) {
            val params = PictureInPictureParams.Builder()
                .setAspectRatio(Rational(16, 9))
                .build()
            setPictureInPictureParams(params)
        }
    }

    companion object {
        const val EXTRA_START_TAB = "extra_start_tab"
    }
}
