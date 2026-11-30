package app.moomoo.app

import app.moomoo.shared.core.network.ApiClient
import app.moomoo.shared.core.session.InMemorySessionStorage
import app.moomoo.shared.core.session.SessionStorage
import app.moomoo.shared.core.session.SessionStore
import app.moomoo.shared.feature.bills.BillRepository
import app.moomoo.shared.feature.debts.DebtRepository
import app.moomoo.shared.feature.debts.PaymentRepository
import app.moomoo.shared.feature.groups.GroupRepository
import app.moomoo.shared.feature.home.HomeTaskRepository
import app.moomoo.shared.feature.menus.MenuRepository
import app.moomoo.shared.feature.orders.OrderRepository
import app.moomoo.shared.feature.plans.PlanRepository
import app.moomoo.shared.feature.status.ServerStatusRepository
import app.moomoo.shared.feature.users.AuthRepository
import app.moomoo.shared.feature.users.ProfileRepository

/**
 * Creates the app's long-lived objects once and hands them to screens.
 * Adding a feature: create its repository in `shared/feature/<name>`, then add one line here.
 */
class AppContainer(
    val apiBaseUrl: String,
    /** Password of the seeded demo accounts, from the build (blank: the login screen asks for it). */
    val demoPassword: String = "",
    /** Where the session survives app restarts (Keystore on Android, Keychain on iOS). */
    sessionStorage: SessionStorage = InMemorySessionStorage(),
) {
    val sessions = SessionStore(sessionStorage)

    // Every request carries the signed-in member's token (see SessionStore). A 401 means the token
    // expired or was rejected: forget it, and AppNavHost goes back to the login screen.
    private val api = ApiClient(apiBaseUrl, authToken = { sessions.token }, onUnauthorized = { sessions.signOut() })

    val serverStatus = ServerStatusRepository(api)
    val auth = AuthRepository(api, sessions)
    val profiles = ProfileRepository(api, sessions)
    val groups = GroupRepository(api)
    val debts = DebtRepository(api)
    val payments = PaymentRepository(api)
    val plans = PlanRepository(api)
    val menus = MenuRepository(api)
    val orders = OrderRepository(api)
    val bills = BillRepository(api)
    val homeTasks = HomeTaskRepository(api, groups)
}
