package app.moomoo.app.feature.groups

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.moomoo.app.navigation.PocScreen
import app.moomoo.app.ui.components.MemberAvatar
import app.moomoo.app.ui.components.MooCard
import app.moomoo.app.ui.components.MooTopBar
import app.moomoo.app.ui.components.PlaceholderBody
import app.moomoo.app.ui.components.PlaceholderLink
import app.moomoo.app.ui.components.PlaceholderSheet
import app.moomoo.app.ui.components.RoundButton
import app.moomoo.app.ui.components.SectionHeader
import app.moomoo.app.ui.theme.MooMooTheme
import app.moomoo.shared.core.money.Vnd
import app.moomoo.shared.core.money.formatVnd
import app.moomoo.shared.feature.groups.GroupActivity
import app.moomoo.shared.feature.groups.GroupDetail
import app.moomoo.shared.feature.groups.GroupPlan
import app.moomoo.shared.feature.groups.GroupRepository
import app.moomoo.shared.feature.groups.GroupText

/**
 * 02 Trang nhóm (GR-02 #96): the member's balance in the group, quick actions (chat with unread
 * badge, create plan, remind, transfer), the latest message, the group's plans and recent activity.
 * Create plan, remind and transfer belong to CP-01 / PM-01 / PM-02; until then they open placeholders.
 */
@Composable
fun GroupScreen(
    groupId: String,
    groups: GroupRepository,
    onBack: () -> Unit,
    onOpenChat: () -> Unit,
    onOpenInfo: () -> Unit,
    onOpenDebts: () -> Unit,
    onOpenPlan: (planId: String) -> Unit,
    onTransferDone: () -> Unit,
    vm: GroupViewModel = viewModel(key = "group-$groupId") { GroupViewModel(groups, groupId) },
) {
    val state by vm.state.collectAsStateWithLifecycle()
    val group = state.group
    var sheet by rememberSaveable { mutableStateOf<PocScreen?>(null) }
    var creatingPlan by rememberSaveable { mutableStateOf(false) }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        if (group == null) {
            MooTopBar("Nhóm", onBack = onBack)
            Column(
                Modifier.fillMaxSize().padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
            ) {
                if (state.loading) {
                    CircularProgressIndicator()
                } else {
                    Text(state.error ?: "", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    if (state.notFound) {
                        Button(onClick = onBack) { Text("Quay lại") }
                    } else {
                        Button(onClick = vm::load) { Text("Thử lại") }
                    }
                }
            }
            return@Column
        }

        GroupHeader(group, onBack = onBack, onOpenInfo = onOpenInfo, onOpenChat = onOpenChat)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).navigationBarsPadding(),
        ) {
            // The magenta header runs on behind the top of the balance card, as on the design.
            Box {
                Box(Modifier.fillMaxWidth().height(48.dp).background(MaterialTheme.colorScheme.primary))
                BalanceCard(group, onOpenDebts, Modifier.padding(horizontal = 16.dp))
            }
            Column(
                Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (state.error != null) Text(state.error!!, color = MaterialTheme.colorScheme.error)
                ActionsCard(
                    group,
                    onOpenChat = onOpenChat,
                    onCreatePlan = { creatingPlan = true },
                    onRemind = { sheet = PocScreen.RequestPayment },
                    onTransfer = { sheet = PocScreen.Transfer },
                )
                PlansSection(group.plans, onOpenPlan)
                ActivitySection(group)
            }
        }
    }

    sheet?.let { open ->
        PlaceholderSheet(
            open,
            onDismiss = { sheet = null },
            primaryAction =
                if (open == PocScreen.Transfer) {
                    PlaceholderLink("Chuyển tiền") {
                        sheet = null
                        onTransferDone()
                    }
                } else {
                    null
                },
        )
    }
    if (creatingPlan) {
        AlertDialog(
            onDismissRequest = { creatingPlan = false },
            confirmButton = { TextButton(onClick = { creatingPlan = false }) { Text("Đã hiểu") } },
            title = { Text("Tạo plan") },
            text = { Text("Tạo plan cho nhóm sẽ có ở task CP-01.") },
        )
    }
}

@Composable
private fun GroupHeader(
    group: GroupDetail,
    onBack: () -> Unit,
    onOpenInfo: () -> Unit,
    onOpenChat: () -> Unit,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.primary)
            .statusBarsPadding()
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        RoundButton("‹", onBack)
        Row(
            Modifier.weight(1f).clickable(onClick = onOpenInfo),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            StackedAvatars(group.members, fallbackName = group.name, fallbackSeed = group.id, size = 30)
            Column(Modifier.weight(1f)) {
                Text(
                    group.name,
                    color = Color.White,
                    style = MaterialTheme.typography.titleLarge,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    "${group.memberCount} thành viên · Xem thông tin",
                    color = Color.White.copy(alpha = 0.8f),
                    style = MaterialTheme.typography.bodyMedium,
                    maxLines = 1,
                )
            }
        }
        RoundButton("✉", onOpenChat)
    }
}

@Composable
private fun BalanceCard(
    group: GroupDetail,
    onOpenDebts: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val money = MooMooTheme.money
    MooCard(modifier) {
        Row(Modifier.fillMaxWidth().height(64.dp)) {
            BalanceCell("Bạn cần thu", group.receivableVnd, money.receive, Modifier.weight(1f))
            VerticalDivider(Modifier.padding(horizontal = 12.dp))
            BalanceCell("Bạn cần trả", group.payableVnd, money.pay, Modifier.weight(1f))
        }
        HorizontalDivider()
        val nothingOwed = group.receivableVnd == 0L && group.payableVnd == 0L
        Row(
            Modifier.fillMaxWidth().clickable(onClick = onOpenDebts).padding(top = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                when {
                    !nothingOwed -> "Công nợ trong nhóm"
                    group.settled -> "Không còn công nợ trong nhóm"
                    else -> "Chưa có hóa đơn nào được chốt"
                },
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.weight(1f),
            )
            Text("Xem ›", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelLarge)
        }
    }
}

@Composable
private fun BalanceCell(
    label: String,
    amount: Vnd,
    color: Color,
    modifier: Modifier,
) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Box(Modifier.size(8.dp).clip(CircleShape).background(color))
            Text(label, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
        }
        Text(
            amount.formatVnd(),
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold,
            color = if (amount > 0) color else MaterialTheme.colorScheme.onSurface,
        )
    }
}

@Composable
private fun ActionsCard(
    group: GroupDetail,
    onOpenChat: () -> Unit,
    onCreatePlan: () -> Unit,
    onRemind: () -> Unit,
    onTransfer: () -> Unit,
) {
    MooCard {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            ActionTile("💬", "Chat nhóm", badge = group.unreadCount, onClick = onOpenChat)
            ActionTile("+", "Tạo plan", onClick = onCreatePlan)
            ActionTile("🔔", "Nhắc trả", onClick = onRemind)
            ActionTile("↑", "Chuyển tiền", onClick = onTransfer)
        }
        HorizontalDivider()
        val last = group.lastMessage
        Row(
            Modifier.fillMaxWidth().clickable(onClick = onOpenChat).padding(top = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (last != null) {
                val sender = group.members.firstOrNull { it.displayName == last.senderName }
                MemberAvatar(last.senderName ?: group.name, avatarKey = sender?.avatarKey, seed = sender?.userId ?: group.id, size = 32)
            }
            Column(Modifier.weight(1f)) {
                Text(
                    if (last == null) "Chưa có tin nhắn" else "Tin nhắn mới nhất · ${GroupText.shortTime(last.createdAt)}",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodySmall,
                )
                Text(
                    last?.let(GroupText::lastMessage) ?: "Mở chat nhóm để rủ mọi người",
                    style = MaterialTheme.typography.bodyLarge,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Text("›", fontSize = 22.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun ActionTile(
    glyph: String,
    label: String,
    badge: Int = 0,
    onClick: () -> Unit,
) {
    Column(
        Modifier.clip(RoundedCornerShape(12.dp)).clickable(onClick = onClick).padding(4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box {
            Box(
                Modifier.size(52.dp).clip(RoundedCornerShape(16.dp)).background(MaterialTheme.colorScheme.primaryContainer),
                contentAlignment = Alignment.Center,
            ) {
                Text(glyph, fontSize = 22.sp, color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.Bold)
            }
            if (badge > 0) {
                Box(
                    Modifier
                        .align(Alignment.TopEnd)
                        .offset(x = 6.dp, y = (-6).dp)
                        .size(20.dp)
                        .border(2.dp, MaterialTheme.colorScheme.surface, CircleShape)
                        .clip(CircleShape)
                        .background(MooMooTheme.money.pay),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(if (badge > 9) "9+" else "$badge", color = Color.White, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                }
            }
        }
        Text(label, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun PlansSection(
    plans: List<GroupPlan>,
    onOpenPlan: (String) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Plan của nhóm", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
            if (plans.isNotEmpty()) {
                Text("${plans.size} plan", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
            }
        }
        MooCard {
            if (plans.isEmpty()) {
                Text(
                    "Nhóm chưa có plan nào. Bấm \"Tạo plan\" để rủ cả nhóm đặt chung.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            plans.forEachIndexed { i, plan ->
                if (i > 0) HorizontalDivider()
                PlanRow(plan, onClick = { onOpenPlan(plan.id) })
            }
        }
    }
}

@Composable
private fun PlanRow(
    plan: GroupPlan,
    onClick: () -> Unit,
) {
    val done = plan.stage == "DONE"
    val waiting = plan.stage == "NO_MENU"
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(
            Modifier.size(44.dp).clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.primaryContainer),
            contentAlignment = Alignment.Center,
        ) {
            Text("🍽", fontSize = 20.sp)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    plan.title,
                    style = MaterialTheme.typography.titleMedium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                val (fg, bg) =
                    when {
                        done -> MooMooTheme.money.receive to MooMooTheme.money.receiveSoft
                        waiting -> MaterialTheme.colorScheme.onSurfaceVariant to MaterialTheme.colorScheme.surfaceVariant
                        else -> MaterialTheme.colorScheme.primary to MaterialTheme.colorScheme.primaryContainer
                    }
                Text(
                    GroupText.stageLabel(plan.stage),
                    color = fg,
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clip(RoundedCornerShape(50)).background(bg).padding(horizontal = 10.dp, vertical = 4.dp),
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    "${plan.messageCount} tin nhắn · ${GroupText.shortTime(plan.lastMessageAt ?: plan.createdAt)}",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodySmall,
                )
                ProgressSteps(plan.progress, Modifier.weight(1f))
            }
        }
    }
}

/** Five short bars, the first [filled] in brand color (done plans in green). */
@Composable
private fun ProgressSteps(
    filled: Int,
    modifier: Modifier = Modifier,
) {
    val on = if (filled >= GroupPlan.STEPS) MooMooTheme.money.receive else MaterialTheme.colorScheme.primary
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        repeat(GroupPlan.STEPS) { i ->
            Box(
                Modifier
                    .weight(1f)
                    .height(4.dp)
                    .clip(RoundedCornerShape(2.dp))
                    .background(if (i < filled) on else MaterialTheme.colorScheme.surfaceVariant),
            )
        }
    }
}

@Composable
private fun ActivitySection(group: GroupDetail) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SectionHeader("Hoạt động gần đây")
        MooCard {
            val items = group.activity
            if (items.isEmpty()) {
                Text("Chưa có hoạt động nào.", color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            items.forEachIndexed { i, item ->
                if (i > 0) HorizontalDivider()
                ActivityRow(item, group)
            }
        }
    }
}

@Composable
private fun ActivityRow(
    item: GroupActivity,
    group: GroupDetail,
) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        val actor = item.actor
        if (actor != null) {
            MemberAvatar(actor.displayName, avatarKey = actor.avatarKey, seed = actor.userId, size = 28)
        } else {
            Spacer(Modifier.width(28.dp))
        }
        Column(Modifier.weight(1f)) {
            Text(GroupText.activity(item, group.myMemberId), style = MaterialTheme.typography.bodyLarge)
            Text(
                GroupText.shortTime(item.at),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.bodySmall,
            )
        }
    }
}

/** 04 Thông tin nhóm: members, invite link, leave group, AI permission. */
@Composable
fun GroupInfoScreen(
    groupId: String,
    onBack: () -> Unit,
) {
    Column(Modifier.fillMaxSize()) {
        MooTopBar("Thông tin nhóm", subtitle = groupId, onBack = onBack)
        PlaceholderBody(
            screens = listOf(PocScreen.GroupInfo),
            sheets = listOf(PocScreen.AskChatPermission),
        )
    }
}
