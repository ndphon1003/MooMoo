package app.moomoo.app.feature.bills

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.moomoo.app.ui.components.MooGlyph
import app.moomoo.app.ui.components.MooIcon
import app.moomoo.shared.feature.bills.Allocation
import app.moomoo.shared.feature.bills.PlanBill

/**
 * Screen 17: which receipt lines the voucher applies to, and whether it is shared by item price or
 * equally. The app only states the choice; the backend computes every share (largest remainder).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun VoucherSheet(
    bill: PlanBill,
    members: Map<String, String>,
    onDismiss: () -> Unit,
    onConfirm: (Allocation) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val current = bill.discountAllocation
    var selected by remember(bill.id) { mutableStateOf(current.billIndices?.toSet() ?: bill.items.indices.toSet()) }
    var equal by remember(bill.id) { mutableStateOf(current.method == "EQUAL") }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = colors.surface,
        shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
    ) {
        Box(Modifier.fillMaxWidth().padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
            Text("Voucher ${amount(bill.totalDiscount)}", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            IconButton(
                onClick = onDismiss,
                modifier = Modifier.align(Alignment.CenterEnd).semantics { contentDescription = "Đóng voucher" },
            ) {
                Box(Modifier.size(34.dp).background(colors.surfaceVariant, CircleShape), contentAlignment = Alignment.Center) {
                    MooIcon(MooGlyph.Close, colors.onSurface, 21.dp)
                }
            }
        }
        Column(
            Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text("Áp cho món nào", fontWeight = FontWeight.SemiBold)
            bill.items.forEachIndexed { index, item ->
                if (index > 0) HorizontalDivider(color = colors.outlineVariant)
                val names = item.matches.map { members[it.memberId] ?: "?" }.distinct().joinToString(", ")
                val checked = index in selected
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 52.dp).toggleable(
                        value = checked,
                        role = Role.Checkbox,
                        onValueChange = { selected = if (it) selected + index else selected - index },
                    ),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Checkbox(checked = checked, onCheckedChange = null)
                    Text(item.itemName, Modifier.padding(start = 8.dp))
                    Text(if (names.isEmpty()) "" else " · $names", Modifier.weight(1f), color = colors.onSurfaceVariant)
                    Text(amount(item.totalAmount))
                }
            }
            Text("Chia thế nào", Modifier.padding(top = 10.dp), fontWeight = FontWeight.SemiBold)
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                SegmentedButton(selected = !equal, onClick = { equal = false }, shape = SegmentedButtonDefaults.itemShape(0, 2)) {
                    Text("Theo giá món")
                }
                SegmentedButton(selected = equal, onClick = { equal = true }, shape = SegmentedButtonDefaults.itemShape(1, 2)) {
                    Text("Chia đều")
                }
            }
            Text(
                if (equal) {
                    "Chỉ chia đều khoản giảm giá cho những người có món được chọn. Tổng hoá đơn và phí vẫn tính theo tiền món."
                } else {
                    "Ai có món được giảm đắt hơn thì được giảm nhiều hơn."
                },
                color = colors.onSurfaceVariant,
                style = MaterialTheme.typography.bodyMedium,
            )
        }
        HorizontalDivider(color = colors.outlineVariant)
        Button(
            onClick = {
                val indices = selected.sorted().takeIf { it.size < bill.items.size }
                onConfirm(Allocation(if (equal) "EQUAL" else "PROPORTIONAL", indices))
            },
            enabled = selected.isNotEmpty(),
            modifier = Modifier.fillMaxWidth().navigationBarsPadding().padding(16.dp).heightIn(min = 48.dp),
            shape = RoundedCornerShape(12.dp),
        ) {
            Text(if (selected.isEmpty()) "Chọn ít nhất một món" else "Xác nhận", style = MaterialTheme.typography.titleMedium)
        }
    }
}
