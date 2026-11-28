package app.moomoo.app.feature.plans

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.moomoo.shared.feature.menus.MenuCatalogItem
import app.moomoo.shared.feature.orders.EditOrderLine
import app.moomoo.shared.feature.orders.PlanOrder

@Composable
internal fun OrderLineEditor(
    target: OrderEditorTarget,
    state: PlanScreenState,
    order: PlanOrder,
    onDismiss: () -> Unit,
    onReloadMenu: () -> Unit,
    onSave: (EditOrderLine) -> Unit,
) {
    val current = target.line
    val choice = target.choice
    val members = state.members.ifEmpty {
        val fallback = order.items.associate { it.memberId to "Thành viên" }.toMutableMap()
        state.plan?.myMemberId?.let { fallback[it] = "Bạn" }
        fallback
    }
    val candidates = choice?.candidates.orEmpty()
    val menuItems = state.menus.filter { it.id in order.menuIds && it.processingStatus == "READY" }.flatMap { menu ->
        menu.items.filter {
            it.isAvailable && (candidates.isEmpty() || it.id in candidates)
        }.map { it to menu.merchantName }
    }
    var memberId by remember(target) {
        mutableStateOf(choice?.memberId ?: current?.memberId ?: state.plan?.myMemberId.orEmpty())
    }
    var menuItemId by remember(target) { mutableStateOf(target.suggestedMenuItemId ?: current?.menuItemId.orEmpty()) }
    var quantity by remember(target) { mutableStateOf((choice?.requestDetails?.quantity ?: current?.quantity ?: 1).toString()) }
    var options by remember(target) { mutableStateOf(current?.selectedOptions.orEmpty().map { it.id }.toSet()) }
    var note by remember(target) { mutableStateOf(choice?.requestDetails?.note ?: current?.note.orEmpty()) }
    var picker by remember(target) { mutableStateOf(false) }
    var memberPicker by remember(target) { mutableStateOf(false) }
    var search by remember(target) { mutableStateOf("") }
    val item = menuItems.firstOrNull { it.first.id == menuItemId }?.first
    val availableOptions = item?.options.orEmpty().filter { it.isAvailable }
    val verifiedOptions = availableOptions.filter { it.id in options }
    val sizeSelected = verifiedOptions.any { it.optionType == "SIZE" }
    val requiresSize = availableOptions.any { it.optionType == "SIZE" } || choice?.requestDetails?.size != null
    val count = quantity.toIntOrNull()
    val canSubmit = !state.loadingCatalog && state.catalogError == null && !state.editingOrder &&
        memberId.isNotBlank() && item != null && count != null && count in 1..100 &&
        verifiedOptions.size <= 20 && (!requiresSize || sizeSelected)

    AlertDialog(
        onDismissRequest = { if (!state.editingOrder) onDismiss() },
        title = { Text(if (choice != null) "Chọn món" else if (current != null) "Sửa món" else "Thêm món") },
        text = {
            Column(
                Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (choice == null && current == null) {
                    Box {
                        OutlinedButton(onClick = { memberPicker = true }, enabled = !state.editingOrder) {
                            Text(members[memberId] ?: "Chọn thành viên")
                        }
                        DropdownMenu(expanded = memberPicker, onDismissRequest = { memberPicker = false }) {
                            members.forEach { (id, name) ->
                                DropdownMenuItem(
                                    text = { Text(name) },
                                    onClick = { memberId = id; memberPicker = false },
                                )
                            }
                        }
                    }
                }
                when {
                    state.loadingCatalog -> Text("Đang tải menu…")
                    state.catalogError != null -> {
                        Text(state.catalogError, color = MaterialTheme.colorScheme.error)
                        TextButton(onClick = onReloadMenu) { Text("Thử lại") }
                    }
                    menuItems.isEmpty() -> Text("Không có món phù hợp trong menu của đơn này.")
                    else -> {
                        OutlinedButton(
                            onClick = { picker = !picker },
                            modifier = Modifier.fillMaxWidth(),
                            enabled = !state.editingOrder,
                        ) { Text(item?.name ?: "Chọn món trong menu") }
                        if (picker || item == null) {
                            OutlinedTextField(
                                value = search,
                                onValueChange = { search = it },
                                label = { Text("Tìm món") },
                                modifier = Modifier.fillMaxWidth(),
                                singleLine = true,
                            )
                            LazyColumn(Modifier.fillMaxWidth().heightIn(max = 144.dp)) {
                                items(
                                    menuItems.filter {
                                        it.first.name.contains(search, ignoreCase = true) ||
                                            it.second?.contains(search, ignoreCase = true) == true
                                    },
                                    key = { it.first.id },
                                ) { (candidate, merchant) ->
                                    TextButton(
                                        onClick = {
                                            if (menuItemId != candidate.id) options = emptySet()
                                            menuItemId = candidate.id
                                            picker = false
                                            search = ""
                                        },
                                        modifier = Modifier.fillMaxWidth(),
                                    ) {
                                        val label = listOfNotNull(candidate.name, merchant, candidate.basePrice.orderMoney())
                                        Text(label.joinToString(" · "))
                                    }
                                }
                            }
                        }
                    }
                }
                OutlinedTextField(
                    value = quantity,
                    onValueChange = { entered -> quantity = entered.filter(Char::isDigit).take(3) },
                    label = { Text("Số lượng (1–100)") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    enabled = !state.editingOrder,
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                )
                choice?.requestDetails?.size?.let { Text("Tin nhắn yêu cầu size $it. Kiểm tra trước khi lưu.") }
                if (item != null) {
                    OptionsEditor(
                        item = item,
                        selected = options,
                        enabled = !state.editingOrder,
                        onSelect = { id, size ->
                            options = when {
                                id in options -> options - id
                                size -> options - availableOptions.filter { it.optionType == "SIZE" }.map { it.id }.toSet() + id
                                else -> options + id
                            }
                        },
                    )
                }
                OutlinedTextField(
                    value = note,
                    onValueChange = { note = it.take(500) },
                    label = { Text("Ghi chú") },
                    enabled = !state.editingOrder,
                    modifier = Modifier.fillMaxWidth(),
                    maxLines = 3,
                )
                state.orderError?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    if (canSubmit) {
                        onSave(EditOrderLine(memberId, item.id, count, verifiedOptions.map { it.id }, note.trim()))
                    }
                },
                enabled = canSubmit,
            ) { Text(if (state.editingOrder) "Đang lưu…" else "Lưu món") }
        },
        dismissButton = { TextButton(onClick = onDismiss, enabled = !state.editingOrder) { Text("Hủy") } },
    )
}

@Composable
private fun OptionsEditor(
    item: MenuCatalogItem,
    selected: Set<String>,
    enabled: Boolean,
    onSelect: (String, Boolean) -> Unit,
) {
    val options = item.options.filter { it.isAvailable }
    if (options.isEmpty()) return
    Column(Modifier.fillMaxWidth().padding(top = 4.dp)) {
        Text("Tùy chọn", style = MaterialTheme.typography.labelLarge)
        options.forEach { option ->
            FilterChip(
                selected = option.id in selected,
                onClick = { onSelect(option.id, option.optionType == "SIZE") },
                label = {
                    val extra = option.additionalPrice.toLongOrNull()?.takeIf { it != 0L }
                    Text(if (extra == null) option.name else "${option.name} · ${option.additionalPrice.orderMoney()}")
                },
                enabled = enabled,
            )
        }
    }
}
