package app.moomoo.app.feature.debts

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.moomoo.app.ui.components.MooCard
import app.moomoo.app.ui.components.MooTopBar
import app.moomoo.shared.core.money.formatVnd
import app.moomoo.shared.feature.debts.DebtRepository
import app.moomoo.shared.feature.debts.SourceBill
import kotlinx.coroutines.CancellationException

@Composable
fun SourceBillScreen(groupId: String, billId: String, debts: DebtRepository, onBack: () -> Unit) {
    DebtStatusBar()
    var bill by remember(groupId, billId) { mutableStateOf<SourceBill?>(null) }
    var failed by remember(groupId, billId) { mutableStateOf(false) }
    var attempt by remember(groupId, billId) { mutableStateOf(0) }
    LaunchedEffect(groupId, billId, attempt) {
        failed = false
        bill = null
        try { bill = debts.bill(groupId, billId) }
        catch (e: CancellationException) { throw e }
        catch (_: Exception) { failed = true }
    }
    val colors = MaterialTheme.colorScheme
    Column(Modifier.fillMaxSize().background(colors.background)) {
        MooTopBar("Hóa đơn", subtitle = bill?.plan?.title, onBack = onBack)
        val current = bill
        if (current == null) {
            Column(Modifier.fillMaxWidth().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                if (!failed) CircularProgressIndicator()
                else { Text("Không tải được hóa đơn."); Button(onClick = { attempt++ }) { Text("Thử lại") } }
            }
        } else {
            Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                MooCard {
                    Text("Hóa đơn đã chốt", style = MaterialTheme.typography.titleLarge)
                    current.billNumber?.let { Text("#$it", color = colors.onSurfaceVariant) }
                    Text((current.totalAmount.toLongOrNull() ?: 0L).formatVnd(), style = MaterialTheme.typography.headlineMedium, color = colors.primary)
                    Text(current.merchantName ?: current.plan.title, fontWeight = FontWeight.SemiBold)
                    Text("Người trả: ${current.paidBy}", color = colors.onSurfaceVariant)
                    HorizontalDivider()
                    if (current.items.isEmpty()) Text("Hóa đơn không có chi tiết món.", color = colors.onSurfaceVariant)
                    current.items.forEach { item ->
                        Row(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
                            Text("${item.quantity} × ${item.itemName}", Modifier.weight(1f))
                            Text((item.totalAmount.toLongOrNull() ?: 0L).formatVnd(), fontWeight = FontWeight.SemiBold)
                        }
                    }
                    HorizontalDivider()
                    BillTotal("Tạm tính", current.subtotal)
                    if (current.totalDiscount != "0") BillTotal("Giảm giá", "-${current.totalDiscount}")
                    if (current.totalFee != "0") BillTotal("Phí", current.totalFee)
                    BillTotal("Thực trả", current.totalAmount, bold = true)
                }
                if (current.splits.isNotEmpty()) {
                    Text("Mỗi người trả", style = MaterialTheme.typography.titleMedium)
                    MooCard {
                        current.splits.forEach { share -> BillTotal(share.displayName, share.amount) }
                    }
                }
            }
        }
    }
}

@Composable
private fun BillTotal(label: String, amount: String, bold: Boolean = false) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Text(label, Modifier.weight(1f), fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal)
        Text((amount.toLongOrNull() ?: 0L).formatVnd(), fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal)
    }
}
