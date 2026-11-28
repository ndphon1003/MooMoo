package app.moomoo.app.feature.menus

import androidx.compose.runtime.Composable

internal data class MenuPhotoPicker(
    val busy: Boolean,
    val choose: () -> Unit,
    val capture: (() -> Unit)?,
)

/** Selected images are supplied as JPEGs sized for the menu upload API. */
@Composable
internal expect fun rememberMenuPhotoPicker(
    onPhoto: (ByteArray) -> Unit,
    onError: (String) -> Unit,
): MenuPhotoPicker?
