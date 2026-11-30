package app.moomoo.app.feature.menus

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.moomoo.app.ui.components.MooGlyph
import app.moomoo.app.ui.components.MooIcon
import app.moomoo.app.ui.components.MooIconBadge
import app.moomoo.app.ui.components.MooDialog
import app.moomoo.shared.feature.menus.MenuRepository
import app.moomoo.shared.feature.menus.PlanMenu

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AddMenuSheet(
    planId: String,
    menus: MenuRepository,
    showSampleMenu: Boolean,
    onDismiss: () -> Unit,
    onSaved: () -> Unit,
    replacing: PlanMenu? = null,
    vm: AddMenuViewModel = viewModel(key = "edit-menu-$planId-${replacing?.id ?: "new"}-${replacing?.updatedAt}") {
        AddMenuViewModel(menus, planId, replacing)
    },
) {
    val state by vm.state.collectAsStateWithLifecycle()
    var pendingReplacementPhoto by remember { mutableStateOf<ByteArray?>(null) }
    var confirmingText by rememberSaveable { mutableStateOf(false) }
    var confirmingDiscard by rememberSaveable { mutableStateOf(false) }
    val picker = rememberMenuPhotoPicker(
        { bytes -> if (replacing == null) vm.usePhoto(bytes) else pendingReplacementPhoto = bytes },
        vm::photoError,
    )
    val busy = state.busy || picker?.busy == true
    val editable = state.editable && !busy
    var showPhotoSources by rememberSaveable { mutableStateOf(false) }
    val colors = MaterialTheme.colorScheme
    val typography = MaterialTheme.typography
    val shape = RoundedCornerShape(16.dp)

    fun finish() {
        vm.consumeSaved()
        onSaved()
    }

    fun dismiss() {
        if (!busy) {
            if (state.savedItems != null) finish()
            else if (replacing != null && state.text != replacing.rawText.orEmpty()) confirmingDiscard = true
            else onDismiss()
        }
    }

    LaunchedEffect(state.savedItems, state.rejectedLines, busy) {
        if (!busy && state.savedItems != null && state.rejectedLines.isEmpty()) finish()
    }

    ModalBottomSheet(
        onDismissRequest = ::dismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        sheetGesturesEnabled = !busy,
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
                if (replacing == null) "Thêm menu" else "Chỉnh sửa menu",
                modifier = Modifier.padding(horizontal = 42.dp),
                style = typography.titleLarge.copy(fontSize = 20.sp),
                textAlign = TextAlign.Center,
            )
            IconButton(
                onClick = ::dismiss,
                enabled = !busy,
                modifier = Modifier.align(Alignment.CenterEnd).semantics { contentDescription = "Đóng thêm menu" },
            ) {
                Box(Modifier.size(34.dp).background(colors.surfaceVariant, CircleShape), contentAlignment = Alignment.Center) {
                    MooIcon(MooGlyph.Close, colors.onSurface, 21.dp)
                }
            }
        }
        Column(
            Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())
                .padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 20.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            if (replacing != null) {
                Text(
                    "Thay menu có thể yêu cầu lên lại đơn nháp. Đơn đã duyệt được giữ nguyên.",
                    style = typography.bodyMedium,
                    color = colors.onSurfaceVariant,
                )
            }
            Surface(
                color = colors.surface,
                shape = shape,
                border = BorderStroke(1.dp, colors.outlineVariant),
            ) {
                Column {
                    MenuSource(
                        title = "Chụp hoặc chọn ảnh menu",
                        subtitle = if (picker == null) "Ảnh menu chưa hỗ trợ trên thiết bị này" else "Trợ lý đọc tên món và giá",
                        glyph = MooGlyph.Camera,
                        enabled = editable && picker != null,
                    ) {
                        if (picker?.capture != null) showPhotoSources = true else picker?.choose?.invoke()
                    }
                    if (showSampleMenu && replacing == null) {
                        HorizontalDivider(color = colors.outlineVariant)
                        MenuSource("Dùng menu mẫu", "Mì cay Sasin · 5 món", MooGlyph.Store, editable, vm::useSample)
                    }
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "Hoặc dán menu",
                    style = typography.bodyMedium,
                    fontWeight = FontWeight.Bold,
                    color = colors.onSurface,
                )
                OutlinedTextField(
                    value = state.text,
                    onValueChange = vm::editText,
                    enabled = editable,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 112.dp)
                        .semantics { contentDescription = "Nội dung menu" },
                    minLines = 3,
                    maxLines = 5,
                    shape = RoundedCornerShape(12.dp),
                    placeholder = { Text("Mỗi dòng một món\nTrà đào - 60000\nTrà đào thêm thạch - 90k") },
                    textStyle = typography.bodyLarge,
                    isError = state.textTooLong,
                    colors = OutlinedTextFieldDefaults.colors(unfocusedBorderColor = colors.outlineVariant),
                )
            }
            val items = state.savedItems
            val progress = state.work?.label ?: if (picker?.busy == true) "Đang chuẩn bị ảnh…" else null
            if (progress != null) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                ) {
                    CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                    Text(progress, style = typography.bodyMedium)
                }
            }
            val message = when {
                state.textTooLong -> "Menu tối đa 20.000 ký tự."
                items == null && state.rejectedLines.isNotEmpty() ->
                    "Chưa lưu menu. Kiểm tra các dòng: ${state.rejectedLines.joinToString()}."
                items != null && state.rejectedLines.isNotEmpty() ->
                    "Đã lưu $items món. Các dòng sau chưa được lưu: ${state.rejectedLines.joinToString()}."
                else -> state.error
            }
            if (message != null) {
                Text(
                    message,
                    Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    style = typography.bodyMedium,
                    color = if (items != null) colors.onSurface else colors.error,
                )
            }
            if (state.canRetryPhoto && editable) {
                TextButton(onClick = vm::retryPhoto) { Text("Thử lại ảnh menu") }
            }
        }
        HorizontalDivider(color = colors.outlineVariant)
        val canSubmit = !busy && (state.canSaveText || state.savedItems != null)
        OutlinedButton(
            onClick = {
                if (state.savedItems != null) finish()
                else if (replacing != null) confirmingText = true
                else vm.usePastedText()
            },
            enabled = canSubmit,
            modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 12.dp)
                .heightIn(min = 50.dp),
            shape = RoundedCornerShape(12.dp),
            border = BorderStroke(1.dp, if (canSubmit) colors.primary else colors.outlineVariant),
            colors = ButtonDefaults.outlinedButtonColors(
                contentColor = colors.onSurface,
                disabledContentColor = colors.onSurface.copy(alpha = 0.65f),
            ),
        ) {
            Text(
                if (state.savedItems != null) "Về plan" else "Lưu menu",
                style = typography.titleMedium,
                fontWeight = FontWeight.Bold,
            )
        }
    }

    if (showPhotoSources && picker != null) {
        MooDialog(
            onDismiss = { showPhotoSources = false },
            title = "Thêm ảnh menu",
            primaryLabel = "Chọn ảnh",
            onPrimary = { showPhotoSources = false; picker.choose() },
            secondaryLabel = "Chụp ảnh",
            onSecondary = { showPhotoSources = false; picker.capture?.invoke() },
        ) { Text("Chụp ảnh mới hoặc chọn một ảnh từ thư viện.") }
    }
    if (confirmingText || pendingReplacementPhoto != null) {
        val photo = pendingReplacementPhoto
        val preview = remember(photo) { photo?.let(::decodeMenuImage) }
        MooDialog(
            title = "Thay menu này?",
            onDismiss = { confirmingText = false; pendingReplacementPhoto = null },
            primaryLabel = "Thay menu",
            secondaryLabel = "Quay lại",
            onPrimary = {
                confirmingText = false
                pendingReplacementPhoto = null
                if (photo != null) vm.usePhoto(photo) else vm.usePastedText()
            },
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (preview != null) Image(preview, contentDescription = "Ảnh menu mới", modifier = Modifier.fillMaxWidth().heightIn(max = 160.dp), contentScale = ContentScale.Fit)
                Text("Menu hiện tại sẽ được thay. Bạn có thể cần lên lại đơn nháp; đơn đã duyệt không đổi.")
            }
        }
    }
    if (confirmingDiscard) {
        MooDialog(
            title = "Bỏ thay đổi?",
            onDismiss = { confirmingDiscard = false },
            primaryLabel = "Tiếp tục sửa",
            onPrimary = { confirmingDiscard = false },
            secondaryLabel = "Bỏ thay đổi",
            onSecondary = { confirmingDiscard = false; onDismiss() },
        ) { Text("Nội dung bạn vừa nhập chưa được lưu.") }
    }
}

@Composable
private fun MenuSource(
    title: String,
    subtitle: String,
    glyph: MooGlyph,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Surface(onClick = onClick, enabled = enabled, modifier = Modifier.semantics { role = Role.Button }) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 68.dp).padding(horizontal = 15.dp, vertical = 9.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            MooIconBadge(glyph, size = 38.dp, iconSize = 19.dp)
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold)
                Text(subtitle, color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
            }
            MooIcon(MooGlyph.Right, colors.onSurface, 16.dp)
        }
    }
}
