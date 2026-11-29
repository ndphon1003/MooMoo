package app.moomoo.app.feature.plans

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.moomoo.app.ui.components.MemberAvatar
import app.moomoo.app.ui.components.MooGlyph
import app.moomoo.shared.feature.menus.MenuCatalogItem
import app.moomoo.shared.feature.orders.OrderChoice
import app.moomoo.shared.feature.orders.OrderLine
import app.moomoo.shared.feature.orders.PlanOrder
import app.moomoo.shared.feature.orders.ResolveOrderChoice
import app.moomoo.shared.feature.plans.ChatMessage

internal data class OrderEditorTarget(
    val line: OrderLine? = null,
    val choice: OrderChoice? = null,
    val suggestedMenuItemId: String? = null,
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun OrderReviewSheet(
    state: PlanScreenState,
    order: PlanOrder,
    vm: PlanViewModel,
    knownMessages: List<ChatMessage>,
    onDismiss: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val canEdit = state.canManageOrder && order.isDraft && !state.generating && !state.needsRegeneration
    val busy = state.editingOrder || state.requestingOrder
    val startedAsDraft = remember(order.id) { order.isDraft }
    var editor by remember(order.id) { mutableStateOf<OrderEditorTarget?>(null) }
    var choosingTarget by remember(order.id) { mutableStateOf<Pair<OrderChoice, String>?>(null) }
    var removeLine by remember(order.id) { mutableStateOf<OrderLine?>(null) }
    var sources by remember(order.id) { mutableStateOf<List<String>?>(null) }
    var regenerate by remember(order.id) { mutableStateOf(false) }
    val candidateItems = remember(state.menus, order.menuIds) {
        state.menus.filter { it.id in order.menuIds && it.processingStatus == "READY" }
            .flatMap { it.items }.filter { it.isAvailable }.associateBy { it.id }
    }
    val messagesById = remember(knownMessages) { knownMessages.associateBy { it.id } }

    LaunchedEffect(order.id, order.isDraft) { if (order.isDraft && state.canManageOrder) vm.loadCatalog() }
    LaunchedEffect(state.completedEdits) { editor = null }
    LaunchedEffect(order.isConfirmed) { if (startedAsDraft && order.isConfirmed) onDismiss() }
    LaunchedEffect(sources) { sources?.let { vm.readSources(it, knownMessages) } }

    ModalBottomSheet(
        onDismissRequest = { if (!busy) onDismiss() },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        sheetGesturesEnabled = !busy,
        shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
        containerColor = colors.surface,
    ) {
        Box(Modifier.fillMaxWidth().padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
            Text(
                if (order.isConfirmed) "Đơn đã duyệt" else "Đơn nháp",
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold,
            )
            Box(Modifier.align(Alignment.CenterEnd)) {
                HeaderButton(MooGlyph.Close, "Đóng đơn") { if (!busy) onDismiss() }
            }
        }
        LazyColumn(
            Modifier.weight(1f, fill = false).padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            item {
                Text(
                    "${state.plan?.title.orEmpty()} · Chạm vào nguồn để xem tin nhắn trong plan.",
                    Modifier.padding(bottom = 6.dp),
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.onSurfaceVariant,
                )
                if (order.isDraft && order.hasNewMessages) {
                    Text("Có tin nhắn mới. Hãy lên lại trước khi duyệt đơn.", color = colors.error)
                }
                state.orderError?.takeUnless { state.askingConsent }?.let { Text(it, color = colors.error) }
            }
            items(order.items, key = { "line-${it.id}" }) { line ->
                ReviewLine(
                    line,
                    state.members[line.memberId] ?: "Thành viên",
                    canEdit && !busy,
                    source = line.sourceMessageIds.firstNotNullOfOrNull(messagesById::get),
                    onEdit = {
                        vm.loadCatalog()
                        editor = OrderEditorTarget(line = line)
                    },
                    onRemove = { removeLine = line },
                    onSources = { sources = line.sourceMessageIds },
                )
                HorizontalDivider()
            }
            items(order.openChoices, key = { "choice-${it.id}" }) { choice ->
                ReviewChoice(
                    choice = choice,
                    name = state.members[choice.memberId] ?: "Thành viên",
                    source = choice.sourceMessageId?.let(messagesById::get),
                    candidates = choice.candidates.orEmpty().mapNotNull(candidateItems::get).take(2),
                    hasTarget = order.items.any {
                        it.memberId == choice.memberId && (choice.orderItemId == null || it.id == choice.orderItemId)
                    },
                    canEdit = canEdit && !busy,
                    onAdd = { candidateId ->
                        vm.loadCatalog()
                        editor = OrderEditorTarget(choice = choice, suggestedMenuItemId = candidateId)
                    },
                    onTarget = { choosingTarget = choice to it },
                    onDismissChoice = { vm.resolve(order.id, choice.id, ResolveOrderChoice("DISMISS")) },
                    onSources = { sources = listOfNotNull(choice.sourceMessageId) },
                )
                HorizontalDivider()
            }
            if (order.items.isEmpty() && order.openChoices.isEmpty()) {
                item { Text("Đơn chưa có món.", color = colors.onSurfaceVariant) }
            }
            if (canEdit) {
                item {
                    TextButton(
                        onClick = {
                            vm.loadCatalog()
                            editor = OrderEditorTarget()
                        },
                        modifier = Modifier.fillMaxWidth().background(colors.primaryContainer, MaterialTheme.shapes.medium),
                        enabled = !busy,
                    ) { Text("+  Thêm món") }
                }
            }
        }
        Column(Modifier.fillMaxWidth().padding(top = 8.dp)) {
            HorizontalDivider()
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "Tạm tính · ${order.itemCount} món",
                    Modifier.weight(1f),
                    color = colors.onSurfaceVariant,
                    style = MaterialTheme.typography.bodyMedium,
                )
                Text(order.subtotal.orderMoney(), style = MaterialTheme.typography.titleLarge)
            }
            if (order.isDraft && state.needsRegeneration) {
                Text(
                    "Chat hoặc menu đã thay đổi. Hãy lên lại trước khi duyệt đơn.",
                    Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                    color = colors.error,
                )
            }
            if (canEdit) {
                Row(
                    Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 12.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    OutlinedButton(onClick = { regenerate = true }, enabled = !busy) { Text("Lên lại") }
                    Button(
                        onClick = { order.revision?.let { vm.confirm(order.id, it) } },
                        enabled = !busy && order.canConfirm,
                        modifier = Modifier.weight(1f).heightIn(min = 44.dp),
                    ) {
                        val label = when {
                            busy -> "Đang lưu…"
                            order.hasNewMessages -> "Cần lên lại"
                            order.openChoices.isNotEmpty() -> "Chọn ${order.openChoices.size} món còn thiếu"
                            else -> "Xác nhận đơn"
                        }
                        Text(label)
                    }
                }
            }
        }
    }

    editor?.takeIf { canEdit }?.let { target ->
        OrderLineEditor(
            target = target,
            state = state,
            order = order,
            onDismiss = { editor = null },
            onReloadMenu = vm::loadCatalog,
            onSave = { line ->
                val choice = target.choice
                if (choice == null) vm.saveLine(order.id, target.line?.id, line)
                else vm.resolve(
                    order.id,
                    choice.id,
                    ResolveOrderChoice(
                        action = if (target.line == null) "ADD" else "UPDATE",
                        targetOrderItemId = target.line?.id,
                        menuItemId = line.menuItemId,
                        quantity = line.quantity,
                        optionIds = line.optionIds,
                        note = line.note,
                    ),
                )
            },
        )
    }

    choosingTarget?.let { (choice, action) ->
        AlertDialog(
            onDismissRequest = { choosingTarget = null },
            title = { Text(if (action == "UPDATE") "Chọn món cần sửa" else "Chọn món cần bỏ") },
            text = {
                LazyColumn(Modifier.heightIn(max = 330.dp)) {
                    items(order.items.filter {
                        it.memberId == choice.memberId && (choice.orderItemId == null || it.id == choice.orderItemId)
                    }, key = { it.id }) { line ->
                        TextButton(
                            onClick = {
                                choosingTarget = null
                                if (action == "UPDATE") {
                                    vm.loadCatalog()
                                    editor = OrderEditorTarget(line, choice)
                                } else {
                                    vm.resolve(order.id, choice.id, ResolveOrderChoice("REMOVE", targetOrderItemId = line.id))
                                }
                            },
                            enabled = !busy,
                        ) { Text("${line.quantity} × ${line.itemName}") }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { choosingTarget = null }) { Text("Hủy") } },
        )
    }
    removeLine?.let { line ->
        AlertDialog(
            onDismissRequest = { removeLine = null },
            title = { Text("Xóa món khỏi đơn?") },
            text = { Text(line.itemName) },
            confirmButton = {
                TextButton(onClick = { removeLine = null; vm.removeLine(order.id, line.id) }) { Text("Xóa món") }
            },
            dismissButton = { TextButton(onClick = { removeLine = null }) { Text("Hủy") } },
        )
    }
    if (regenerate) {
        AlertDialog(
            onDismissRequest = { regenerate = false },
            title = { Text("Lên lại đơn?") },
            text = { Text("Trợ lý sẽ tạo đơn nháp mới từ chat. Các chỉnh sửa của bản nháp hiện tại sẽ cần xem lại.") },
            confirmButton = {
                TextButton(onClick = {
                    regenerate = false
                    onDismiss()
                    vm.requestOrder(order.id)
                }) { Text("Lên lại") }
            },
            dismissButton = { TextButton(onClick = { regenerate = false }) { Text("Hủy") } },
        )
    }
    if (sources != null) {
        AlertDialog(
            onDismissRequest = { sources = null },
            title = { Text("Tin nhắn gốc") },
            text = {
                if (state.readingSources) CircularProgressIndicator(Modifier.size(24.dp))
                else if (state.sourceMessages.isEmpty()) Text("Chưa tìm thấy tin nhắn gốc.")
                else LazyColumn(Modifier.heightIn(max = 330.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    items(state.sourceMessages, key = { it.id }) {
                        Text("${it.senderName ?: "Thành viên"} · ${it.content}")
                    }
                }
            },
            confirmButton = { TextButton(onClick = { sources = null }) { Text("Đóng") } },
        )
    }
}

@Composable
private fun ReviewLine(
    line: OrderLine,
    name: String,
    canEdit: Boolean,
    source: ChatMessage?,
    onEdit: () -> Unit,
    onRemove: () -> Unit,
    onSources: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        MemberAvatar(name, seed = line.memberId, size = 32)
        Column(Modifier.weight(1f)) {
            Row(Modifier.fillMaxWidth()) {
                Text(name, Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
                Text(line.totalPrice.orderMoney(), fontWeight = FontWeight.Bold)
            }
            Text("${line.quantity} × ${line.itemName}", style = MaterialTheme.typography.bodyMedium)
            val detail = line.selectedOptions.map { it.name } + listOfNotNull(line.note?.takeIf(String::isNotBlank))
            if (detail.isNotEmpty()) Text(detail.joinToString(" · "), color = colors.onSurfaceVariant)
            if (source != null) ReviewSource(source)
            Row {
                if (line.sourceMessageIds.isNotEmpty()) TextButton(onClick = onSources) { Text("Tin nhắn gốc") }
                if (canEdit) {
                    TextButton(onClick = onEdit) { Text("Sửa") }
                    TextButton(onClick = onRemove) { Text("Xóa") }
                }
            }
        }
    }
}

@Composable
private fun ReviewChoice(
    choice: OrderChoice,
    name: String,
    source: ChatMessage?,
    candidates: List<MenuCatalogItem>,
    hasTarget: Boolean,
    canEdit: Boolean,
    onAdd: (String?) -> Unit,
    onTarget: (String) -> Unit,
    onDismissChoice: () -> Unit,
    onSources: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        MemberAvatar(name, seed = choice.memberId, size = 32)
        Column(Modifier.weight(1f)) {
            Row(Modifier.fillMaxWidth()) {
                Text(name, Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
                Text("Cần chọn", color = OrderChoiceTextColor, fontWeight = FontWeight.Bold)
            }
            Text(choice.question, style = MaterialTheme.typography.bodyMedium)
            if (source != null) ReviewSource(source)
            if (choice.sourceMessageId != null) TextButton(onClick = onSources) { Text("Tin nhắn gốc") }
            if (canEdit) {
                val hint = choice.requestDetails?.actionHint
                val mode = choice.requestDetails?.repairMode
                val canAdd = choice.orderItemId == null && hint != "REMOVE" && when (mode) {
                    "RECOVER" -> candidates.isNotEmpty()
                    "UPDATE", "REVIEW" -> false
                    else -> hint != "UPDATE"
                }
                if (canAdd && candidates.isNotEmpty()) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        candidates.forEach {
                            OutlinedButton(onClick = { onAdd(it.id) }, modifier = Modifier.weight(1f)) {
                                Text(it.name)
                            }
                        }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (canAdd && (candidates.isEmpty() || choice.candidates.orEmpty().size > candidates.size)) {
                        OutlinedButton(onClick = { onAdd(null) }) { Text("Chọn món") }
                    }
                    if (hasTarget && hint != "REMOVE" && mode != "RECOVER") {
                        TextButton(onClick = { onTarget("UPDATE") }) { Text("Sửa món") }
                    }
                    if (hasTarget && hint != "ADD") TextButton(onClick = { onTarget("REMOVE") }) { Text("Bỏ món") }
                }
                TextButton(onClick = onDismissChoice) { Text("Bỏ qua lựa chọn") }
            }
        }
    }
}

@Composable
private fun ReviewSource(message: ChatMessage) {
    Text(
        listOfNotNull(message.senderName, message.content).joinToString(" · "),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        maxLines = 2,
        overflow = TextOverflow.Ellipsis,
    )
}
