package app.moomoo.app.feature.plans

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.moomoo.app.ui.components.MooGlyph
import app.moomoo.app.ui.components.MooIcon
import app.moomoo.app.ui.components.MemberAvatar
import app.moomoo.app.ui.components.PlanProgressSteps

data class ChatMember(val userId: String, val name: String, val avatarKey: String?)

data class ChatPlanPreview(val status: String, val messageCount: Int, val progress: Int)

data class GroupChatDetails(
    val name: String,
    val memberCount: Int,
    val members: Map<String, ChatMember>,
    val plans: Map<String, ChatPlanPreview>,
)

@Composable
internal fun GroupChatHeader(
    group: GroupChatDetails?,
    onBack: () -> Unit,
    onOpenDebts: () -> Unit,
    memberAvatars: @Composable () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth().background(colors.surface).statusBarsPadding()) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 5.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            HeaderButton(MooGlyph.Back, "Quay lại", onBack)
            if (group != null) memberAvatars()
            Column(Modifier.weight(1f)) {
                Text(
                    group?.name ?: "Nhóm",
                    style = MaterialTheme.typography.titleLarge.copy(fontSize = 20.sp, lineHeight = 24.sp, letterSpacing = (-0.15).sp),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    group?.let { "Chat nhóm · ${it.memberCount} thành viên" } ?: "Chat nhóm",
                    style = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.sp, lineHeight = 17.sp, letterSpacing = 0.sp),
                    color = colors.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            HeaderButton(MooGlyph.Wallet, "Công nợ", onOpenDebts)
        }
        HorizontalDivider(color = colors.outlineVariant)
    }
}

@Composable
internal fun HeaderButton(glyph: MooGlyph, label: String, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    IconButton(onClick, Modifier.semantics { contentDescription = label }) {
        Box(Modifier.size(36.dp).background(colors.surfaceVariant, CircleShape), contentAlignment = Alignment.Center) {
            MooIcon(glyph, colors.onSurface, if (glyph == MooGlyph.Back) 19.dp else 20.dp)
        }
    }
}

@Composable
internal fun ChatAccount(member: ChatMember, onSwitchAccount: (() -> Unit)?) {
    val colors = MaterialTheme.colorScheme
    val action = if (onSwitchAccount == null) Modifier else Modifier
        .semantics { contentDescription = "Đổi tài khoản" }
        .clickable(role = Role.Button, onClick = onSwitchAccount)
    Box(Modifier.then(action).padding(vertical = 3.dp), contentAlignment = Alignment.Center) {
        Row(
            Modifier.widthIn(max = 110.dp).clip(CircleShape).background(colors.surfaceVariant).padding(horizontal = 7.5.dp, vertical = 5.dp),
            horizontalArrangement = Arrangement.spacedBy(5.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            MemberAvatar(member.name, member.avatarKey, seed = member.userId, size = 24)
            Text(
                member.name,
                Modifier.weight(1f, fill = false),
                style = MaterialTheme.typography.labelLarge.copy(fontSize = 14.sp, letterSpacing = 0.sp),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (onSwitchAccount != null) MooIcon(MooGlyph.Down, colors.onSurface, 12.dp)
        }
    }
}

@Composable
internal fun ChatPlanCard(title: String, plan: ChatPlanPreview?, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(21.dp),
        color = colors.surface,
        shadowElevation = 2.dp,
    ) {
        Column(
            Modifier.padding(start = 13.dp, end = 13.dp, top = 15.dp, bottom = 13.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(37.dp).background(colors.primaryContainer, RoundedCornerShape(11.dp)), contentAlignment = Alignment.Center) {
                    MooIcon(MooGlyph.Bowl, colors.primary, 22.dp)
                }
                Column(Modifier.weight(1f)) {
                    Text(
                        title,
                        style = MaterialTheme.typography.titleMedium.copy(fontSize = 16.5.sp, lineHeight = 21.sp, fontWeight = FontWeight.Bold),
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (plan != null) {
                        Text(
                            "${plan.messageCount} tin nhắn trong plan",
                            modifier = Modifier.widthIn(max = 110.dp),
                            style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp, lineHeight = 18.sp, letterSpacing = 0.sp),
                            color = colors.onSurfaceVariant,
                        )
                    }
                }
                if (plan != null) {
                    Text(
                        plan.status,
                        Modifier.widthIn(max = 108.dp).background(colors.surfaceVariant, CircleShape).padding(horizontal = 9.dp, vertical = 4.dp),
                        style = MaterialTheme.typography.labelSmall.copy(fontSize = 12.sp, lineHeight = 15.sp, letterSpacing = 0.sp),
                        fontWeight = FontWeight.Bold,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.weight(1f)) {
                    if (plan != null) PlanProgressSteps(plan.progress)
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Mở plan", color = colors.primary, style = MaterialTheme.typography.labelLarge.copy(letterSpacing = 0.sp))
                    MooIcon(MooGlyph.Right, colors.primary, 12.dp)
                }
            }
        }
    }
}
