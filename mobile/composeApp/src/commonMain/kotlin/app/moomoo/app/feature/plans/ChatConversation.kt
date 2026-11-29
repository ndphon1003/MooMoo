package app.moomoo.app.feature.plans

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.AssistChip
import androidx.compose.material3.AssistChipDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import app.moomoo.app.ui.components.MooGlyph
import app.moomoo.app.ui.components.MooIcon
import app.moomoo.app.ui.components.MemberAvatar
import app.moomoo.shared.feature.plans.ChatMessage

@Composable
internal fun ChatConversation(
    vm: ChatViewModel,
    formatTime: (String) -> String,
    onOpenPlan: ((String) -> Unit)? = null,
    canWrite: Boolean = true,
    group: GroupChatDetails? = null,
    currentMember: ChatMember? = null,
    showAttachment: Boolean = false,
    chatDay: ((String) -> String?)? = null,
    onSwitchAccount: (() -> Unit)? = null,
    onNewPlanCard: (() -> Unit)? = null,
    timelineCard: (@Composable () -> Unit)? = null,
    shortcuts: @Composable () -> Unit,
) {
    val state by vm.state.collectAsStateWithLifecycle()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val listState = rememberLazyListState()
    LaunchedEffect(vm, lifecycle) { lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) { vm.follow() } }
    LaunchedEffect(timelineCard != null) {
        if (timelineCard != null && listState.firstVisibleItemIndex <= 1) listState.scrollToItem(0)
    }
    if (onNewPlanCard != null) {
        // Group detail already supplies the status of existing cards. Fetch it again when chat receives a new card.
        val missingPlanIds = state.messages.mapNotNull { it.plan?.id }
            .filter { group != null && it !in group.plans }
            .toSet()
        LaunchedEffect(missingPlanIds) { if (missingPlanIds.isNotEmpty()) onNewPlanCard() }
    }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface).imePadding().navigationBarsPadding()) {
        state.readError?.let { error ->
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(error, Modifier.weight(1f), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                if (!state.closed) TextButton(onClick = vm::retry) { Text("Thử lại") }
            }
        }
        Box(Modifier.weight(1f).fillMaxWidth().background(MaterialTheme.colorScheme.background)) {
            when {
                state.loading && state.messages.isEmpty() && timelineCard == null ->
                    CircularProgressIndicator(Modifier.align(Alignment.Center))
                state.messages.isEmpty() && state.readError == null && timelineCard == null -> {
                    Text("Chưa có tin nhắn", Modifier.align(Alignment.Center), color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                state.messages.isNotEmpty() || timelineCard != null -> {
                    val newestFirst = state.messages.asReversed()
                    LazyColumn(
                        modifier = Modifier.fillMaxSize(),
                        state = listState,
                        reverseLayout = true,
                        contentPadding = PaddingValues(horizontal = 13.dp, vertical = 13.dp),
                        verticalArrangement = Arrangement.spacedBy(7.5.dp, Alignment.Top),
                    ) {
                        if (timelineCard != null) item("plan-order-status") { timelineCard() }
                        itemsIndexed(newestFirst, key = { _, message -> message.id }) { index, message ->
                            val day = chatDay?.invoke(message.createdAt)
                            val previousDay = newestFirst.getOrNull(index + 1)?.let { chatDay?.invoke(it.createdAt) }
                            Column {
                                if (day != null && day != previousDay) ChatDayDivider(day)
                                ChatBubble(
                                    message,
                                    mine = message.senderMemberId == state.myMemberId && state.myMemberId != null,
                                    formatTime = formatTime,
                                    member = message.senderMemberId?.let { group?.members?.get(it) },
                                    preview = message.plan?.id?.let { group?.plans?.get(it) },
                                    onOpenPlan = onOpenPlan,
                                )
                            }
                        }
                        if (state.olderCursor != null) {
                            item("older") {
                                TextButton(onClick = vm::loadOlder, enabled = !state.loadingOlder, modifier = Modifier.fillMaxWidth()) {
                                    Text(if (state.loadingOlder) "Đang tải…" else "Tải tin nhắn cũ")
                                }
                            }
                        }
                    }
                }
            }
        }
        if (!state.closed && state.myMemberId != null) {
            Column(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surface)) {
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                shortcuts()
                if (canWrite) {
                    state.sendError?.let {
                        Text(it, Modifier.padding(horizontal = 16.dp), color = MaterialTheme.colorScheme.error)
                    }
                    val member = group?.members?.get(state.myMemberId) ?: currentMember
                    ChatComposer(state, member, vm::editDraft, vm::send, onSwitchAccount, showAttachment)
                }
            }
        }
    }
}

internal data class ChatShortcut(val label: String, val glyph: MooGlyph?, val action: () -> Unit)

@Composable
internal fun ChatShortcuts(vararg actions: ChatShortcut) {
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(9.5.dp),
    ) {
        actions.forEach { (label, glyph, action) ->
            val icon: (@Composable () -> Unit)? =
                if (glyph == null) null else { { MooIcon(glyph, MaterialTheme.colorScheme.primary, 15.dp) } }
            AssistChip(
                onClick = action,
                label = {
                    Text(
                        label,
                        modifier = Modifier.padding(end = 5.5.dp),
                        style = MaterialTheme.typography.labelLarge.copy(
                            fontSize = 13.5.sp,
                            lineHeight = 18.sp,
                            fontWeight = FontWeight.SemiBold,
                            letterSpacing = 0.sp,
                        ),
                    )
                },
                leadingIcon = icon,
                shape = CircleShape,
                colors = AssistChipDefaults.assistChipColors(
                    containerColor = MaterialTheme.colorScheme.primaryContainer,
                    labelColor = MaterialTheme.colorScheme.primary,
                ),
                border = null,
            )
        }
    }
}

@Composable
private fun ChatComposer(
    state: ChatState,
    member: ChatMember?,
    onEdit: (String) -> Unit,
    onSend: () -> Unit,
    onSwitchAccount: (() -> Unit)?,
    showAttachment: Boolean,
) {
    val colors = MaterialTheme.colorScheme
    val canSend = !state.sending && state.draft.isNotBlank()
    val inputStyle = MaterialTheme.typography.bodyLarge.copy(lineHeight = 21.sp, letterSpacing = 0.sp)
    Row(
        Modifier.fillMaxWidth().padding(start = 10.dp, end = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(7.dp),
    ) {
        if (showAttachment) {
            IconButton(
                onClick = {},
                modifier = Modifier.size(36.dp).semantics { contentDescription = "Đính kèm chưa hỗ trợ" },
                enabled = false,
            ) {
                MooIcon(MooGlyph.Attach, colors.onSurfaceVariant, 20.dp)
            }
        }
        if (member != null) ChatAccount(member, onSwitchAccount)
        BasicTextField(
            value = state.draft,
            onValueChange = onEdit,
            enabled = !state.sending,
            maxLines = 4,
            textStyle = inputStyle.copy(color = colors.onSurface),
            cursorBrush = SolidColor(colors.primary),
            modifier = Modifier.weight(1f).semantics { contentDescription = "Nhắn tin" },
            decorationBox = { field ->
                Box(
                    Modifier.fillMaxWidth().heightIn(min = 42.dp)
                        .background(colors.surfaceVariant, RoundedCornerShape(22.dp))
                        .padding(horizontal = 14.dp, vertical = 9.dp),
                    contentAlignment = Alignment.CenterStart,
                ) {
                    if (state.draft.isEmpty()) Text("Nhắn tin…", color = colors.onSurfaceVariant, style = inputStyle)
                    field()
                }
            },
        )
        val label = if (state.sending) "Đang gửi…" else if (state.sendError != null) "Gửi lại" else "Gửi"
        IconButton(
            onSend,
            Modifier.semantics {
                contentDescription = label
                if (!canSend) disabled()
            },
            enabled = canSend,
        ) {
            Box(
                Modifier.size(42.dp).background(colors.primary, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                if (state.sending) CircularProgressIndicator(Modifier.size(17.dp), color = colors.onPrimary, strokeWidth = 2.dp)
                else MooIcon(MooGlyph.Send, colors.onPrimary, 19.dp)
            }
        }
    }
}

@Composable
private fun ChatDayDivider(day: String) {
    Box(Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 12.dp), contentAlignment = Alignment.Center) {
        Text(
            day,
            Modifier.background(MaterialTheme.colorScheme.outlineVariant, CircleShape).padding(horizontal = 10.dp, vertical = 4.5.dp),
            style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.5.sp, lineHeight = 17.sp, letterSpacing = 0.sp),
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun ChatBubble(
    message: ChatMessage,
    mine: Boolean,
    formatTime: (String) -> String,
    member: ChatMember?,
    preview: ChatPlanPreview?,
    onOpenPlan: ((String) -> Unit)?,
) {
    val plan = message.plan
    val name = message.senderName
    val time = formatTime(message.createdAt)
    if (message.type == "SYSTEM") {
        Box(Modifier.fillMaxWidth().padding(4.dp), contentAlignment = Alignment.Center) {
            Text(message.content, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
        }
        return
    }

    val ownBubble = mine && plan == null
    val bg = if (ownBubble) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surface
    val fg = if (ownBubble) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface
    val shape = if (ownBubble) RoundedCornerShape(20.dp, 20.dp, 4.dp, 20.dp)
        else RoundedCornerShape(20.dp, 20.dp, 20.dp, 4.dp)
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(9.dp, if (ownBubble) Alignment.End else Alignment.Start),
        verticalAlignment = Alignment.Bottom,
    ) {
        if (!ownBubble && name != null) {
            MemberAvatar(
                name,
                avatarKey = member?.avatarKey ?: message.senderAvatarKey,
                seed = member?.userId ?: message.senderUserId ?: message.senderMemberId.orEmpty(),
                size = 25,
            )
        }
        val bubbleWidth = if (plan == null) 0.88f else 0.87f
        Column(
            Modifier.fillMaxWidth(bubbleWidth).padding(top = if (plan == null) 0.dp else 3.dp),
            horizontalAlignment = if (ownBubble) Alignment.End else Alignment.Start,
        ) {
            if (!ownBubble && name != null) {
                Text(
                    if (plan != null) "$name đã tạo plan · $time" else name,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.5.sp, lineHeight = 17.sp, letterSpacing = 0.sp),
                    modifier = Modifier.padding(start = 6.dp, bottom = 5.dp),
                )
            }
            if (plan != null && onOpenPlan != null) {
                ChatPlanCard(plan.title, preview) { onOpenPlan(plan.id) }
            } else Column(Modifier.background(bg, shape).padding(horizontal = 14.dp, vertical = 11.dp)) {
                Text(
                    plan?.title ?: message.content,
                    color = fg,
                    style = MaterialTheme.typography.bodyLarge.copy(lineHeight = 22.sp, letterSpacing = 0.45.sp),
                )
                Text(
                    time,
                    color = if (ownBubble) fg.copy(alpha = 0.85f) else MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.labelSmall.copy(lineHeight = 16.sp, fontWeight = FontWeight.Normal, letterSpacing = 0.sp),
                    modifier = Modifier.align(if (ownBubble) Alignment.End else Alignment.Start).padding(top = 5.dp),
                )
            }
        }
    }
}
