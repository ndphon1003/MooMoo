package app.moomoo.shared.feature.users

import app.moomoo.shared.core.network.ApiClient
import app.moomoo.shared.core.session.Session
import app.moomoo.shared.core.session.SessionStore
import app.moomoo.shared.core.session.currentTimeMillis
import kotlinx.serialization.Serializable

/** A seeded demo account the judges can pick (US-01, #23). From `GET /api/auth/demo-accounts`. */
@Serializable
data class DemoAccount(
    val id: String,
    val displayName: String,
    val phoneNumber: String,
    /** The avatar letter the member chose (US-02), so the picker shows the same avatar as everywhere else. */
    val avatarKey: String? = null,
)

@Serializable
internal data class LoginRequest(val phoneNumber: String, val password: String)

@Serializable
internal data class RegisterRequest(val displayName: String, val phoneNumber: String, val password: String)

/** `POST /api/auth/login` answer (apps/api/src/features/users/service.ts). Extra profile fields are ignored. */
@Serializable
internal data class AuthResponse(
    val user: User,
    val accessToken: String,
    val tokenType: String = "Bearer",
    val expiresIn: Long = 0,
) {
    @Serializable
    data class User(val id: String, val displayName: String)
}

/**
 * Sign-in against the API (US-01). In demo mode the app lists the seeded demo accounts and signs in as
 * one with the shared demo password; otherwise the member types their phone number and password.
 * Both use `POST /api/auth/login`; the JWT goes into [SessionStore], so every later call carries it.
 *
 * Errors come out as [app.moomoo.shared.core.network.ApiException]: `not_found` from [demoAccounts]
 * means the server is not in demo mode, `unauthorized` from [signIn] means a wrong demo password.
 */
class AuthRepository(
    private val api: ApiClient,
    private val sessions: SessionStore,
) {
    suspend fun demoAccounts(): List<DemoAccount> = api.get("api/auth/demo-accounts")

    /** Signs in as a demo account (demo mode only). The session is marked so the app can offer switching. */
    suspend fun signIn(
        account: DemoAccount,
        password: String,
    ): Session = login(account.phoneNumber, password, isDemo = true)

    /** Ordinary sign-in with the member's own phone number (`0…` or `+84…`) and password. */
    suspend fun signIn(
        phoneNumber: String,
        password: String,
    ): Session = login(phoneNumber.trim(), password, isDemo = false)

    /**
     * Creates an account (`POST /api/auth/register`) and signs in as it. The API answers 409 when the
     * phone number is taken, 400 when the password is not 12–128 characters. Its wallet is created by the server.
     */
    suspend fun register(
        displayName: String,
        phoneNumber: String,
        password: String,
    ): Session {
        val auth: AuthResponse =
            api.post("api/auth/register", RegisterRequest(displayName.trim(), phoneNumber.trim(), password))
        return keep(auth, isDemo = false)
    }

    private suspend fun login(
        phoneNumber: String,
        password: String,
        isDemo: Boolean,
    ): Session {
        val auth: AuthResponse = api.post("api/auth/login", LoginRequest(phoneNumber, password))
        return keep(auth, isDemo)
    }

    private fun keep(
        auth: AuthResponse,
        isDemo: Boolean,
    ): Session {
        val expiresAt = if (auth.expiresIn > 0) currentTimeMillis() + auth.expiresIn * 1000 else 0
        val session = Session(auth.user.id, auth.user.displayName, auth.accessToken, expiresAt, isDemo)
        sessions.signIn(session)
        return session
    }

    /** The API keeps no session: signing out only forgets the token here. */
    fun signOut() = sessions.signOut()
}
