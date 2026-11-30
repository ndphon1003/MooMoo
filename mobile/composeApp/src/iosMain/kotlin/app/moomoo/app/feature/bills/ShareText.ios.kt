package app.moomoo.app.feature.bills

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import platform.UIKit.UIActivityViewController
import platform.UIKit.UIApplication

@Composable
internal actual fun rememberShareText(): (String) -> Unit = remember {
    { text ->
        val sheet = UIActivityViewController(listOf(text), null)
        UIApplication.sharedApplication.keyWindow?.rootViewController?.presentViewController(sheet, true, null)
    }
}
