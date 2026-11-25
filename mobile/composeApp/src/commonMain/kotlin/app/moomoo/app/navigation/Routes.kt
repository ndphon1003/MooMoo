package app.moomoo.app.navigation

import kotlinx.serialization.Serializable

/**
 * Every full screen the app can navigate to (type-safe Navigation Compose).
 * Bottom sheets are not routes: a screen opens them itself.
 * IDs are the API's ids (strings) so a route can be opened from a deep link or a notification later.
 * Add a screen: a `@Serializable` entry here + one `composable<Route.X>` in AppNavHost.
 */
sealed interface Route {
    /** For developers: the API status check. */
    @Serializable data object DevTools : Route
}
