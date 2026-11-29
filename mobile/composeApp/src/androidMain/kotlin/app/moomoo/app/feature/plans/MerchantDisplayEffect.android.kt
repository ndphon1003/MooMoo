package app.moomoo.app.feature.plans

import android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
import androidx.activity.compose.LocalActivity
import androidx.compose.runtime.Composable
import androidx.core.view.WindowCompat
import androidx.lifecycle.compose.LifecycleResumeEffect

@Composable
internal actual fun MerchantDisplayEffect() {
    val window = LocalActivity.current?.window ?: return
    LifecycleResumeEffect(window) {
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        val previousLightStatusBars = controller.isAppearanceLightStatusBars
        val alreadyKeepingScreenOn = window.attributes.flags and FLAG_KEEP_SCREEN_ON != 0
        controller.isAppearanceLightStatusBars = false
        window.addFlags(FLAG_KEEP_SCREEN_ON)
        onPauseOrDispose {
            controller.isAppearanceLightStatusBars = previousLightStatusBars
            if (!alreadyKeepingScreenOn) window.clearFlags(FLAG_KEEP_SCREEN_ON)
        }
    }
}
