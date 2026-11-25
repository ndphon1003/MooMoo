package app.moomoo.shared.feature.users

import app.moomoo.shared.core.session.Session
import app.moomoo.shared.core.session.SessionStore

/** A seeded demo account the judges can pick (US-01, #23). */
data class DemoAccount(
    val memberId: String,
    val displayName: String,
)

/**
 * Sign-in for the demo. Until the API has its login route (US-01 Backend), signing in only
 * stores a local session so the rest of the app can be built.
 *
 * TODO(US-01): load accounts from the API, POST the choice, keep the token the server returns.
 */
class AuthRepository(private val sessions: SessionStore) {
    fun demoAccounts(): List<DemoAccount> =
        listOf(
            DemoAccount("demo-phon", "Phôn"),
            DemoAccount("demo-vu", "Vũ"),
            DemoAccount("demo-thao", "Thảo"),
            DemoAccount("demo-judge", "Giám khảo"),
        )

    fun signIn(account: DemoAccount) {
        sessions.signIn(Session(account.memberId, account.displayName, token = "local-${account.memberId}"))
    }

    fun signOut() = sessions.signOut()
}
