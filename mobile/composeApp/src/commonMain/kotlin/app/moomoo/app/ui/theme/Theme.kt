package app.moomoo.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable

/** App-wide theme. Brand colors and typography go here, so screens never hard-code them. */
@Composable
fun MooMooTheme(content: @Composable () -> Unit) {
    MaterialTheme(content = content)
}
