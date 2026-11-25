package app.moomoo.app

import app.moomoo.shared.core.network.ApiClient
import app.moomoo.shared.core.session.SessionStore
import app.moomoo.shared.feature.status.ServerStatusRepository
import app.moomoo.shared.feature.users.AuthRepository

/**
 * Creates the app's long-lived objects once and hands them to screens.
 * Adding a feature: create its repository in `shared/feature/<name>`, then add one line here.
 */
class AppContainer(
    val apiBaseUrl: String,
) {
    val sessions = SessionStore()

    // Every request carries the signed-in member's token (see SessionStore).
    private val api = ApiClient(apiBaseUrl, authToken = { sessions.token })

    val serverStatus = ServerStatusRepository(api)
    val auth = AuthRepository(sessions)
}
