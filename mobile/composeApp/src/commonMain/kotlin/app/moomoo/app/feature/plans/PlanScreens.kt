package app.moomoo.app.feature.plans

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.SecondaryTabRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.moomoo.app.feature.bills.BillsTab
import app.moomoo.shared.feature.bills.BillRepository
import app.moomoo.shared.feature.debts.PaymentRepository
import app.moomoo.shared.feature.bills.OrderItemRef
import app.moomoo.shared.feature.orders.OrderLine
import app.moomoo.app.feature.menus.AddMenuSheet
import app.moomoo.app.navigation.PlanTab
import app.moomoo.app.navigation.PocScreen
import app.moomoo.app.ui.components.MooCard
import app.moomoo.app.ui.components.MooGlyph
import app.moomoo.app.ui.components.MooIcon
import app.moomoo.app.ui.components.MooIconBadge
import app.moomoo.app.ui.components.PlaceholderSheet
import app.moomoo.app.feature.payments.PaymentSheets
import app.moomoo.shared.feature.groups.GroupRepository
import app.moomoo.shared.feature.menus.MenuRepository
import app.moomoo.shared.feature.menus.PlanMenu
import app.moomoo.app.feature.menus.ViewMenuSheet
import app.moomoo.shared.feature.orders.OrderRepository
import app.moomoo.shared.feature.plans.Conversation
import app.moomoo.shared.feature.plans.PlanDetail
import app.moomoo.shared.feature.plans.PlanRepository

@Composable
fun GroupChatScreen(
    groupId: String,
    group: GroupChatDetails?,
    plans: PlanRepository,
    formatTime: (String) -> String,
    chatDay: (String) -> String?,
    onBack: () -> Unit,
    onOpenPlan: (String) -> Unit,
    onOpenDebts: () -> Unit,
    onSwitchAccount: (() -> Unit)?,
    onNewPlanCard: () -> Unit,
    memberAvatars: @Composable () -> Unit,
    paymentSheets: PaymentSheets,
    onTransferDone: (paymentId: String) -> Unit,
) {
    val vm: ChatViewModel = viewModel(key = "group-chat-$groupId") { ChatViewModel(plans, Conversation.Group(groupId)) }
    var createPlan by rememberSaveable { mutableStateOf(false) }
    var sheet by rememberSaveable { mutableStateOf<PocScreen?>(null) }
    Column(Modifier.fillMaxSize()) {
        GroupChatHeader(group, onBack, onOpenDebts, memberAvatars)
        ChatConversation(
            vm,
            formatTime,
            onOpenPlan,
            group = group,
            chatDay = chatDay,
            onSwitchAccount = onSwitchAccount,
            onNewPlanCard = onNewPlanCard,
        ) {
            ChatShortcuts(
                ChatShortcut("Tạo plan", MooGlyph.Plus) { createPlan = true },
                ChatShortcut("Công nợ", MooGlyph.Wallet, onOpenDebts),
                ChatShortcut("Nhắc trả tiền", MooGlyph.Bell) { sheet = PocScreen.RequestPayment },
                ChatShortcut("Chuyển tiền", MooGlyph.Transfer) { sheet = PocScreen.Transfer },
            )
        }
    }
    if (createPlan) {
        CreatePlanSheet(groupId, plans, onDismiss = { createPlan = false }, onCreated = {
            createPlan = false
            onOpenPlan(it)
        })
    }
    PaymentSheet(sheet, group?.name.orEmpty(), planId = null, paymentSheets, onClose = { sheet = null }, onTransferDone)
}

/** Opens screen 19 or 21 for the shortcut the member tapped; [planId] tags requests sent from a plan chat. */
@Composable
private fun PaymentSheet(
    sheet: PocScreen?,
    groupName: String,
    planId: String?,
    paymentSheets: PaymentSheets,
    onClose: () -> Unit,
    onTransferDone: (paymentId: String) -> Unit,
) {
    when (sheet) {
        PocScreen.RequestPayment -> paymentSheets.request(groupName, planId, null, onClose, onClose)
        PocScreen.Transfer -> paymentSheets.transfer(groupName, null, onClose) { paymentId ->
            onClose()
            onTransferDone(paymentId)
        }
        null -> {}
        else -> PlaceholderSheet(sheet, onDismiss = onClose)
    }
}

@Composable
fun PlanScreen(
    planId: String,
    plans: PlanRepository,
    menus: MenuRepository,
    orders: OrderRepository,
    groups: GroupRepository,
    bills: BillRepository,
    payments: PaymentRepository,
    initialTab: PlanTab,
    formatTime: (String) -> String,
    stageLabel: (String) -> String,
    currentMember: ChatMember?,
    onSwitchAccount: (() -> Unit)?,
    showSampleMenu: Boolean,
    onOpenMerchant: (orderId: String, planTitle: String) -> Unit,
    onBack: () -> Unit,
    paymentSheets: (groupId: String) -> PaymentSheets,
    onTransferDone: (groupId: String, paymentId: String) -> Unit,
) {
    val vm: PlanViewModel = viewModel(key = "plan-$planId") { PlanViewModel(plans, orders, menus, groups, planId) }
    val chat: ChatViewModel = viewModel(key = "plan-chat-$planId") { ChatViewModel(plans, Conversation.Plan(planId)) }
    val state by vm.state.collectAsStateWithLifecycle()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(vm, lifecycle) { lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) { vm.follow() } }

    val plan = state.plan
    val order = state.order
    LaunchedEffect(order != null, plan?.groupId) { if (order != null) vm.loadMembers() }
    var tab by rememberSaveable { mutableStateOf(initialTab) }
    var addingMenu by rememberSaveable { mutableStateOf(false) }
    var viewingMenu by rememberSaveable { mutableStateOf(false) }
    var menuUpdated by rememberSaveable { mutableStateOf(false) }
    var editingMenu by remember { mutableStateOf<PlanMenu?>(null) }
    var reviewingOrder by rememberSaveable { mutableStateOf(false) }
    var sheet by rememberSaveable { mutableStateOf<PocScreen?>(null) }
    val openOrder: () -> Unit = { reviewingOrder = true }
    val openBills: () -> Unit = { tab = PlanTab.Bills }
    Column(Modifier.fillMaxSize()) {
        PlanHeader(
            plan?.title ?: "Plan",
            subtitle = plan?.let {
                val stage = when {
                    state.generating || order?.isDraft == true -> "Đang lên đơn"
                    order?.isConfirmed == true && it.stage == "ORDERING" -> "Chờ hóa đơn"
                    else -> stageLabel(it.stage)
                }
                listOfNotNull(it.groupName, stage).joinToString(" · ")
            },
            onBack = onBack,
        )
        if (plan == null) {
            Box(Modifier.fillMaxSize().padding(16.dp), contentAlignment = Alignment.Center) {
                val error = state.loadError
                if (error == null) {
                    CircularProgressIndicator()
                } else {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text(error, textAlign = TextAlign.Center)
                        Button(onClick = vm::refresh) { Text("Thử lại") }
                    }
                }
            }
            return@Column
        }
        val colors = MaterialTheme.colorScheme
        SecondaryTabRow(selectedTabIndex = tab.ordinal, containerColor = colors.surface, contentColor = colors.primary) {
            for ((item, label) in listOf(PlanTab.Chat to "Chat", PlanTab.Bills to "Hóa đơn")) {
                Tab(
                    selected = tab == item,
                    onClick = { tab = item },
                    text = { Text(label, fontWeight = if (tab == item) FontWeight.Bold else FontWeight.Medium) },
                    selectedContentColor = colors.primary,
                    unselectedContentColor = colors.onSurfaceVariant,
                )
            }
        }
        when (tab) {
            PlanTab.Chat -> {
                val active = plan.status == "ACTIVE"
                val noMenu = plan.stage == "NO_MENU"
                val showOrderBanner =
                    state.generating || order != null || state.orderFailed || state.needsRegeneration
                val canGenerate = plan.stage == "ORDERING" && state.canManageOrder && !showOrderBanner
                val action = when {
                    !active || showOrderBanner -> null
                    noMenu -> "Thêm menu" to { addingMenu = true }
                    canGenerate -> "Lên đơn" to { vm.requestOrder() }
                    plan.stage == "ORDER_CONFIRMED" -> "Thêm hóa đơn" to openBills
                    else -> null
                }
                val actionIcon = when {
                    noMenu -> MooGlyph.Attach
                    canGenerate -> MooGlyph.Sparkles
                    else -> null
                }
                if (showOrderBanner) {
                    OrderStageBanner(
                        state,
                        onOpen = openOrder,
                        onRetry = { vm.requestOrder() },
                        onMerchant = { order?.let { onOpenMerchant(it.id, plan.title) } },
                        onBill = openBills,
                    )
                } else if (action != null) {
                    PlanActionBanner(
                        title = if (noMenu) "Chưa có menu quán" else stageLabel(plan.stage),
                        subtitle = if (noMenu) "Thêm menu để trợ lý lên đơn." else null,
                        glyph = if (noMenu) MooGlyph.Menu else MooGlyph.Bowl,
                        actionLabel = action.first,
                        actionIcon = actionIcon,
                        enabled = !state.requestingOrder,
                        onAction = action.second,
                        error = state.orderError?.takeUnless { state.askingConsent },
                    )
                }
                val timeline: (@Composable () -> Unit)? =
                    if (state.generating || order != null) {
                        { OrderTimelineCard(state, openOrder) }
                    } else null
                Box(Modifier.weight(1f)) {
                    ChatConversation(
                        chat,
                        formatTime,
                        canWrite = active,
                        currentMember = currentMember,
                        showAttachment = true,
                        onSwitchAccount = onSwitchAccount,
                        timelineCard = timeline,
                    ) {
                        if (active) ChatShortcuts(
                            *listOfNotNull(
                                action?.takeUnless { state.requestingOrder }?.let {
                                    ChatShortcut(it.first, if (noMenu) MooGlyph.Menu else actionIcon, it.second)
                                },
                                if (!noMenu) ChatShortcut("Xem menu", MooGlyph.Menu) { viewingMenu = true } else null,
                                order?.takeUnless { state.generating }?.let {
                                    ChatShortcut(if (it.isDraft) "Duyệt đơn" else "Xem đơn", MooGlyph.Menu, openOrder)
                                },
                                if (order?.isConfirmed == true && state.canManageOrder && plan.stage in listOf("ORDERING", "ORDER_CONFIRMED")) {
                                    ChatShortcut("Thêm bill", MooGlyph.Menu, openBills)
                                } else null,
                                ChatShortcut("Nhắc trả tiền", MooGlyph.Bell) { sheet = PocScreen.RequestPayment },
                                ChatShortcut("Chuyển tiền", MooGlyph.Transfer) { sheet = PocScreen.Transfer },
                            ).toTypedArray(),
                        )
                    }
                }
            }
            PlanTab.Bills -> Box(Modifier.weight(1f)) {
                val confirmed = order?.takeIf { it.isConfirmed && (plan.confirmedOrderId == null || it.id == plan.confirmedOrderId) }
                val orderItems = remember(confirmed) { confirmed?.items.orEmpty().map { it.toBillRef() } }
                LaunchedEffect(plan.groupId) { vm.loadMembers() }
                BillsTab(
                    planId = planId,
                    repository = bills,
                    payments = payments,
                    groupId = plan.groupId,
                    myMemberId = plan.myMemberId,
                    merchantName = state.menus.firstNotNullOfOrNull { it.merchantName } ?: plan.title,
                    orderId = plan.confirmedOrderId ?: confirmed?.id,
                    order = orderItems,
                    members = state.members,
                    canAddBill = state.canManageOrder,
                    showSampleBill = showSampleMenu,
                    onPlanChanged = vm::refresh,
                    onRequestPayment = { sheet = PocScreen.RequestPayment },
                )
            }
        }
    }
    if (plan != null && state.askingConsent) {
        ConsentSheet(plan, state.requestingOrder, state.orderError, vm::dismissConsent, vm::grantAndGenerate)
    }
    if (addingMenu && plan?.status == "ACTIVE") {
        AddMenuSheet(
            planId = planId,
            menus = menus,
            showSampleMenu = showSampleMenu,
            onDismiss = { addingMenu = false },
            onSaved = {
                addingMenu = false
                vm.refresh()
            },
        )
    }
    if (viewingMenu && plan != null) {
        ViewMenuSheet(
            planId = planId,
            menus = menus,
            canEdit = plan.status == "ACTIVE",
            showUpdated = menuUpdated,
            onDismiss = { viewingMenu = false; menuUpdated = false },
            onEdit = { viewingMenu = false; menuUpdated = false; editingMenu = it },
        )
    }
    editingMenu?.takeIf { plan?.status == "ACTIVE" }?.let { menu ->
        AddMenuSheet(
            planId = planId,
            menus = menus,
            showSampleMenu = false,
            replacing = menu,
            onDismiss = { editingMenu = null; viewingMenu = true },
            onSaved = { editingMenu = null; menuUpdated = true; viewingMenu = true; vm.refresh() },
        )
    }
    if (reviewingOrder && order != null) {
        val chatState by chat.state.collectAsStateWithLifecycle()
        OrderReviewSheet(state, order, vm, chatState.messages, onDismiss = { reviewingOrder = false })
    }
    plan?.let { current ->
        PaymentSheet(sheet, current.groupName.orEmpty(), planId, paymentSheets(current.groupId), onClose = { sheet = null }) {
            onTransferDone(current.groupId, it)
        }
    }
}

@Composable
private fun PlanHeader(title: String, subtitle: String?, onBack: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().background(colors.surface).statusBarsPadding().padding(horizontal = 12.dp, vertical = 5.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        HeaderButton(MooGlyph.Back, "Quay lại", onBack)
        MooIconBadge(MooGlyph.Bowl, size = 36.dp)
        Column(Modifier.weight(1f)) {
            Text(
                title,
                style = MaterialTheme.typography.titleLarge.copy(fontSize = 20.sp, lineHeight = 24.sp),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (subtitle != null) {
                Text(subtitle, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun PlanActionBanner(
    title: String,
    subtitle: String?,
    glyph: MooGlyph,
    actionLabel: String,
    actionIcon: MooGlyph?,
    enabled: Boolean,
    onAction: () -> Unit,
    error: String?,
) {
    val colors = MaterialTheme.colorScheme
    Surface(color = colors.background) {
        MooCard(Modifier.padding(horizontal = 12.dp, vertical = 6.dp)) {
            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                MooIconBadge(glyph, size = 32.dp, iconSize = 17.dp)
                Column(Modifier.weight(1f)) {
                    Text(title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold)
                    if (subtitle != null) {
                        Text(subtitle, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
                    }
                }
                Button(onClick = onAction, enabled = enabled) {
                    if (actionIcon != null) MooIcon(actionIcon, LocalContentColor.current, 16.dp)
                    Text(actionLabel, Modifier.padding(start = if (actionIcon != null) 6.dp else 0.dp))
                }
            }
            error?.let { Text(it, color = colors.error) }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ConsentSheet(
    plan: PlanDetail,
    saving: Boolean,
    error: String?,
    onDismiss: () -> Unit,
    onAllow: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = colors.surface,
        dragHandle = null,
    ) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(top = 8.dp, bottom = 12.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(Modifier.fillMaxWidth().padding(horizontal = 8.dp), contentAlignment = Alignment.Center) {
                Text(
                    "Cho phép trợ lý đọc chat?",
                    Modifier.padding(horizontal = 50.dp),
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    textAlign = TextAlign.Center,
                )
                Box(Modifier.align(Alignment.CenterEnd)) { HeaderButton(MooGlyph.Close, "Đóng", onDismiss) }
            }
            MooIconBadge(MooGlyph.Shield, size = 58.dp, iconSize = 24.dp)
            Column(
                Modifier.fillMaxWidth().padding(start = 24.dp, end = 24.dp, top = 12.dp, bottom = 18.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                val count = if (plan.userMessageCount in 1..200) "${plan.userMessageCount}" else "tối đa 200"
                Text(
                    "Trợ lý sẽ đọc $count tin nhắn trong plan “${plan.title}”",
                    style = MaterialTheme.typography.bodyLarge,
                    fontWeight = FontWeight.Bold,
                    textAlign = TextAlign.Center,
                )
                Text(
                    "Quyền áp dụng cho cả nhóm. Mỗi lần lên đơn, trợ lý chỉ đọc chat của plan đang mở. Đơn lưu kết quả và liên kết tới tin gốc. Bạn có thể tắt quyền trong Thông tin nhóm.",
                    style = MaterialTheme.typography.bodyMedium,
                    textAlign = TextAlign.Center,
                    color = colors.onSurfaceVariant,
                )
                if (!plan.canChangeAiConsent) {
                    Text("Chỉ chủ nhóm có thể cấp quyền.", style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
                }
                error?.let { Text(it, color = colors.error, textAlign = TextAlign.Center) }
            }
            HorizontalDivider()
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                OutlinedButton(
                    onClick = onDismiss,
                    enabled = !saving,
                    modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                ) { Text("Để sau", color = colors.onSurface) }
                if (plan.canChangeAiConsent) {
                    Button(
                        onClick = onAllow,
                        enabled = !saving,
                        modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                    ) { Text(if (saving) "Đang lưu…" else "Cho phép") }
                }
            }
        }
    }
}

/** The approved line as the bill editor names it: item and printed options, as the backend compares them. */
private fun OrderLine.toBillRef() = OrderItemRef(
    id = id,
    memberId = memberId,
    name = (listOf(itemName) + selectedOptions.map { it.name }).joinToString(" - "),
    quantity = quantity,
    totalPrice = totalPrice.toLongOrNull() ?: 0,
)
