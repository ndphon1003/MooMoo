package app.moomoo.app.feature.home

import androidx.compose.foundation.background
import androidx.compose.ui.unit.sp
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.draw.clip
import androidx.compose.ui.Alignment
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import app.moomoo.app.feature.groups.BalanceCell
import app.moomoo.app.feature.groups.GroupsSection
import app.moomoo.app.ui.components.MemberAvatar
import app.moomoo.app.ui.components.MooCard
import app.moomoo.app.ui.components.MooTopBar
import app.moomoo.app.ui.theme.MooMooTheme
import app.moomoo.shared.feature.groups.GroupSummary
import app.moomoo.shared.feature.home.DebtTotals
import app.moomoo.shared.feature.home.HomeTask
import app.moomoo.shared.feature.home.HomeTaskText
import app.moomoo.shared.feature.home.debtTotals

/**
 * 01 Trang chủ: what the member has to collect and to pay over all groups (DS-01), then the groups
 * (GR-01..03). "Việc cần làm" (DS-02) sits in between and is hidden when there is nothing to do.
 */
@Composable
fun HomeScreen(
    memberName: String,
    /** The signed-in member's id and chosen avatar (US-02); tapping the avatar opens the profile. */
    memberId: String,
    memberAvatarKey: String?,
    onOpenProfile: () -> Unit,
    /** The member's groups (null while loading) and why they could not load. */
    groups: List<GroupSummary>?,
    groupsError: String?,
    onCreateGroup: () -> Unit,
    onJoinGroup: () -> Unit,
    onOpenGroup: (groupId: String) -> Unit,
    /** "Việc cần làm" (null while loading); a tap opens the task's screen. */
    tasks: List<HomeTask>?,
    onOpenTask: (HomeTask) -> Unit,
    onDevTools: () -> Unit,
    /** Demo sessions get "Đổi tài khoản" (opens the switch sheet); real members only "Đăng xuất". */
    canSwitchAccount: Boolean,
    onSwitchAccount: () -> Unit,
    onSignOut: () -> Unit,
) {
    Column(Modifier.fillMaxSize()) {
        MooTopBar("Chia bill nhóm", subtitle = "Xin chào, $memberName") {
            MemberAvatar(
                memberName,
                avatarKey = memberAvatarKey,
                seed = memberId,
                size = 40,
                modifier = Modifier.border(2.dp, Color.White, CircleShape).clickable(onClick = onOpenProfile),
            )
            if (canSwitchAccount) {
                TextButton(onClick = onSwitchAccount) { Text("Đổi tài khoản", color = Color.White) }
            } else {
                TextButton(onClick = onSignOut) { Text("Đăng xuất", color = Color.White) }
            }
        }
        Column(
            Modifier
                .fillMaxSize()
                .background(MaterialTheme.colorScheme.background)
                .verticalScroll(rememberScrollState())
                .navigationBarsPadding(),
        ) {
            // The totals card sits half on the brand header, as on the design.
            Box {
                Box(Modifier.fillMaxWidth().height(48.dp).background(MaterialTheme.colorScheme.primary))
                val totals = remember(groups) { groups?.debtTotals() }
                TotalsCard(totals, failed = groups == null && groupsError != null, Modifier.padding(horizontal = 16.dp))
            }
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (!tasks.isNullOrEmpty()) TasksSection(tasks, onOpenTask)
                GroupsSection(groups, groupsError, onCreate = onCreateGroup, onJoin = onJoinGroup, onOpen = onOpenGroup)
                Button(onClick = onDevTools, modifier = Modifier.fillMaxWidth()) { Text("Công cụ cho dev") }
            }
        }
    }
}

/** "Bạn cần thu / Bạn cần trả" over every group; [totals] is null while the groups load. */
@Composable
private fun TotalsCard(
    totals: DebtTotals?,
    failed: Boolean,
    modifier: Modifier = Modifier,
) {
    val money = MooMooTheme.money
    MooCard(modifier) {
        Row(Modifier.fillMaxWidth().height(64.dp)) {
            BalanceCell("Bạn cần thu", totals?.receivable, money.receive, Modifier.weight(1f))
            VerticalDivider(Modifier.padding(horizontal = 12.dp))
            BalanceCell("Bạn cần trả", totals?.payable, money.pay, Modifier.weight(1f))
        }
        HorizontalDivider()
        Text(
            when {
                totals == null && failed -> "Không tải được số dư"
                totals == null -> "Đang tải số dư…"
                totals.groupsWithDebt == 0 -> "Chưa có khoản nào · chỉ tính hóa đơn đã chốt"
                else -> "${totals.groupsWithDebt} nhóm · chỉ tính hóa đơn đã chốt"
            },
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.padding(top = 4.dp),
        )
    }
}

/** "Việc cần làm": a count badge, then one row per task. */
@Composable
private fun TasksSection(
    tasks: List<HomeTask>,
    onOpen: (HomeTask) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Việc cần làm", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
            Box(
                Modifier.size(28.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primaryContainer),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    if (tasks.size > 99) "99+" else "${tasks.size}",
                    color = MaterialTheme.colorScheme.primary,
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.Bold,
                )
            }
        }
        MooCard {
            tasks.forEachIndexed { i, task ->
                if (i > 0) HorizontalDivider()
                TaskRow(task, onClick = { onOpen(task) })
            }
        }
    }
}

@Composable
private fun TaskRow(
    task: HomeTask,
    onClick: () -> Unit,
) {
    val money = MooMooTheme.money
    val primary = MaterialTheme.colorScheme.primary
    val soft = MaterialTheme.colorScheme.primaryContainer
    // Icon, its tint and background, as on the design: bell to remind, bowl for a plan, arrow up to pay.
    val (glyph, iconBg) =
        when (task) {
            is HomeTask.Collect -> "🔔" to soft
            is HomeTask.OpenPlan -> "🍜" to Color(0xFFE8F0FE)
            is HomeTask.Pay -> "↑" to money.paySoft
        }
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(44.dp).clip(CircleShape).background(iconBg), contentAlignment = Alignment.Center) {
            Text(glyph, fontSize = 20.sp, color = money.pay, fontWeight = FontWeight.Bold)
        }
        Column(Modifier.weight(1f)) {
            Text(
                HomeTaskText.title(task),
                style = MaterialTheme.typography.titleMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                HomeTaskText.subtitle(task),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.bodyMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        // Paying is the one filled button; the others are soft chips.
        val filled = task is HomeTask.Pay
        Text(
            HomeTaskText.action(task),
            color = if (filled) Color.White else primary,
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.Bold,
            modifier =
                Modifier
                    .clip(RoundedCornerShape(50))
                    .background(if (filled) primary else soft)
                    .clickable(onClick = onClick)
                    .padding(horizontal = 16.dp, vertical = 8.dp),
        )
    }
}
