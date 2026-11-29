package app.moomoo.app.feature.plans

import androidx.compose.runtime.Composable
import androidx.lifecycle.compose.LifecycleResumeEffect
import platform.UIKit.UIApplication

@Composable
internal actual fun MerchantDisplayEffect() {
    val application = UIApplication.sharedApplication
    LifecycleResumeEffect(application) {
        val previouslyDisabled = application.idleTimerDisabled
        application.idleTimerDisabled = true
        onPauseOrDispose { application.idleTimerDisabled = previouslyDisabled }
    }
}
