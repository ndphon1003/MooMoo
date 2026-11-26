package app.moomoo.app.navigation

import androidx.compose.runtime.Composable
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import app.moomoo.app.AppContainer
import app.moomoo.app.feature.status.DevToolsScreen

/**
 * The app's navigation graph: one `composable<Route.X>` per full screen.
 * Screens get plain callbacks (onBack, onOpenX), never the NavController, so they stay easy to preview and test.
 */
@Composable
fun AppNavHost(
    container: AppContainer,
    nav: NavHostController = rememberNavController(),
) {
    NavHost(nav, startDestination = Route.DevTools) {
        composable<Route.DevTools> {
            DevToolsScreen(container.serverStatus, container.apiBaseUrl, onBack = null)
        }
    }
}
