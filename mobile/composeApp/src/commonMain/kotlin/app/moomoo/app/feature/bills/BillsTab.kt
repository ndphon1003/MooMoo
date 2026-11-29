package app.moomoo.app.feature.bills

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.moomoo.app.feature.menus.rememberMenuPhotoPicker
import app.moomoo.app.ui.components.MooGlyph
import app.moomoo.app.ui.components.MooIcon
import app.moomoo.app.ui.components.MooIconBadge

@Composable
internal fun BillsTab(hasConfirmedOrder: Boolean, canAddBill: Boolean, showSampleBill: Boolean) {
    val colors = MaterialTheme.colorScheme
    val enabled = hasConfirmedOrder && canAddBill
    var addingBill by rememberSaveable { mutableStateOf(false) }

    Column(Modifier.fillMaxSize().background(colors.background)) {
        Column(
            Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState())
                .padding(start = 20.dp, end = 20.dp, top = 76.dp, bottom = 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            MooIconBadge(MooGlyph.Receipt, size = 66.dp, iconSize = 23.dp)
            Text(
                "Chưa có hóa đơn",
                modifier = Modifier.padding(top = 14.dp),
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold,
            )
            Text(
                if (hasConfirmedOrder) "Thanh toán xong thì chụp bill để đối soát và chia tiền."
                else "Duyệt đơn trước khi thêm hóa đơn.",
                modifier = Modifier.padding(top = 4.dp),
                textAlign = TextAlign.Center,
                style = MaterialTheme.typography.bodyMedium,
                color = colors.onSurfaceVariant,
            )
        }
        Surface(color = colors.surface, shadowElevation = 3.dp) {
            Button(
                onClick = { addingBill = true },
                enabled = enabled,
                modifier = Modifier.fillMaxWidth().navigationBarsPadding()
                    .padding(horizontal = 16.dp, vertical = 12.dp).heightIn(min = 48.dp),
                shape = RoundedCornerShape(12.dp),
            ) {
                val contentColor = if (enabled) colors.onPrimary else colors.onSurface.copy(alpha = 0.38f)
                MooIcon(MooGlyph.Plus, contentColor, 20.dp)
                Text("Thêm hóa đơn", Modifier.padding(start = 8.dp), style = MaterialTheme.typography.titleMedium)
            }
        }
    }
    if (addingBill && enabled) AddBillSheet(showSampleBill) { addingBill = false }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AddBillSheet(showSampleBill: Boolean, onDismiss: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    var choosingSource by rememberSaveable { mutableStateOf(false) }
    var feedback by remember { mutableStateOf<BillIntakeFeedback?>(null) }
    val picker = rememberMenuPhotoPicker(
        onPhoto = { feedback = BillIntakeFeedback.PhotoSelected },
        onError = { feedback = BillIntakeFeedback.PhotoError(it) },
    )
    val busy = picker?.busy == true

    ModalBottomSheet(
        onDismissRequest = { if (!busy) onDismiss() },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        sheetGesturesEnabled = !busy,
        containerColor = colors.surface,
        shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
        dragHandle = {
            Box(Modifier.fillMaxWidth().padding(top = 8.dp), contentAlignment = Alignment.Center) {
                Box(Modifier.size(41.dp, 4.dp).background(colors.outlineVariant, CircleShape))
            }
        },
    ) {
        Box(Modifier.fillMaxWidth().padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
            Text(
                "Thêm hóa đơn",
                modifier = Modifier.padding(horizontal = 44.dp),
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center,
            )
            IconButton(
                onClick = onDismiss,
                enabled = !busy,
                modifier = Modifier.align(Alignment.CenterEnd).semantics { contentDescription = "Đóng thêm hóa đơn" },
            ) {
                Box(Modifier.size(34.dp).background(colors.surfaceVariant, CircleShape), contentAlignment = Alignment.Center) {
                    MooIcon(MooGlyph.Close, colors.onSurface, 21.dp)
                }
            }
        }
        Column(
            Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())
                .padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Surface(
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, colors.outlineVariant),
                color = colors.surface,
            ) {
                Column {
                    BillSource(
                        "Chụp hoặc chọn ảnh bill",
                        if (picker != null) "Trợ lý đọc món, giá, voucher, số thực trả" else "Thiết bị chưa hỗ trợ chọn ảnh",
                        MooGlyph.Camera,
                        enabled = picker != null && !busy,
                    ) {
                        feedback = null
                        if (picker?.capture != null) choosingSource = true else picker?.choose?.invoke()
                    }
                    if (showSampleBill) {
                        HorizontalDivider(color = colors.outlineVariant)
                        BillSource("Dùng bill mẫu", "Bill của quán cho đơn vừa duyệt", MooGlyph.Receipt, !busy) {
                            feedback = BillIntakeFeedback.SampleUnavailable
                        }
                    }
                    HorizontalDivider(color = colors.outlineVariant)
                    BillSource("Nhập tay", "Khi ảnh mờ hoặc không giữ bill", MooGlyph.Keyboard, !busy) {
                        feedback = BillIntakeFeedback.ManualUnavailable
                    }
                }
            }
            val message = if (busy) "Đang chuẩn bị ảnh…" else feedback?.message
            if (message != null) {
                Text(
                    message,
                    Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    color = if (feedback is BillIntakeFeedback.PhotoError) colors.error else colors.onSurfaceVariant,
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
        }
    }
    if (choosingSource && picker != null) {
        AlertDialog(
            onDismissRequest = { choosingSource = false },
            title = { Text("Thêm ảnh hóa đơn") },
            text = { Text("Chụp ảnh mới hoặc chọn một ảnh từ thư viện.") },
            dismissButton = {
                TextButton(onClick = {
                    choosingSource = false
                    picker.capture?.invoke()
                }) { Text("Chụp ảnh") }
            },
            confirmButton = {
                TextButton(onClick = {
                    choosingSource = false
                    picker.choose()
                }) { Text("Chọn ảnh") }
            },
        )
    }
}

@Composable
private fun BillSource(
    title: String,
    subtitle: String,
    glyph: MooGlyph,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Surface(
        onClick = onClick,
        enabled = enabled,
        color = Color.Transparent,
        modifier = Modifier.semantics { role = Role.Button },
    ) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 67.dp).padding(horizontal = 15.dp, vertical = 9.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            MooIconBadge(glyph, size = 37.dp, iconSize = 19.dp)
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold)
                Text(subtitle, style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
            }
            MooIcon(MooGlyph.Right, colors.onSurface, 16.dp)
        }
    }
}

private sealed class BillIntakeFeedback(val message: String) {
    data object PhotoSelected : BillIntakeFeedback("Đã đọc ảnh trên thiết bị. Chưa thể lưu hóa đơn.")
    data object SampleUnavailable : BillIntakeFeedback("Bill mẫu chưa sẵn sàng.")
    data object ManualUnavailable : BillIntakeFeedback("Nhập tay hóa đơn chưa sẵn sàng.")
    class PhotoError(message: String) : BillIntakeFeedback(message)
}
