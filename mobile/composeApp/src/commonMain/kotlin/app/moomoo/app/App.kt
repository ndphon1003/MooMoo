package app.moomoo.app

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import app.moomoo.app.navigation.AppNavHost
import app.moomoo.app.ui.theme.MooMooTheme
import app.moomoo.shared.core.session.InMemorySessionStorage
import app.moomoo.shared.core.session.SessionStorage
import kotlinx.coroutines.flow.MutableStateFlow

/** Entry point shared by Android and iOS: creates the dependencies, applies the theme, hands over to navigation. */
@Composable
fun App(
    apiBaseUrl: String,
    demoPassword: String = "",
    sessionStorage: SessionStorage = InMemorySessionStorage(),
    /** An invite link the app was opened with (GR-03); navigation takes it and sets it back to null. */
    inviteLink: MutableStateFlow<String?> = remember { MutableStateFlow(null) },
) {
    val container = remember(apiBaseUrl, demoPassword) { AppContainer(apiBaseUrl, demoPassword, sessionStorage) }

    MooMooTheme {
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
            AppNavHost(container, inviteLink)
        }
    }
}
