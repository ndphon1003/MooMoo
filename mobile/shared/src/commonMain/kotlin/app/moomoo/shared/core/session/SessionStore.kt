package app.moomoo.shared.core.session

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable

/**
 * Who is using the app. [userId] is the API's user UUID (not a group member ID).
 * [token] is the API's access JWT and goes into every API call as a Bearer token.
 * [expiresAtMillis] is when the API said the token stops working (epoch ms), 0 if unknown.
 * [isDemo]: signed in from the demo account picker, so the app may offer switching accounts.
 */
@Serializable
data class Session(
    val userId: String,
    val displayName: String,
    val token: String,
    val expiresAtMillis: Long = 0,
    val isDemo: Boolean = false,
) {
    fun isExpired(nowMillis: Long): Boolean = expiresAtMillis in 1..nowMillis
}

/**
 * Holds the signed-in member for the whole app. ApiClient reads [token] on every request.
 * Every change is written to [storage] (Keystore on Android, Keychain on iOS), so the member stays
 * signed in after the app is closed. A saved session whose token has expired is dropped on start.
 */
class SessionStore(
    private val storage: SessionStorage = InMemorySessionStorage(),
    private val now: () -> Long = ::currentTimeMillis,
) {
    private val _current = MutableStateFlow(restore())
    val current: StateFlow<Session?> = _current.asStateFlow()

    val token: String? get() = _current.value?.token

    fun signIn(session: Session) {
        storage.save(session)
        _current.value = session
    }

    /** The member renamed themselves (US-02): keep the same token, show the new name everywhere. */
    fun rename(displayName: String) {
        val session = _current.value ?: return
        signIn(session.copy(displayName = displayName))
    }

    fun signOut() {
        storage.clear()
        _current.value = null
    }

    private fun restore(): Session? {
        val saved = runCatching { storage.load() }.getOrNull() ?: return null
        if (!saved.isExpired(now())) return saved
        storage.clear()
        return null
    }
}
