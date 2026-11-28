package app.moomoo.app.feature.home

import androidx.compose.foundation.background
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
import app.moomoo.shared.feature.home.debtTotals

/**
 * 01 Trang chủ: what the member has to collect and to pay over all groups (DS-01), then the groups
 * (GR-01..03). "Việc cần làm" comes with DS-02.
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
