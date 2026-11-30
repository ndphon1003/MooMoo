package app.moomoo.app.feature.payments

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
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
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
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.moomoo.app.ui.components.MooGlyph
import app.moomoo.app.ui.components.MooIcon
import app.moomoo.app.ui.theme.MooColors
import app.moomoo.shared.core.money.formatVnd
import app.moomoo.shared.feature.debts.PaymentRepository
import app.moomoo.shared.feature.debts.paymentTime
import kotlinx.coroutines.CancellationException

/** 22 Chuyển tiền thành công, MoMo style. Reached from the Chuyển tiền sheet (21). */
@Composable
fun TransferDoneScreen(
    groupId: String,
    paymentId: String,
    payments: PaymentRepository,
    onHome: () -> Unit,
    onGroup: () -> Unit,
) {
    val result by payments.result(paymentId).collectAsStateWithLifecycle(null)
    var failed by remember { mutableStateOf(false) }
    LaunchedEffect(paymentId) {
        if (result == null) {
            try {
                payments.loadResult(groupId, paymentId)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                failed = true
            }
        }
    }
    val colors = MaterialTheme.colorScheme
    Column(Modifier.fillMaxSize().background(colors.surface).statusBarsPadding().navigationBarsPadding()) {
        Column(
            Modifier.weight(1f).fillMaxWidth().padding(horizontal = 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            val payment = result
            when {
                payment == null && failed -> Text("Không tải được kết quả giao dịch.", Modifier.padding(top = 120.dp))
                payment == null -> CircularProgressIndicator(Modifier.padding(top = 120.dp))
                else -> {
                    val ok = payment.succeeded
                    Box(
                        Modifier.padding(top = 56.dp).size(96.dp)
                            .background(if (ok) MooColors.ReceiveSoft else MooColors.PaySoft, CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        MooIcon(if (ok) MooGlyph.Check else MooGlyph.Close, if (ok) MooColors.Receive else MooColors.Pay, 40.dp)
                    }
                    Text(
                        if (ok) "Chuyển tiền thành công" else "Chuyển tiền chưa thành công",
                        Modifier.padding(top = 20.dp),
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.Bold,
                    )
                    Text(payment.amountVnd.formatVnd(), fontSize = 40.sp, fontWeight = FontWeight.ExtraBold)
                    Surface(
                        Modifier.fillMaxWidth().padding(top = 24.dp),
                        shape = RoundedCornerShape(18.dp),
                        border = BorderStroke(1.dp, colors.outlineVariant),
                        color = colors.surface,
                    ) {
                        Column(Modifier.padding(horizontal = 18.dp)) {
                            DetailRow("Người nhận", payment.receiver.displayName)
                            HorizontalDivider(color = colors.outlineVariant)
                            payment.receiverWallet?.let {
                                DetailRow("Ví nhận", it.label)
                                HorizontalDivider(color = colors.outlineVariant)
                            }
                            DetailRow("Lời nhắn", payment.message ?: "—")
                            HorizontalDivider(color = colors.outlineVariant)
                            DetailRow("Thời gian", paymentTime(payment.paidAt ?: payment.createdAt))
                            HorizontalDivider(color = colors.outlineVariant)
                            DetailRow("Mã giao dịch", payment.transactionCode)
                        }
                    }
                    Text(
                        if (ok) "Công nợ trong nhóm đã được cập nhật." else "Công nợ trong nhóm giữ nguyên.",
                        Modifier.padding(top = 16.dp),
                        color = colors.onSurfaceVariant,
                        textAlign = TextAlign.Center,
                    )
                }
            }
        }
        HorizontalDivider(color = colors.outlineVariant)
        Row(Modifier.fillMaxWidth().padding(16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            OutlinedButton(onClick = onHome, modifier = Modifier.weight(1f).heightIn(min = 52.dp), shape = RoundedCornerShape(14.dp)) {
                Text("Về trang chủ", color = colors.onSurface, fontWeight = FontWeight.Bold)
            }
            Button(
                onClick = onGroup,
                modifier = Modifier.weight(1f).heightIn(min = 52.dp),
                shape = RoundedCornerShape(14.dp),
                colors = ButtonDefaults.buttonColors(containerColor = colors.primary),
            ) { Text("Về nhóm", fontWeight = FontWeight.Bold) }
        }
    }
}
