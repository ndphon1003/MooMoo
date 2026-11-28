package app.moomoo.app.feature.plans

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.moomoo.app.navigation.PlanTab
import app.moomoo.app.navigation.PocScreen
import app.moomoo.app.ui.components.MooCard
import app.moomoo.app.ui.components.MooTopBar
import app.moomoo.app.ui.components.PlaceholderSheet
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
                ChatShortcut("Tạo plan", ChatGlyph.Plus) { createPlan = true },
                ChatShortcut("Công nợ", ChatGlyph.Wallet, onOpenDebts),
                ChatShortcut("Nhắc trả tiền", ChatGlyph.Bell) { sheet = PocScreen.RequestPayment },
                ChatShortcut("Chuyển tiền", ChatGlyph.Transfer) { sheet = PocScreen.Transfer },
            )
        }
    }
    if (createPlan) {
        CreatePlanSheet(groupId, plans, onDismiss = { createPlan = false }, onCreated = {
            createPlan = false
            onOpenPlan(it)
        })
    }
    sheet?.let { PlaceholderSheet(it, onDismiss = { sheet = null }) }
}

@Composable
fun PlanScreen(
    planId: String,
    plans: PlanRepository,
    initialTab: PlanTab,
    setAiConsent: suspend (String, Boolean) -> Boolean,
    formatTime: (String) -> String,
    stageLabel: (String) -> String,
    onBack: () -> Unit,
    billsTab: @Composable (groupId: String) -> Unit,
) {
    val vm: PlanViewModel = viewModel(key = "plan-$planId") { PlanViewModel(plans, planId, setAiConsent) }
    val chat: ChatViewModel = viewModel(key = "plan-chat-$planId") { ChatViewModel(plans, Conversation.Plan(planId)) }
    val state by vm.state.collectAsStateWithLifecycle()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(vm, lifecycle) { lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) { vm.follow() } }

    val plan = state.plan
    var tab by rememberSaveable { mutableStateOf(initialTab) }
    var sheet by rememberSaveable { mutableStateOf<PocScreen?>(null) }
    Column(Modifier.fillMaxSize()) {
        MooTopBar(
            plan?.title ?: "Plan",
            subtitle = plan?.let { listOfNotNull(it.groupName, stageLabel(it.stage)).joinToString(" · ") },
            onBack = onBack,
            branded = false,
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
        PrimaryTabRow(selectedTabIndex = tab.ordinal, containerColor = MaterialTheme.colorScheme.surface) {
            Tab(tab == PlanTab.Chat, onClick = { tab = PlanTab.Chat }, text = { Text("Chat") })
            Tab(tab == PlanTab.Bills, onClick = { tab = PlanTab.Bills }, text = { Text("Hóa đơn") })
        }
        when (tab) {
            PlanTab.Chat -> {
                val active = plan.status == "ACTIVE"
                val ordering = plan.stage == "ORDERING"
                val buyer = plan.buyerMemberId == plan.myMemberId
                val action = when {
                    !active -> null
                    plan.stage == "NO_MENU" -> "Thêm menu" to { sheet = PocScreen.AddMenu }
                    ordering && plan.orderStatus == "DRAFT" -> "Duyệt đơn" to { sheet = PocScreen.DraftOrder }
                    ordering && buyer -> (if (state.requestingOrder) "Đang lên đơn…" else "Lên đơn") to vm::requestOrder
                    plan.stage == "ORDER_CONFIRMED" -> "Thêm hóa đơn" to { tab = PlanTab.Bills }
                    else -> null
                }
                if (action != null) {
                    MooCard(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text(stageLabel(plan.stage), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                            Button(onClick = action.second, enabled = !state.requestingOrder) { Text(action.first) }
                        }
                        state.orderError?.takeUnless { state.askingConsent }?.let {
                            Text(it, color = MaterialTheme.colorScheme.error)
                        }
                    }
                }
                Box(Modifier.weight(1f)) {
                    ChatConversation(chat, formatTime, canWrite = active) {
                        if (active) ChatShortcuts(
                            *listOfNotNull(
                                action?.takeUnless { state.requestingOrder }?.let { ChatShortcut(it.first, null, it.second) },
                                ChatShortcut("Nhắc trả tiền", ChatGlyph.Bell) { sheet = PocScreen.RequestPayment },
                                ChatShortcut("Chuyển tiền", ChatGlyph.Transfer) { sheet = PocScreen.Transfer },
                            ).toTypedArray(),
                        )
                    }
                }
            }
            PlanTab.Bills -> Box(Modifier.weight(1f)) { billsTab(plan.groupId) }
        }
    }
    if (plan != null && state.askingConsent) {
        ConsentSheet(plan, state.requestingOrder, state.orderError, vm::dismissConsent, vm::grantAndGenerate)
    }
    sheet?.let { PlaceholderSheet(it, onDismiss = { sheet = null }) }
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
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, bottom = 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("Cho phép trợ lý đọc chat?", style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
            val count = if (plan.userMessageCount in 1..200) "${plan.userMessageCount}" else "tối đa 200"
            Text("Trợ lý có thể đọc $count tin nhắn để lên đơn cho plan “${plan.title}”.", textAlign = TextAlign.Center)
            Text(
                "Quyền áp dụng cho cả nhóm. Mỗi lần lên đơn, trợ lý chỉ đọc chat của plan đang mở. Đơn lưu kết quả và liên kết tới tin gốc. Bạn có thể tắt quyền trong Thông tin nhóm.",
                textAlign = TextAlign.Center,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (!plan.canChangeAiConsent) Text("Chỉ chủ nhóm có thể cấp quyền.", color = MaterialTheme.colorScheme.onSurfaceVariant)
            error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedButton(onClick = onDismiss, enabled = !saving, modifier = Modifier.weight(1f)) { Text("Để sau") }
                if (plan.canChangeAiConsent) {
                    Button(onClick = onAllow, enabled = !saving, modifier = Modifier.weight(1f)) {
                        Text(if (saving) "Đang lưu…" else "Cho phép")
                    }
                }
            }
        }
    }
}
