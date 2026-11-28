package app.moomoo.app.feature.groups

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.moomoo.app.ui.components.MemberAvatar
import app.moomoo.app.ui.components.MooCard
import app.moomoo.app.ui.components.MooTopBar
import app.moomoo.app.ui.components.RoundButton
import app.moomoo.app.ui.components.SectionHeader
import app.moomoo.shared.feature.groups.GroupDetail
import app.moomoo.shared.feature.groups.GroupInvite
import app.moomoo.shared.feature.groups.GroupMember
import app.moomoo.shared.feature.groups.GroupRepository

/**
 * 04 Thông tin nhóm (GR-03 #98): the group's members and "Sao chép link mời". "+ Thêm" makes an
 * invite link too, since people join by link. Only the owner can update the assistant setting.
 */
@Composable
fun GroupInfoScreen(
    groupId: String,
    groups: GroupRepository,
    onBack: () -> Unit,
    vm: GroupViewModel = viewModel(key = "group-info-$groupId") { GroupViewModel(groups, groupId) },
    inviteVm: InviteViewModel = viewModel(key = "invite-$groupId") { InviteViewModel(groups, groupId) },
) {
    val state by vm.state.collectAsStateWithLifecycle()
    val invite by inviteVm.state.collectAsStateWithLifecycle()
    val group = state.group

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        if (group == null) {
            MooTopBar("Thông tin nhóm", onBack = onBack)
            Column(
                Modifier.fillMaxSize().padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
            ) {
                if (state.loading) {
                    CircularProgressIndicator()
                } else {
                    Text(state.error ?: "", color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
                    Button(onClick = if (state.notFound) onBack else vm::load) {
                        Text(if (state.notFound) "Quay lại" else "Thử lại")
                    }
                }
            }
            return@Column
        }

        InfoHeader(group, onBack)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            SectionHeader("Thành viên", action = "+ Thêm", onAction = inviteVm::create)
            MooCard {
                group.members.forEachIndexed { i, member ->
                    if (i > 0) HorizontalDivider()
                    MemberRow(member, isMe = member.memberId == group.myMemberId)
                }
            }
            SectionHeader("Trợ lý chia bill")
            MooCard {
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("Cho phép đọc chat trong plan", style = MaterialTheme.typography.titleMedium)
                        Text(
                            if (group.role == "OWNER") "Trợ lý dùng tin nhắn trong từng plan để lên đơn."
                            else "Chủ nhóm quản lý quyền đọc chat.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Switch(
                        checked = group.aiConsent,
                        onCheckedChange = vm::setAiConsent,
                        enabled = group.role == "OWNER" && !state.loading && !state.savingAiConsent,
                    )
                }
                state.consentError?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            }
            SectionHeader("Khác")
            MooCard {
                Row(
                    Modifier.fillMaxWidth().clickable(enabled = !invite.creating, onClick = inviteVm::create).padding(vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    Box(
                        Modifier.size(44.dp).clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.primaryContainer),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text("🔗", fontSize = 20.sp)
                    }
                    Text("Sao chép link mời", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                    if (invite.creating) {
                        CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                    } else {
                        Text("›", fontSize = 22.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                invite.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            }
        }
    }

    invite.invite?.let { created ->
        InviteCopiedDialog(created, onDismiss = inviteVm::dismiss)
    }
}

@Composable
private fun InfoHeader(
    group: GroupDetail,
    onBack: () -> Unit,
) {
    Column(
        Modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.primary)
            .statusBarsPadding()
            .padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            RoundButton("‹", onBack)
            Text("Thông tin nhóm", color = Color.White, style = MaterialTheme.typography.titleLarge)
        }
        StackedAvatars(group.members, fallbackName = group.name, fallbackSeed = group.id, size = 44)
        Text(
            group.name,
            color = Color.White,
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Text(
            "${group.memberCount} thành viên · ${group.plans.size} plan",
            color = Color.White.copy(alpha = 0.85f),
            style = MaterialTheme.typography.bodyMedium,
        )
    }
}

@Composable
private fun MemberRow(
    member: GroupMember,
    isMe: Boolean,
) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        MemberAvatar(member.displayName, avatarKey = member.avatarKey, seed = member.userId, size = 44)
        Column(Modifier.weight(1f)) {
            Text(
                if (isMe) "${member.displayName} (bạn)" else member.displayName,
                style = MaterialTheme.typography.titleMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                if (member.role == "OWNER") "Trưởng nhóm" else "Thành viên",
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.bodyMedium,
            )
        }
        if (isMe) Text("Bạn", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
    }
}

/** Copies the invite as soon as it exists, then shows the code for reading it out loud. */
@Composable
private fun InviteCopiedDialog(
    invite: GroupInvite,
    onDismiss: () -> Unit,
) {
    // LocalClipboard (the replacement) needs a platform ClipEntry; plain text is all we copy.
    @Suppress("DEPRECATION")
    val clipboard = LocalClipboardManager.current
    LaunchedEffect(invite.code) { clipboard.setText(AnnotatedString(InviteViewModel.shareText(invite))) }
    AlertDialog(
        onDismissRequest = onDismiss,
        confirmButton = { TextButton(onClick = onDismiss) { Text("Xong") } },
        title = { Text("Đã sao chép link mời") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Dán vào Zalo hay Messenger để mời bạn bè vào \"${invite.groupName}\". Hoặc đọc mã này cho họ:")
                Text(
                    invite.code,
                    style = MaterialTheme.typography.headlineMedium,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 3.sp,
                    color = MaterialTheme.colorScheme.primary,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth(),
                )
                Text(
                    invite.url,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodySmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    "Link dùng được trong 7 ngày.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        },
    )
}
