package app.moomoo.app.feature.groups

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.moomoo.app.ui.components.MemberAvatar
import app.moomoo.app.ui.components.MooCard
import app.moomoo.app.ui.components.SectionHeader
import app.moomoo.app.ui.theme.MooMooTheme
import app.moomoo.shared.core.money.formatVnd
import app.moomoo.shared.feature.groups.GroupBalance
import app.moomoo.shared.feature.groups.GroupMember
import app.moomoo.shared.feature.groups.GroupSummary
import app.moomoo.shared.feature.groups.GroupText

/**
 * "Nhóm của bạn" on 01 Trang chủ: "+ Tạo nhóm" (GR-01) and the member's groups (GR-02), latest
 * activity first, each with its last message, time and the member's balance in that group.
 */
@Composable
fun GroupsSection(
    groups: List<GroupSummary>?,
    error: String?,
    onCreate: () -> Unit,
    onJoin: () -> Unit,
    onOpen: (groupId: String) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SectionHeader("Nhóm của bạn", action = "+ Tạo nhóm", onAction = onCreate)
        MooCard {
            when {
                groups == null && error != null -> Text(error, color = MaterialTheme.colorScheme.error)
                groups == null -> CircularProgressIndicator(Modifier.align(Alignment.CenterHorizontally))
                groups.isEmpty() ->
                    Text(
                        "Bạn chưa có nhóm nào. Bấm \"+ Tạo nhóm\" để bắt đầu.",
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                else ->
                    groups.forEachIndexed { i, group ->
                        if (i > 0) HorizontalDivider()
                        GroupRow(group, onClick = { onOpen(group.id) })
                    }
            }
            // GR-03: someone sent the member an invite code instead of a link.
            if (groups != null) {
                HorizontalDivider()
                Row(
                    Modifier.fillMaxWidth().clickable(onClick = onJoin).padding(top = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        "Có mã mời? Nhập mã mời để vào nhóm",
                        color = MaterialTheme.colorScheme.primary,
                        style = MaterialTheme.typography.labelLarge,
                        modifier = Modifier.weight(1f),
                    )
                    Text("›", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.titleMedium)
                }
            }
        }
    }
}

@Composable
private fun GroupRow(
    group: GroupSummary,
    onClick: () -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        StackedAvatars(group.members, fallbackName = group.name, fallbackSeed = group.id)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    group.name,
                    style = MaterialTheme.typography.titleMedium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    GroupText.shortTime(group.lastActivityAt),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    group.lastMessage?.let(GroupText::lastMessage) ?: "${group.memberCount} thành viên · Chưa có tin nhắn",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                BalanceChip(group)
            }
        }
    }
}

/** "Cần thu 30.000 ₫" (green), "Bạn nợ 45.000 ₫" (red) or "Đã xong"; nothing before the first bill. */
@Composable
fun BalanceChip(balance: GroupBalance) {
    val money = MooMooTheme.money
    val net = balance.netVnd
    val (label, fg, bg) =
        when {
            net > 0 -> Triple("Cần thu ${net.formatVnd()}", money.receive, money.receiveSoft)
            net < 0 -> Triple("Bạn nợ ${(-net).formatVnd()}", money.pay, money.paySoft)
            balance.settled ->
                Triple("Đã xong", MaterialTheme.colorScheme.onSurfaceVariant, MaterialTheme.colorScheme.surfaceVariant)
            else -> return
        }
    Text(
        label,
        color = fg,
        style = MaterialTheme.typography.labelMedium,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier.clip(RoundedCornerShape(50)).background(bg).padding(horizontal = 10.dp, vertical = 4.dp),
    )
}

/** Up to three member avatars overlapping, as on 01 and 02. A group without members shows its own letter. */
@Composable
fun StackedAvatars(
    members: List<GroupMember>,
    fallbackName: String,
    fallbackSeed: String,
    size: Int = 28,
) {
    val shown = members.take(3)
    // Always as wide as three avatars, so names line up whatever the member count.
    Box(Modifier.width((size + 2 * size * 0.6f).dp).height((size + 8).dp), contentAlignment = Alignment.CenterStart) {
        if (shown.isEmpty()) MemberAvatar(fallbackName, seed = fallbackSeed, size = size + 8)
        shown.forEachIndexed { i, member ->
            MemberAvatar(
                member.displayName,
                avatarKey = member.avatarKey,
                seed = member.userId,
                size = size,
                modifier =
                    Modifier
                        .offset(x = (i * size * 0.6f).dp)
                        .border(1.5.dp, MaterialTheme.colorScheme.surface, CircleShape),
            )
        }
    }
}
