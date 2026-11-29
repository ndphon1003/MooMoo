package app.moomoo.app.feature.groups

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.scale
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
import app.moomoo.app.ui.components.MooGlyph
import app.moomoo.app.ui.components.MooIcon
import app.moomoo.app.ui.components.MooIconBadge
import app.moomoo.app.ui.components.MooTopBar
import app.moomoo.app.ui.components.RoundButton
import app.moomoo.app.ui.components.SectionHeader
import app.moomoo.app.ui.theme.MooMooTheme
import app.moomoo.shared.core.money.Vnd
import app.moomoo.shared.core.money.formatVnd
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
    onLeft: () -> Unit,
    onOpenDebts: () -> Unit,
    vm: GroupViewModel = viewModel(key = "group-info-$groupId") { GroupViewModel(groups, groupId) },
    inviteVm: InviteViewModel = viewModel(key = "invite-$groupId") { InviteViewModel(groups, groupId) },
) {
    val state by vm.state.collectAsStateWithLifecycle()
    val invite by inviteVm.state.collectAsStateWithLifecycle()
    val group = state.group
    var confirmingLeave by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(state.left) { if (state.left) onLeft() }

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
                    MemberRow(
                        member,
                        isMe = member.memberId == group.myMemberId,
                        debt = group.debtWith(member.memberId),
                    )
                }
            }
            SectionHeader("Trợ lý chia bill")
            MooCard {
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    MooIconBadge(MooGlyph.Shield)
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(
                            "Cho phép đọc chat trong plan",
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.SemiBold,
                        )
                        Text(
                            if (group.role == "OWNER") "Trợ lý đọc tin nhắn trong plan để lên đơn. Không đọc chat nhóm ngoài plan."
                            else "Chủ nhóm quản lý quyền đọc chat.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Switch(
                        checked = group.aiConsent,
                        onCheckedChange = vm::setAiConsent,
                        enabled = group.role == "OWNER" && !state.loading && !state.savingAiConsent,
                        modifier = Modifier.scale(0.86f),
                        colors = SwitchDefaults.colors(
                            uncheckedThumbColor = MaterialTheme.colorScheme.surface,
                            uncheckedTrackColor = MaterialTheme.colorScheme.outlineVariant,
                            uncheckedBorderColor = Color.Transparent,
                        ),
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
                    MooIconBadge(MooGlyph.Link)
                    Text("Sao chép link mời", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                    if (invite.creating) {
                        CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                    } else {
                        MooIcon(MooGlyph.Right, MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                invite.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                HorizontalDivider()
                val money = MooMooTheme.money
                Row(
                    Modifier.fillMaxWidth().clickable(enabled = !state.leaving) { confirmingLeave = true }.padding(vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    MooIconBadge(MooGlyph.Leave, color = money.pay, background = money.paySoft)
                    Text(
                        "Rời nhóm",
                        style = MaterialTheme.typography.titleMedium,
                        color = money.pay,
                        modifier = Modifier.weight(1f),
                    )
                    if (state.leaving) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                    else MooIcon(MooGlyph.Right, MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }

    if (confirmingLeave) {
        AlertDialog(
            onDismissRequest = { if (!state.leaving) confirmingLeave = false },
            title = { Text("Rời nhóm?") },
            text = {
                Text(
                    "Bạn sẽ không còn xem được chat hoặc plan của nhóm." +
                        if (group != null && group.memberCount > 1) {
                            " Nếu bạn quản lý nhóm hoặc plan đang hoạt động, quyền quản lý sẽ chuyển cho thành viên vào nhóm sớm nhất."
                        } else {
                            ""
                        },
                )
            },
            confirmButton = {
                TextButton(onClick = { confirmingLeave = false; vm.leave() }, enabled = !state.leaving) {
                    Text("Rời nhóm", color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = { TextButton(onClick = { confirmingLeave = false }) { Text("Ở lại") } },
        )
    }
    state.leaveBalance?.let { balance ->
        val payable = balance.payable.toLongOrNull() ?: 0L
        val receivable = balance.receivable.toLongOrNull() ?: 0L
        AlertDialog(
            onDismissRequest = vm::dismissLeaveError,
            title = { Text("Chưa thể rời nhóm") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Bạn còn công nợ trong nhóm.")
                    if (payable > 0) Text("Bạn cần trả ${payable.formatVnd()}")
                    if (receivable > 0) Text("Bạn cần thu ${receivable.formatVnd()}")
                }
            },
            confirmButton = {
                TextButton(onClick = { vm.dismissLeaveError(); onOpenDebts() }) { Text("Xem công nợ") }
            },
            dismissButton = { TextButton(onClick = vm::dismissLeaveError) { Text("Đóng") } },
        )
    }
    state.leaveError?.let { message ->
        AlertDialog(
            onDismissRequest = vm::dismissLeaveError,
            title = { Text("Chưa rời được nhóm") },
            text = { Text(message) },
            confirmButton = { TextButton(onClick = vm::dismissLeaveError) { Text("Đóng") } },
        )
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
    debt: Vnd?,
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
        if (isMe) {
            Text("Bạn", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
        } else if (debt != null) {
            val colors = MaterialTheme.colorScheme
            val money = MooMooTheme.money
            val (label, foreground, background) = when {
                debt > 0 -> Triple("Nợ bạn ${debt.formatVnd()}", money.receive, money.receiveSoft)
                debt < 0 -> Triple("Bạn nợ ${(-debt).formatVnd()}", money.pay, money.paySoft)
                else -> Triple("Không nợ", colors.onSurfaceVariant, colors.surfaceVariant)
            }
            Text(
                label,
                color = foreground,
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.background(background, RoundedCornerShape(50)).padding(horizontal = 8.dp, vertical = 4.dp),
            )
        }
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
