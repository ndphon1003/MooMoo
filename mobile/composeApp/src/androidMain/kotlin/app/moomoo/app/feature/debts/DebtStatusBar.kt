package app.moomoo.app.feature.debts

import android.view.Window
import androidx.activity.compose.LocalActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.core.view.WindowCompat
import java.util.WeakHashMap

private data class StatusBarOwners(var count: Int, val previous: Boolean)
private val owners = WeakHashMap<Window, StatusBarOwners>()

/** Multiple branded screens can overlap during navigation; restore only after the last closes. */
@Composable
internal actual fun DebtStatusBar() {
    val window = LocalActivity.current?.window ?: return
    DisposableEffect(window) {
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        val existing = owners[window]
        if (existing == null) owners[window] = StatusBarOwners(1, controller.isAppearanceLightStatusBars)
        else existing.count++
        controller.isAppearanceLightStatusBars = false
        onDispose {
            val current = owners[window]
            if (current != null && --current.count == 0) {
                controller.isAppearanceLightStatusBars = current.previous
                owners.remove(window)
            }
        }
    }
}
