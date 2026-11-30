package app.moomoo.app.feature.bills

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.moomoo.app.ui.components.MemberAvatar
import app.moomoo.app.ui.components.MooGlyph
import app.moomoo.app.ui.components.MooIcon
import app.moomoo.shared.core.money.formatVnd
import app.moomoo.shared.feature.bills.BillDraft
import app.moomoo.shared.feature.bills.DraftLine
import app.moomoo.shared.feature.bills.OrderItemRef
import app.moomoo.shared.feature.bills.assignTo
import app.moomoo.shared.feature.bills.withQuantity

private const val MaxMoneyDigits = 9

/**
 * Screen 23 (and correcting a read receipt): one line per eaten item with who ate it, its price and
 * the receipt discount. The backend recalculates differences and each member's share on save.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun BillEditorSheet(
    editor: BillEditor,
    order: List<OrderItemRef>,
    members: Map<String, String>,
    error: String?,
    onChange: (BillDraft) -> Unit,
    onSave: () -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val draft = editor.draft
    val saving = editor.saving
    val people = remember(order, members) {
        (order.map { it.memberId } + members.keys).distinct().filter { it in members || order.any { o -> o.memberId == it } }
    }
    ModalBottomSheet(
        onDismissRequest = { if (!saving) onDismiss() },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        sheetGesturesEnabled = !saving,
        containerColor = colors.surface,
        shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
    ) {
        Box(Modifier.fillMaxWidth().padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
            Text(
                if (editor.billId == null) "Nhập hóa đơn" else "Sửa hóa đơn",
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold,
            )
            IconButton(
                onClick = onDismiss,
                enabled = !saving,
                modifier = Modifier.align(Alignment.CenterEnd).semantics { contentDescription = "Đóng nhập hóa đơn" },
            ) {
                Box(Modifier.size(34.dp).background(colors.surfaceVariant, CircleShape), contentAlignment = Alignment.Center) {
                    MooIcon(MooGlyph.Close, colors.onSurface, 21.dp)
                }
            }
        }
        Column(
            Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).imePadding()
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(
                if (editor.billId == null) "Đã điền sẵn theo đơn đã duyệt. Sửa giá cho khớp với bill."
                else "Sửa món, giá và người ăn cho khớp với bill.",
                color = colors.onSurfaceVariant,
            )
            draft.lines.forEachIndexed { index, line ->
                if (index > 0) HorizontalDivider(color = colors.outlineVariant)
                LineEditor(
                    line = line,
                    members = members,
                    people = people,
                    enabled = !saving,
                    onChange = { changed -> onChange(draft.update(line.key) { changed(it) }) },
                    order = order,
                    onRemove = { onChange(draft.remove(line.key)) },
                )
            }
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
                itemVerticalAlignment = Alignment.CenterVertically,
            ) {
                Text("Thêm dòng cho", color = colors.onSurfaceVariant)
                people.forEach { id ->
                    OutlinedButton(onClick = { onChange(draft.add(id)) }, enabled = !saving, shape = RoundedCornerShape(50)) {
                        Text("+ ${members[id] ?: "Thành viên"}", color = colors.onSurface, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
            Text("Giảm giá / voucher", fontWeight = FontWeight.SemiBold)
            OutlinedTextField(
                value = if (draft.discount == 0L) "" else draft.discount.toString(),
                onValueChange = { text -> onChange(draft.copy(discount = digits(text))) },
                placeholder = { Text("0") },
                enabled = !saving,
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = Modifier.fillMaxWidth(),
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Thực trả", Modifier.weight(1f), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                Text(draft.total.formatVnd(), color = colors.primary, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleLarge)
            }
            val message = error ?: draft.problem
            if (message != null) {
                Text(
                    message,
                    Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    color = if (error != null) colors.error else colors.onSurfaceVariant,
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
        }
        HorizontalDivider(color = colors.outlineVariant)
        Button(
            onClick = onSave,
            enabled = !saving && draft.problem == null,
            modifier = Modifier.fillMaxWidth().navigationBarsPadding().padding(16.dp).heightIn(min = 48.dp),
            shape = RoundedCornerShape(12.dp),
        ) {
            Text(if (saving) "Đang lưu…" else "Lưu hóa đơn", style = MaterialTheme.typography.titleMedium)
        }
    }
}

@Composable
private fun LineEditor(
    line: DraftLine,
    members: Map<String, String>,
    people: List<String>,
    order: List<OrderItemRef>,
    enabled: Boolean,
    onChange: ((DraftLine) -> DraftLine) -> Unit,
    onRemove: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    var picking by remember { mutableStateOf(false) }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Box {
            val ids = line.memberIds
            val label = ids.joinToString(", ") { members[it] ?: "Thành viên" }.ifEmpty { "Chưa chọn người" }
            Box(
                Modifier.size(40.dp).clickable(enabled = enabled) { picking = true }
                    .semantics { contentDescription = "Người ăn: $label. Chạm để đổi" },
                contentAlignment = Alignment.Center,
            ) {
                when {
                    ids.isEmpty() -> Box(Modifier.size(32.dp).background(PendingSoft, CircleShape), contentAlignment = Alignment.Center) {
                        Text("?", color = PendingText, fontWeight = FontWeight.Bold)
                    }
                    else -> MemberAvatar(members[ids.first()] ?: "?", seed = ids.first(), size = 32)
                }
                if (ids.size > 1) {
                    Text(
                        "+${ids.size - 1}",
                        Modifier.align(Alignment.BottomEnd).background(colors.surface, CircleShape).padding(horizontal = 2.dp),
                        style = MaterialTheme.typography.labelSmall,
                    )
                }
            }
            DropdownMenu(expanded = picking, onDismissRequest = { picking = false }) {
                people.forEach { id ->
                    DropdownMenuItem(
                        text = { Text(members[id] ?: "Thành viên") },
                        leadingIcon = { MemberAvatar(members[id] ?: "?", seed = id, size = 24) },
                        onClick = {
                            picking = false
                            onChange { it.assignTo(id, order) }
                        },
                    )
                }
            }
        }
        OutlinedTextField(
            value = line.itemName,
            onValueChange = { text -> onChange { it.copy(itemName = text.take(200)) } },
            enabled = enabled,
            singleLine = true,
            placeholder = { Text("Tên món") },
            modifier = Modifier.weight(1f),
        )
        OutlinedTextField(
            value = line.quantity.toString(),
            onValueChange = { text ->
                val quantity = text.filter(Char::isDigit).take(3).toIntOrNull() ?: 0
                onChange { it.withQuantity(quantity, order) }
            },
            enabled = enabled,
            singleLine = true,
            textStyle = TextStyle(textAlign = TextAlign.Center),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            modifier = Modifier.width(52.dp).semantics { contentDescription = "Số lượng ${line.itemName}" },
        )
        OutlinedTextField(
            value = if (line.unitPrice == 0L) "" else line.unitPrice.toString(),
            onValueChange = { text -> onChange { it.copy(unitPrice = digits(text)) } },
            enabled = enabled,
            singleLine = true,
            placeholder = { Text("Giá") },
            textStyle = TextStyle(textAlign = TextAlign.End),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            modifier = Modifier.width(96.dp).semantics { contentDescription = "Đơn giá ${line.itemName}" },
        )
        IconButton(onClick = onRemove, enabled = enabled, modifier = Modifier.semantics { contentDescription = "Xóa ${line.itemName}" }) {
            MooIcon(MooGlyph.Close, colors.onSurfaceVariant, 18.dp)
        }
    }
}

private fun digits(text: String): Long = text.filter(Char::isDigit).take(MaxMoneyDigits).toLongOrNull() ?: 0
