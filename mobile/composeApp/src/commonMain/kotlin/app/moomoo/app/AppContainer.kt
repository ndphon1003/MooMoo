package app.moomoo.app

import app.moomoo.shared.core.network.ApiClient
import app.moomoo.shared.feature.status.ServerStatusRepository

/**
 * Creates the app's long-lived objects once and hands them to screens.
 * Adding a feature: create its repository in `shared/feature/<name>`, then add one line here.
 */
class AppContainer(
    val apiBaseUrl: String,
) {
    private val api = ApiClient(apiBaseUrl)

    val serverStatus = ServerStatusRepository(api)
}
