package app.moomoo.shared.core.session

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Who is using the app. [userId] is the API's user UUID (not a group member ID).
 * [token] is the API's access JWT and goes into every API call as a Bearer token.
 */
data class Session(
    val userId: String,
    val displayName: String,
    val token: String,
)

/**
 * Holds the signed-in member for the whole app. ApiClient reads [token] on every request.
 * In memory only for now: US-01 (#23) adds saving it with secure storage (expect/actual).
 */
class SessionStore {
    private val _current = MutableStateFlow<Session?>(null)
    val current: StateFlow<Session?> = _current.asStateFlow()

    val token: String? get() = _current.value?.token

    fun signIn(session: Session) {
        _current.value = session
    }

    fun signOut() {
        _current.value = null
    }
}
