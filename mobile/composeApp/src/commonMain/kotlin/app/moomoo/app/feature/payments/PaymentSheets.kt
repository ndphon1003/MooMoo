package app.moomoo.app.feature.payments

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.moomoo.app.ui.components.MemberAvatar
import app.moomoo.app.ui.components.MooGlyph
import app.moomoo.app.ui.components.MooIcon
import app.moomoo.shared.core.money.formatVnd
import app.moomoo.shared.feature.debts.DebtPair
import app.moomoo.shared.feature.debts.DebtRepository
import app.moomoo.shared.feature.debts.PaymentRepository
import app.moomoo.shared.feature.debts.PaymentResult
import app.moomoo.shared.feature.debts.paymentRequestMessage
import app.moomoo.shared.feature.users.ProfileRepository

/** Bottom sheet frame shared by screens 19 and 21: handle, centered title, close button, footer. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PaymentSheet(
    title: String,
    busy: Boolean,
    onDismiss: () -> Unit,
    footer: @Composable ColumnScope.() -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    ModalBottomSheet(
        onDismissRequest = { if (!busy) onDismiss() },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = { !busy }),
        containerColor = colors.surface,
        shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
        dragHandle = {
            Box(Modifier.fillMaxWidth().padding(top = 8.dp), contentAlignment = Alignment.Center) {
                Box(Modifier.size(width = 42.dp, height = 4.dp).background(colors.outlineVariant, CircleShape))
            }
        },
    ) {
        Box(Modifier.fillMaxWidth().padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
            Text(title, Modifier.padding(horizontal = 42.dp), style = MaterialTheme.typography.titleLarge.copy(fontSize = 20.sp))
            IconButton(
                onClick = onDismiss,
                enabled = !busy,
                modifier = Modifier.align(Alignment.CenterEnd).semantics { contentDescription = "Đóng" },
            ) {
                Box(Modifier.size(34.dp).background(colors.surfaceVariant, CircleShape), contentAlignment = Alignment.Center) {
                    MooIcon(MooGlyph.Close, colors.onSurface, 21.dp)
                }
            }
        }
        Column(
            Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
            content = content,
        )
        HorizontalDivider(color = colors.outlineVariant)
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp), content = footer)
    }
}

@Composable
private fun PrimaryButton(label: String, enabled: Boolean, busy: Boolean, glyph: MooGlyph? = null, onClick: () -> Unit) {
    Button(
        onClick = onClick,
        enabled = enabled && !busy,
        modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp),
        shape = RoundedCornerShape(14.dp),
        colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary),
    ) {
        if (busy) {
            CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = MaterialTheme.colorScheme.onPrimary)
        } else {
            glyph?.let { MooIcon(it, MaterialTheme.colorScheme.onPrimary, 18.dp) }
            Text(label, Modifier.padding(start = if (glyph != null) 8.dp else 0.dp), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
        }
    }
}

@Composable
private fun Problem(text: String?) {
    text?.let {
        Text(it, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
    }
}

/** 21 Chuyển tiền: pays the net debt to one member from the simulated MoMo wallet. */
@Composable
internal fun TransferSheet(
    groupId: String,
    groupName: String,
    receiverMemberId: String?,
    debts: DebtRepository,
    payments: PaymentRepository,
    profiles: ProfileRepository,
    onDismiss: () -> Unit,
    onDone: (PaymentResult) -> Unit,
    vm: TransferViewModel = viewModel(key = "transfer-$groupId-$receiverMemberId") {
        TransferViewModel(debts, payments, profiles, groupId, receiverMemberId)
    },
) {
    val state by vm.state.collectAsStateWithLifecycle()
    val colors = MaterialTheme.colorScheme
    LaunchedEffect(state.done) { state.done?.let(onDone) }
    val debt = state.selected
    PaymentSheet(
        "Chuyển tiền",
        busy = state.busy,
        onDismiss = onDismiss,
        footer = {
            if (debt != null) {
                PrimaryButton(
                    "Xác nhận chuyển ${state.amount.formatVnd()}",
                    enabled = !state.notEnough,
                    busy = state.busy,
                    onClick = vm::confirm,
                )
            } else {
                TextButton(onClick = onDismiss, modifier = Modifier.fillMaxWidth()) { Text("Đóng") }
            }
        },
    ) {
        when {
            state.loading -> CircularProgressIndicator(Modifier.align(Alignment.CenterHorizontally))
            debt == null && state.options.isEmpty() -> Text(
                state.error ?: "Bạn không còn nợ ai trong nhóm.",
                Modifier.fillMaxWidth().padding(vertical = 16.dp),
                textAlign = TextAlign.Center,
                color = colors.onSurfaceVariant,
            )
            debt == null -> {
                Text("Chọn người nhận", fontWeight = FontWeight.Bold)
                state.options.forEach { option ->
                    PersonRow(option, showPayer = false, onClick = { vm.choose(option) })
                }
            }
            else -> {
                MemberAvatar(debt.receiver.displayName, debt.receiver.avatarKey, debt.receiver.userId, size = 64)
                Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(debt.receiver.displayName, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    Text("Thành viên $groupName", color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
                    Text(
                        state.amount.formatVnd(),
                        Modifier.padding(top = 8.dp),
                        color = colors.primary,
                        fontWeight = FontWeight.ExtraBold,
                        fontSize = 34.sp,
                    )
                }
                Surface(shape = RoundedCornerShape(16.dp), border = BorderStroke(1.dp, colors.outlineVariant), color = colors.surface) {
                    Column(Modifier.padding(horizontal = 16.dp)) {
                        DetailRow("Cho", debt.planTitles().ifEmpty { "Công nợ nhóm" })
                        HorizontalDivider(color = colors.outlineVariant)
                        Column(Modifier.padding(vertical = 10.dp)) {
                            Text("Lời nhắn", color = colors.onSurfaceVariant)
                            OutlinedTextField(
                                value = state.message,
                                onValueChange = vm::editMessage,
                                enabled = !state.busy,
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth().semantics { contentDescription = "Lời nhắn" },
                                shape = RoundedCornerShape(12.dp),
                                colors = OutlinedTextFieldDefaults.colors(unfocusedBorderColor = colors.outlineVariant),
                            )
                        }
                        HorizontalDivider(color = colors.outlineVariant)
                        DetailRow(
                            "Nguồn tiền",
                            state.wallet?.let { "Ví MoMo · ${it.balanceVnd.formatVnd()}" } ?: "Ví MoMo",
                        )
                        HorizontalDivider(color = colors.outlineVariant)
                        // US-03: the money lands in the receiver's own (simulated) wallet, mapped to their account.
                        DetailRow("Nhận vào", "Ví MoMo của ${debt.receiver.displayName}")
                    }
                }
                Text(
                    "Mô phỏng: ví MoMo của mỗi tài khoản demo là ví giả, không chuyển tiền thật.",
                    color = colors.onSurfaceVariant,
                    style = MaterialTheme.typography.bodySmall,
                )
                if (state.notEnough) Problem("Ví MoMo không đủ tiền cho khoản này.")
                Problem(state.error)
            }
        }
    }
}

/** 19 Gửi yêu cầu thanh toán: one MoMo request per chosen member, with a message preview. */
@Composable
internal fun RequestPaymentSheet(
    groupId: String,
    groupName: String,
    planId: String?,
    onlyPayer: String?,
    debts: DebtRepository,
    payments: PaymentRepository,
    onDismiss: () -> Unit,
    onSent: (Int) -> Unit,
    vm: RequestPaymentViewModel = viewModel(key = "request-$groupId-$planId-$onlyPayer") {
        RequestPaymentViewModel(debts, payments, groupId, planId, onlyPayer)
    },
) {
    val state by vm.state.collectAsStateWithLifecycle()
    val colors = MaterialTheme.colorScheme
    LaunchedEffect(state.sent) { state.sent?.let(onSent) }
    PaymentSheet(
        "Gửi yêu cầu thanh toán",
        busy = state.busy,
        onDismiss = onDismiss,
        footer = {
            if (state.options.isNotEmpty()) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("${state.selected.size} người", Modifier.weight(1f), color = colors.onSurfaceVariant)
                    Text(state.total.formatVnd(), fontWeight = FontWeight.ExtraBold, style = MaterialTheme.typography.headlineSmall)
                }
                PrimaryButton("Gửi yêu cầu", enabled = state.selected.isNotEmpty(), busy = state.busy, glyph = MooGlyph.Bell, onClick = vm::send)
            } else {
                TextButton(onClick = onDismiss, modifier = Modifier.fillMaxWidth()) { Text("Đóng") }
            }
        },
    ) {
        when {
            state.loading -> CircularProgressIndicator(Modifier.align(Alignment.CenterHorizontally))
            state.options.isEmpty() -> Text(
                state.error ?: "Chưa có ai nợ bạn trong nhóm.",
                Modifier.fillMaxWidth().padding(vertical = 16.dp),
                textAlign = TextAlign.Center,
                color = colors.onSurfaceVariant,
            )
            else -> {
                Text(
                    "Mỗi người nhận một yêu cầu chuyển tiền trên MoMo kèm lời nhắn.",
                    color = colors.onSurfaceVariant,
                    style = MaterialTheme.typography.bodyMedium,
                )
                Column {
                    state.options.forEachIndexed { index, option ->
                        if (index > 0) HorizontalDivider(color = colors.outlineVariant)
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Checkbox(
                                checked = option.payer.memberId in state.selected,
                                onCheckedChange = { vm.toggle(option.payer.memberId) },
                                enabled = !state.busy,
                            )
                            Box(Modifier.weight(1f)) { PersonRow(option, showPayer = true, onClick = { vm.toggle(option.payer.memberId) }) }
                        }
                    }
                }
                state.chosen.firstOrNull()?.let { first ->
                    Text("Lời nhắn", fontWeight = FontWeight.Bold)
                    Surface(shape = RoundedCornerShape(14.dp), color = colors.surfaceVariant) {
                        Text(
                            paymentRequestMessage(first.payer.displayName, first.amount.toLongOrNull() ?: 0L, first.receiver.displayName, groupName),
                            Modifier.fillMaxWidth().padding(16.dp),
                            style = MaterialTheme.typography.bodyLarge,
                        )
                    }
                    if (state.chosen.size > 1) {
                        Text("Mỗi người nhận lời nhắn với tên và số tiền của mình.", color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                    }
                }
                Problem(state.error)
            }
        }
    }
}

@Composable
private fun PersonRow(debt: DebtPair, showPayer: Boolean, onClick: () -> Unit) {
    val person = if (showPayer) debt.payer else debt.receiver
    Surface(onClick = onClick, color = MaterialTheme.colorScheme.surface) {
        Row(
            Modifier.fillMaxWidth().padding(vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            MemberAvatar(person.displayName, person.avatarKey, person.userId, size = 44)
            Column(Modifier.weight(1f)) {
                Text(person.displayName, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                Text(debt.planTitles(), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
            }
            Text((debt.amount.toLongOrNull() ?: 0L).formatVnd(), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
        }
    }
}

@Composable
internal fun DetailRow(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(end = 12.dp))
        Text(value, Modifier.weight(1f), textAlign = TextAlign.End, fontWeight = FontWeight.SemiBold)
    }
}
