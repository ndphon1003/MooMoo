package app.moomoo.app.feature.groups

import androidx.compose.foundation.clickable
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
import app.moomoo.shared.feature.groups.GroupSummary

/**
 * "Nhóm của bạn" on 01 Trang chủ: "+ Tạo nhóm" (GR-01) and the member's groups, newest first.
 * Debts and the last message per group come with GR-02 / DB-01.
 */
@Composable
fun GroupsSection(
    groups: List<GroupSummary>?,
    error: String?,
    onCreate: () -> Unit,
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
        MemberAvatar(group.name, avatarKey = group.avatarKey, seed = group.id, size = 44)
        Column(Modifier.weight(1f)) {
            Text(group.name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            val owner = if (group.role == "OWNER") " · Bạn tạo nhóm" else ""
            Text(
                "${group.memberCount} thành viên$owner",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}
