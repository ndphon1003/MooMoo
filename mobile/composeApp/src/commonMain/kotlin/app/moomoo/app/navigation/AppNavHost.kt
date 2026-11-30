package app.moomoo.app.navigation

import androidx.compose.runtime.Composable
import kotlinx.coroutines.CancellationException
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import app.moomoo.app.AppContainer
import app.moomoo.app.feature.home.HomeScreen
import app.moomoo.app.feature.debts.DebtsScreen
import app.moomoo.app.feature.debts.SourceBillScreen
import app.moomoo.app.feature.groups.CreateGroupSheet
import app.moomoo.app.feature.groups.GroupInfoScreen
import app.moomoo.app.feature.groups.GroupScreen
import app.moomoo.app.feature.groups.GroupViewModel
import app.moomoo.app.feature.groups.JoinGroupScreen
import app.moomoo.app.feature.groups.StackedAvatars
import app.moomoo.shared.feature.groups.InviteCode
import app.moomoo.shared.feature.groups.GroupText
import app.moomoo.shared.feature.home.HomeTask
import kotlinx.coroutines.flow.MutableStateFlow
import androidx.navigation.compose.currentBackStackEntryAsState
import app.moomoo.app.feature.payments.TransferDoneScreen
import app.moomoo.app.feature.payments.paymentSheets
import app.moomoo.app.feature.plans.GroupChatScreen
import app.moomoo.app.feature.plans.GroupChatDetails
import app.moomoo.app.feature.plans.ChatMember
import app.moomoo.app.feature.plans.ChatPlanPreview
import app.moomoo.app.feature.plans.CreatePlanSheet
import app.moomoo.app.feature.plans.PlanScreen
import app.moomoo.app.feature.plans.MerchantOrderScreen
import app.moomoo.app.feature.status.DevToolsScreen
import app.moomoo.app.feature.users.LoginScreen
import app.moomoo.app.feature.users.ProfileScreen
import app.moomoo.app.feature.users.SwitchAccountSheet
import kotlin.math.abs

/**
 * The app's navigation graph: one `composable<Route.X>` per full screen.
 * Screens get plain callbacks (onBack, onOpenX), never the NavController, so they stay easy to preview and test.
 */
@Composable
fun AppNavHost(
    container: AppContainer,
    inviteLink: MutableStateFlow<String?> = remember { MutableStateFlow(null) },
    nav: NavHostController = rememberNavController(),
) {
    val session by container.sessions.current.collectAsStateWithLifecycle()
    val profile by container.profiles.profile.collectAsStateWithLifecycle()
    // Decided once: changing startDestination later would rebuild the graph. Sign-in/out navigate instead.
    val start: Route = remember { if (container.sessions.current.value == null) Route.Login else Route.Home }

    // Signed out from anywhere (button, or a 401 because the token expired): back to the login screen.
    LaunchedEffect(session == null) {
        val here = nav.currentBackStackEntry?.destination
        if (session == null && here != null && !here.hasRoute<Route.Login>()) {
            nav.navigate(Route.Login) { popUpTo(nav.graph.id) { inclusive = true } }
        }
    }

    // GR-03: an invite link opens the join screen, once someone is signed in (it waits on the login screen).
    val link by inviteLink.collectAsStateWithLifecycle()
    val here by nav.currentBackStackEntryAsState()
    LaunchedEffect(link, session?.userId, here?.destination) {
        val pending = link ?: return@LaunchedEffect
        val destination = here?.destination ?: return@LaunchedEffect
        if (session == null || destination.hasRoute<Route.Login>()) return@LaunchedEffect
        inviteLink.value = null
        InviteCode.find(pending)?.let { nav.navigate(Route.JoinGroup(it)) }
    }

    NavHost(nav, startDestination = start) {
        composable<Route.Login> {
            LoginScreen(
                auth = container.auth,
                demoPassword = container.demoPassword,
                onSignedIn = { nav.navigate(Route.Home) { popUpTo<Route.Login> { inclusive = true } } },
                onDevTools = { nav.navigate(Route.DevTools) },
            )
        }
        composable<Route.Home> {
            var switching by rememberSaveable { mutableStateOf(false) }
            // > 0: the create-group sheet is open; each open gets a new number, so it starts with an empty form.
            var creatingGroup by rememberSaveable { mutableStateOf(0) }
            var groupsError by remember { mutableStateOf<String?>(null) }
            val groups by container.groups.groups.collectAsStateWithLifecycle()
            // Load the member's chosen avatar for the top bar; it is refreshed again after switching account.
            LaunchedEffect(session?.userId) {
                if (session != null) {
                    try {
                        container.profiles.refresh()
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        // Offline or the API is down: the avatar falls back to the first letter of the name.
                    }
                }
            }
            // The member's groups; another member's list must never show after switching account.
            LaunchedEffect(session?.userId) {
                container.groups.clear()
                container.homeTasks.clear()
                container.payments.clear()
                container.menus.clear()
                groupsError = null
                if (session != null) {
                    try {
                        container.groups.refresh()
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        groupsError = "Không tải được danh sách nhóm. Kiểm tra kết nối rồi mở lại."
                    }
                    try {
                        container.homeTasks.refresh()
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        // DS-02: without tasks the "Việc cần làm" block just stays hidden.
                    }
                }
            }
            val tasks by container.homeTasks.tasks.collectAsStateWithLifecycle(null)
            HomeScreen(
                memberName = session?.displayName.orEmpty(),
                memberId = session?.userId.orEmpty(),
                memberAvatarKey = profile?.takeIf { it.id == session?.userId }?.avatarKey,
                onOpenProfile = { nav.navigate(Route.Profile) },
                groups = groups,
                groupsError = groupsError,
                onCreateGroup = { creatingGroup = abs(creatingGroup) + 1 },
                onOpenGroup = { nav.navigate(Route.Group(it)) },
                tasks = tasks,
                onOpenTask = { task ->
                    when (task) {
                        is HomeTask.OpenPlan -> nav.navigate(Route.Plan(task.planId))
                        // 20 Công nợ: where reminding and paying happen (PM-01 / PM-02).
                        is HomeTask.Collect, is HomeTask.Pay -> nav.navigate(Route.Debts(task.groupId))
                    }
                },
                onJoinGroup = { nav.navigate(Route.JoinGroup()) },
                onDevTools = { nav.navigate(Route.DevTools) },
                canSwitchAccount = session?.isDemo == true,
                onSwitchAccount = { switching = true },
                // AppNavHost sends a signed-out app back to the login screen.
                onSignOut = { container.auth.signOut() },
            )
            if (creatingGroup > 0 && session != null) {
                CreateGroupSheet(
                    groups = container.groups,
                    auth = container.auth,
                    myUserId = session?.userId,
                    myPhone = profile?.takeIf { it.id == session?.userId }?.phoneNumber,
                    myName = session?.displayName.orEmpty(),
                    demo = session?.isDemo == true,
                    formId = creatingGroup,
                    // The repository already put the new group at the top of the list.
                    onCreated = { creatingGroup = -creatingGroup },
                    onDismiss = { creatingGroup = -creatingGroup },
                )
            }
            // Switching accounts without a password is for the synthetic demo accounts only.
            if (switching && session?.isDemo == true) {
                SwitchAccountSheet(
                    auth = container.auth,
                    demoPassword = container.demoPassword,
                    currentUserId = session?.userId,
                    // The session changes in place; Home re-renders with the new name.
                    onSwitched = { switching = false },
                    // AppNavHost sends a signed-out app back to the login screen.
                    onSignOut = {
                        switching = false
                        container.auth.signOut()
                    },
                    onDismiss = { switching = false },
                )
            }
        }
        composable<Route.Profile> {
            ProfileScreen(
                profiles = container.profiles,
                onBack = { nav.popBackStack() },
                // AppNavHost sends a signed-out app back to the login screen.
                onSignOut = { container.auth.signOut() },
            )
        }
        composable<Route.Group> { entry ->
            val groupId = entry.toRoute<Route.Group>().groupId
            GroupScreen(
                groupId = groupId,
                groups = container.groups,
                onBack = { nav.popBackStack() },
                onOpenChat = { nav.navigate(Route.GroupChat(groupId)) },
                onOpenInfo = { nav.navigate(Route.GroupInfo(groupId)) },
                onOpenDebts = { nav.navigate(Route.Debts(groupId)) },
                onOpenPlan = { planId -> nav.navigate(Route.Plan(planId)) },
                onTransferDone = { paymentId -> nav.navigate(Route.TransferDone(groupId, paymentId)) },
                paymentSheets = paymentSheets(groupId, container.debts, container.payments, container.profiles),
                createPlanSheet = { onDismiss, onCreated ->
                    CreatePlanSheet(groupId, container.plans, onDismiss, onCreated)
                },
            )
        }
        composable<Route.GroupChat> { entry ->
            val groupId = entry.toRoute<Route.GroupChat>().groupId
            var switching by rememberSaveable { mutableStateOf(false) }
            val groupVm: GroupViewModel = viewModel(key = "group-chat-header-$groupId") {
                GroupViewModel(container.groups, groupId)
            }
            val groupState by groupVm.state.collectAsStateWithLifecycle()
            val group = groupState.group
            val canSwitch = session?.isDemo == true
            LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
                if (groupVm.state.value.group != null && !groupVm.state.value.loading) groupVm.load()
            }
            GroupChatScreen(
                groupId = groupId,
                group = group?.let { detail ->
                    GroupChatDetails(
                        detail.name,
                        detail.memberCount,
                        detail.members.associate { it.memberId to ChatMember(it.userId, it.displayName, it.avatarKey) },
                        detail.plans.associate { it.id to ChatPlanPreview(GroupText.stageLabel(it), it.messageCount, it.progress) },
                    )
                },
                plans = container.plans,
                formatTime = GroupText::chatTime,
                chatDay = GroupText::chatDay,
                onBack = { nav.popBackStack() },
                onOpenPlan = { nav.navigate(Route.Plan(it)) },
                onOpenDebts = { nav.navigate(Route.Debts(groupId)) },
                paymentSheets = paymentSheets(groupId, container.debts, container.payments, container.profiles),
                onTransferDone = { paymentId -> nav.navigate(Route.TransferDone(groupId, paymentId)) },
                onSwitchAccount = if (canSwitch) { { switching = true } } else null,
                onNewPlanCard = { groupVm.load() },
                memberAvatars = {
                    if (group != null) StackedAvatars(group.members, group.name, group.id, size = 22)
                },
            )
            if (switching && canSwitch) {
                SwitchAccountSheet(
                    auth = container.auth,
                    demoPassword = container.demoPassword,
                    currentUserId = session?.userId,
                    onSwitched = {
                        switching = false
                        container.groups.clear()
                        container.homeTasks.clear()
                        // Re-enter with a fresh chat cursor, draft, and membership check for the new account.
                        nav.navigate(Route.Home) { popUpTo(nav.graph.id) { inclusive = true } }
                        nav.navigate(Route.Group(groupId))
                        nav.navigate(Route.GroupChat(groupId))
                    },
                    onSignOut = { container.auth.signOut() },
                    onDismiss = { switching = false },
                )
            }
        }
        composable<Route.GroupInfo> { entry ->
            val groupId = entry.toRoute<Route.GroupInfo>().groupId
            GroupInfoScreen(
                groupId = groupId,
                groups = container.groups,
                onBack = { nav.popBackStack() },
                onOpenDebts = { nav.navigate(Route.Debts(groupId)) },
                onLeft = {
                    container.homeTasks.clear()
                    nav.navigate(Route.Home) { popUpTo(nav.graph.id) { inclusive = true } }
                },
            )
        }
        composable<Route.JoinGroup> { entry ->
            JoinGroupScreen(
                code = entry.toRoute<Route.JoinGroup>().code,
                groups = container.groups,
                onBack = { nav.popBackStack() },
                // The join screen is done once the member is in: back from the group goes Home.
                onOpenGroup = { groupId ->
                    nav.navigate(Route.Group(groupId)) { popUpTo<Route.JoinGroup> { inclusive = true } }
                },
            )
        }
        composable<Route.Plan> { entry ->
            val route = entry.toRoute<Route.Plan>()
            var switching by rememberSaveable { mutableStateOf(false) }
            val isDemo = session?.isDemo == true
            PlanScreen(
                planId = route.planId,
                plans = container.plans,
                menus = container.menus,
                orders = container.orders,
                groups = container.groups,
                bills = container.bills,
                payments = container.payments,
                initialTab = route.tab,
                formatTime = { GroupText.shortTime(it) },
                stageLabel = GroupText::stageLabel,
                currentMember = session?.let { member ->
                    ChatMember(member.userId, member.displayName, profile?.takeIf { it.id == member.userId }?.avatarKey)
                },
                onSwitchAccount = if (isDemo) { { switching = true } } else null,
                showSampleMenu = isDemo,
                onOpenMerchant = { orderId, planTitle ->
                    nav.navigate(Route.MerchantOrder(route.planId, orderId, planTitle)) { launchSingleTop = true }
                },
                onBack = { nav.popBackStack() },
                paymentSheets = { groupId -> paymentSheets(groupId, container.debts, container.payments, container.profiles) },
                onTransferDone = { groupId, paymentId -> nav.navigate(Route.TransferDone(groupId, paymentId)) },
            )
            if (switching && isDemo) {
                SwitchAccountSheet(
                    auth = container.auth,
                    demoPassword = container.demoPassword,
                    currentUserId = session?.userId,
                    onSwitched = {
                        switching = false
                        container.groups.clear()
                        container.homeTasks.clear()
                        // Restart plan and chat with the new account's membership and cursors.
                        nav.navigate(Route.Home) { popUpTo(nav.graph.id) { inclusive = true } }
                        nav.navigate(route)
                    },
                    onSignOut = { container.auth.signOut() },
                    onDismiss = { switching = false },
                )
            }
        }
        composable<Route.MerchantOrder> { entry ->
            val route = entry.toRoute<Route.MerchantOrder>()
            MerchantOrderScreen(
                planId = route.planId,
                orderId = route.orderId,
                planTitle = route.planTitle,
                orders = container.orders,
                onClose = { nav.popBackStack() },
            )
        }
        composable<Route.Debts> { entry ->
            val groupId = entry.toRoute<Route.Debts>().groupId
            DebtsScreen(
                groupId = groupId,
                groups = container.groups,
                debts = container.debts,
                payments = container.payments,
                paymentSheets = paymentSheets(groupId, container.debts, container.payments, container.profiles),
                onOpenBill = { billId -> nav.navigate(Route.SourceBill(groupId, billId)) },
                onTransferDone = { paymentId -> nav.navigate(Route.TransferDone(groupId, paymentId)) },
                onBack = { nav.popBackStack() },
            )
        }
        composable<Route.SourceBill> { entry ->
            val route = entry.toRoute<Route.SourceBill>()
            SourceBillScreen(route.groupId, route.billId, container.debts, onBack = { nav.popBackStack() })
        }
        composable<Route.TransferDone> { entry ->
            val route = entry.toRoute<Route.TransferDone>()
            TransferDoneScreen(
                groupId = route.groupId,
                paymentId = route.paymentId,
                payments = container.payments,
                onHome = { nav.popBackStack<Route.Home>(inclusive = false) },
                // Back to the group page; it reloads balances on resume, so the debt is already updated.
                onGroup = {
                    if (!nav.popBackStack(Route.Group(route.groupId), inclusive = false)) {
                        nav.navigate(Route.Group(route.groupId)) { popUpTo<Route.Home>() }
                    }
                },
            )
        }
        composable<Route.DevTools> {
            DevToolsScreen(container.serverStatus, container.apiBaseUrl, onBack = { nav.popBackStack() })
        }
    }
}
