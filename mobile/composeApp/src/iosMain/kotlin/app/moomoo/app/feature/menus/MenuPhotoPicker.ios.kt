package app.moomoo.app.feature.menus

import androidx.compose.runtime.Composable

@Composable
internal actual fun rememberMenuPhotoPicker(
    onPhoto: (ByteArray) -> Unit,
    onError: (String) -> Unit,
): MenuPhotoPicker? = null
