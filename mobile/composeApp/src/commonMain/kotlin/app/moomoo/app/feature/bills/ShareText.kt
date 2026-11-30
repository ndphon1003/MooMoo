package app.moomoo.app.feature.bills

import androidx.compose.runtime.Composable

/** Opens the system share sheet with plain text ("Chia sẻ" on screens 16 and 18). */
@Composable
internal expect fun rememberShareText(): (String) -> Unit
