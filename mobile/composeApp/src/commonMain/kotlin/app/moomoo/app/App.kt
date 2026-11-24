package app.moomoo.app

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import app.moomoo.app.feature.status.StatusScreen
import app.moomoo.app.ui.theme.MooMooTheme

/** Entry point shared by Android and iOS. Wires dependencies and picks the screen; no UI of its own. */
@Composable
fun App(apiBaseUrl: String) {
    val container = remember(apiBaseUrl) { AppContainer(apiBaseUrl) }

    MooMooTheme {
        Surface(Modifier.fillMaxSize()) {
            // Navigation between feature screens goes here once there is more than one.
            StatusScreen(container.serverStatus, container.apiBaseUrl)
        }
    }
}
