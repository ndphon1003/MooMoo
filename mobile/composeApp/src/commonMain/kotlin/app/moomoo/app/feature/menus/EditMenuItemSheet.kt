package app.moomoo.app.feature.menus

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.moomoo.app.ui.components.MooDialog
import app.moomoo.app.ui.components.MooGlyph
import app.moomoo.app.ui.components.MooIcon
import app.moomoo.shared.core.money.formatVnd
import app.moomoo.shared.feature.menus.MenuCatalogItem
import app.moomoo.shared.feature.menus.MenuOptionDraft
import app.moomoo.shared.feature.menus.MenuOptionType
import app.moomoo.shared.feature.menus.MenuRepository
import app.moomoo.shared.feature.menus.parseVnd

/** Screen 06 follow-up: edit one extracted dish (name, price, size/topping) or add a new one. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun EditMenuItemSheet(
    planId: String,
    menuId: String,
    item: MenuCatalogItem?,
    menus: MenuRepository,
    /** Changes each time the editor opens, so a reopened dish starts from fresh data. */
    session: Int,
    onDone: (MenuItemOutcome) -> Unit,
    onDismiss: () -> Unit,
    vm: MenuItemEditorViewModel = viewModel(key = "menu-item-$planId-$menuId-${item?.id ?: "new"}-$session") {
        MenuItemEditorViewModel(menus, planId, menuId, item)
    },
) {
    val state by vm.state.collectAsStateWithLifecycle()
    var confirmingRemove by rememberSaveable { mutableStateOf(false) }
    var confirmingDiscard by rememberSaveable { mutableStateOf(false) }
    val colors = MaterialTheme.colorScheme
    val typography = MaterialTheme.typography
    val draft = state.draft

    LaunchedEffect(state.outcome) { state.outcome?.let(onDone) }

    fun dismiss() {
        if (state.busy) return
        if (vm.hasChanges) confirmingDiscard = true else onDismiss()
    }

    ModalBottomSheet(
        onDismissRequest = ::dismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = { !vm.hasChanges }),
        sheetGesturesEnabled = !state.busy,
        containerColor = colors.surface,
        shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
        dragHandle = {
            Box(Modifier.fillMaxWidth().padding(top = 8.dp), contentAlignment = Alignment.Center) {
                Box(Modifier.size(width = 42.dp, height = 4.dp).background(colors.outlineVariant, CircleShape))
            }
        },
    ) {
        Box(Modifier.fillMaxWidth().padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
            Text(
                if (vm.isNew) "Thêm món" else "Sửa món",
                modifier = Modifier.padding(horizontal = 42.dp),
                style = typography.titleLarge.copy(fontSize = 20.sp),
                textAlign = TextAlign.Center,
            )
            IconButton(
                onClick = ::dismiss,
                enabled = !state.busy,
                modifier = Modifier.align(Alignment.CenterEnd).semantics { contentDescription = "Đóng sửa món" },
            ) {
                Box(Modifier.size(34.dp).background(colors.surfaceVariant, CircleShape), contentAlignment = Alignment.Center) {
                    MooIcon(MooGlyph.Close, colors.onSurface, 21.dp)
                }
            }
        }
        Column(
            Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())
                .padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            if (!vm.isNew) {
                Text(
                    "Đổi giá sẽ cập nhật đơn nháp. Đổi size/topping có thể cần lên lại đơn nháp. Đơn đã duyệt giữ nguyên.",
                    style = typography.bodyMedium,
                    color = colors.onSurfaceVariant,
                )
            }
            Field("Tên món") {
                MooTextField(
                    value = draft.name,
                    onChange = { name -> vm.edit { it.copy(name = name.take(200)) } },
                    description = "Tên món",
                    placeholder = "Ví dụ: Trà sữa trân châu",
                    error = state.errors.name,
                    enabled = !state.busy,
                )
            }
            Field("Giá") {
                MooTextField(
                    value = draft.price,
                    onChange = { price -> vm.edit { it.copy(price = price.take(16)) } },
                    description = "Giá món",
                    placeholder = "35000",
                    error = state.errors.price,
                    enabled = !state.busy,
                    numeric = true,
                    suffix = "₫",
                    hint = parseVnd(draft.price)?.formatVnd(),
                )
            }
            HorizontalDivider(color = colors.outlineVariant)
            Text("Size và topping", style = typography.bodyMedium, fontWeight = FontWeight.Bold)
            if (draft.options.isEmpty()) {
                Text("Món chưa có size hay topping.", style = typography.bodyMedium, color = colors.onSurfaceVariant)
            }
            draft.options.forEachIndexed { index, option ->
                OptionRow(
                    index = index,
                    option = option,
                    error = state.errors.options[index],
                    enabled = !state.busy,
                    onChange = { vm.updateOption(index, it) },
                    onRemove = { vm.removeOption(index) },
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                AddOptionButton("Thêm size", !state.busy && draft.options.size < 30) { vm.addOption(MenuOptionType.Size) }
                AddOptionButton("Thêm topping", !state.busy && draft.options.size < 30) { vm.addOption(MenuOptionType.Topping) }
            }
            if (state.busy) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                    Text("Đang lưu…", style = typography.bodyMedium)
                }
            }
            state.error?.let {
                Text(it, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = colors.error, style = typography.bodyMedium)
            }
            if (!vm.isNew) {
                TextButton(
                    onClick = { confirmingRemove = true },
                    enabled = !state.busy,
                    modifier = Modifier.fillMaxWidth(),
                ) { Text("Xóa món khỏi menu", color = colors.error, fontWeight = FontWeight.SemiBold) }
            }
        }
        HorizontalDivider(color = colors.outlineVariant)
        Button(
            onClick = vm::save,
            enabled = !state.busy,
            modifier = Modifier.fillMaxWidth().padding(16.dp).heightIn(min = 50.dp),
            shape = RoundedCornerShape(12.dp),
            colors = ButtonDefaults.buttonColors(containerColor = colors.primary),
        ) {
            Text(if (vm.isNew) "Thêm vào menu" else "Lưu món", style = typography.titleMedium, fontWeight = FontWeight.Bold)
        }
    }

    if (confirmingRemove) {
        MooDialog(
            title = "Xóa “${item?.name.orEmpty()}”?",
            onDismiss = { confirmingRemove = false },
            primaryLabel = "Xóa món",
            onPrimary = { confirmingRemove = false; vm.remove() },
            secondaryLabel = "Quay lại",
            destructive = true,
        ) { Text("Món sẽ không còn trong menu cho đơn mới. Đơn nháp có món này cần lên lại; đơn đã duyệt giữ nguyên.") }
    }
    if (confirmingDiscard) {
        MooDialog(
            title = "Bỏ thay đổi?",
            onDismiss = { confirmingDiscard = false },
            primaryLabel = "Tiếp tục sửa",
            onPrimary = { confirmingDiscard = false },
            secondaryLabel = "Bỏ thay đổi",
            onSecondary = { confirmingDiscard = false; onDismiss() },
        ) { Text("Thông tin món bạn vừa nhập chưa được lưu.") }
    }
}

@Composable
private fun Field(label: String, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold)
        content()
    }
}

@Composable
private fun MooTextField(
    value: String,
    onChange: (String) -> Unit,
    description: String,
    placeholder: String,
    error: String?,
    enabled: Boolean,
    modifier: Modifier = Modifier.fillMaxWidth(),
    numeric: Boolean = false,
    suffix: String? = null,
    hint: String? = null,
) {
    val colors = MaterialTheme.colorScheme
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        enabled = enabled,
        singleLine = true,
        modifier = modifier.semantics { contentDescription = description },
        shape = RoundedCornerShape(12.dp),
        placeholder = { Text(placeholder) },
        suffix = suffix?.let { { Text(it) } },
        isError = error != null,
        supportingText = (error ?: hint)?.let { { Text(it) } },
        keyboardOptions = if (numeric) KeyboardOptions(keyboardType = KeyboardType.Number) else KeyboardOptions.Default,
        colors = OutlinedTextFieldDefaults.colors(unfocusedBorderColor = colors.outlineVariant),
    )
}

@Composable
private fun OptionRow(
    index: Int,
    option: MenuOptionDraft,
    error: String?,
    enabled: Boolean,
    onChange: (MenuOptionDraft) -> Unit,
    onRemove: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Surface(shape = RoundedCornerShape(16.dp), border = BorderStroke(1.dp, colors.outlineVariant), color = colors.surface) {
        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf(MenuOptionType.Size, MenuOptionType.Topping).forEach { type ->
                    FilterChip(
                        selected = option.type == type,
                        onClick = { onChange(option.copy(type = type)) },
                        enabled = enabled,
                        label = { Text(type.label) },
                    )
                }
                if (option.type == MenuOptionType.Customization) {
                    FilterChip(selected = true, onClick = {}, enabled = enabled, label = { Text(option.type.label) })
                }
                Box(Modifier.weight(1f))
                IconButton(
                    onClick = onRemove,
                    enabled = enabled,
                    modifier = Modifier.semantics { contentDescription = "Bỏ tùy chọn ${index + 1}" },
                ) { MooIcon(MooGlyph.Close, colors.onSurfaceVariant, 18.dp) }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                MooTextField(
                    value = option.name,
                    onChange = { onChange(option.copy(name = it.take(200))) },
                    description = "Tên tùy chọn ${index + 1}",
                    placeholder = if (option.type == MenuOptionType.Size) "L" else "Trân châu",
                    error = null,
                    enabled = enabled,
                    modifier = Modifier.weight(1f),
                )
                MooTextField(
                    value = option.price,
                    onChange = { onChange(option.copy(price = it.take(16))) },
                    description = "Giá thêm tùy chọn ${index + 1}",
                    placeholder = "+0",
                    error = null,
                    enabled = enabled,
                    modifier = Modifier.width(132.dp),
                    numeric = true,
                    suffix = "₫",
                )
            }
            error?.let { Text(it, color = colors.error, style = MaterialTheme.typography.bodySmall) }
        }
    }
}

@Composable
private fun AddOptionButton(label: String, enabled: Boolean, onClick: () -> Unit) {
    OutlinedButton(
        onClick = onClick,
        enabled = enabled,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
    ) {
        MooIcon(MooGlyph.Plus, MaterialTheme.colorScheme.primary, 16.dp)
        Text(label, Modifier.padding(start = 6.dp), color = MaterialTheme.colorScheme.onSurface)
    }
}
