package app.moomoo.app.feature.debts

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.TextButton
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.moomoo.app.feature.groups.BalanceCell
import app.moomoo.app.feature.groups.GroupViewModel
import app.moomoo.app.ui.components.MooTopBar
import app.moomoo.app.ui.components.MooGlyph
import app.moomoo.app.ui.components.MooIcon
import app.moomoo.app.ui.components.MemberAvatar
import app.moomoo.shared.core.money.formatVnd
import app.moomoo.shared.feature.debts.DebtPair
import app.moomoo.shared.feature.debts.DebtRepository
import app.moomoo.shared.feature.debts.PaymentRepository
import app.moomoo.shared.feature.debts.PaymentResult
import app.moomoo.app.feature.payments.PaymentSheets
import app.moomoo.shared.feature.debts.debtBillDate
import app.moomoo.app.ui.theme.MooColors
import app.moomoo.app.ui.theme.MooMooTheme
import app.moomoo.shared.feature.groups.GroupDetail
import app.moomoo.shared.feature.groups.GroupRepository

@Composable
fun DebtsScreen(
    groupId: String,
    groups: GroupRepository,
    debts: DebtRepository,
    payments: PaymentRepository,
    paymentSheets: PaymentSheets,
    onOpenBill: (String) -> Unit,
    onTransferDone: (paymentId: String) -> Unit,
    onBack: () -> Unit,
    vm: GroupViewModel = viewModel(key = "debts-$groupId") { GroupViewModel(groups, groupId) },
    debtVm: DebtViewModel = viewModel(key = "debt-list-$groupId") { DebtViewModel(debts, groupId, payments) },
) {
    // Screens 19 and 21 open from a debt row: Nhắc (request) for money owed to me, Chuyển tiền for mine.
    var requesting by rememberSaveable { mutableStateOf<String?>(null) }
    var paying by rememberSaveable { mutableStateOf<String?>(null) }
    DebtStatusBar()
    val state by vm.state.collectAsStateWithLifecycle()
    val debtState by debtVm.state.collectAsStateWithLifecycle()
    val group = state.group?.takeUnless { state.notFound }
    val colors = MaterialTheme.colorScheme

    // "Đã nhận" and "Hoàn tác" change the totals in the balance card too.
    LaunchedEffect(debtState.confirmed) { if (debtState.confirmed != null) vm.load() }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        val current = vm.state.value
        if (current.group != null && !current.loading) {
            vm.load()
            debtVm.load()
        }
    }

    Column(Modifier.fillMaxSize().background(colors.background)) {
        MooTopBar(
            "Công nợ",
            subtitle = group?.name,
            onBack = onBack,
        )
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).navigationBarsPadding()) {
            if (group != null || state.loading) {
                Box {
                    Box(Modifier.fillMaxWidth().height(38.dp).background(colors.primary))
                    DebtBalanceCard(group, Modifier.padding(horizontal = 16.dp))
                }
            }

            if (group != null && !state.notFound) {
                Row(
                    Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 18.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    PlanFilter("Tất cả plan", debtState.selectedPlan == null) { debtVm.load(planId = null) }
                    group.plans.forEach { plan ->
                        PlanFilter(plan.title, debtState.selectedPlan == plan.id) { debtVm.load(planId = plan.id) }
                    }
                }
                // DB-03: who pays or receives. Netting is unchanged; only the shown pairs are filtered.
                Row(
                    Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 14.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    PlanFilter("Mọi người", debtState.selectedMember == null) { debtVm.load(memberId = null) }
                    group.members.forEach { member ->
                        val label = if (member.memberId == debtState.details?.myMemberId) "Bạn" else member.displayName
                        PlanFilter(label, debtState.selectedMember == member.memberId) { debtVm.load(memberId = member.memberId) }
                    }
                }
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("Ai nợ ai", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                    val total = debtState.details?.debts?.sumOf { it.amount.toLongOrNull() ?: 0L }
                    if (total != null) Text("${if (debtState.selectedPlan == null) "Tổng" else "Trong plan"} ${total.formatVnd()}", color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
                }
                debtState.confirmed?.let { done ->
                    ConfirmedBanner(done, busy = debtState.acting != null, onUndo = debtVm::undo)
                }
                debtState.actionError?.let {
                    Text(it, Modifier.padding(horizontal = 16.dp, vertical = 6.dp), color = colors.error, style = MaterialTheme.typography.bodyMedium)
                }
                if (debtState.selectedPlan != null) Text(
                    "Chọn Tất cả plan để xem một khoản cần chuyển sau bù trừ toàn nhóm.",
                    Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                    color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall,
                )
                when {
                    debtState.loading -> Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                    debtState.error -> Column(Modifier.fillMaxWidth().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("Không tải được công nợ.")
                        Button(onClick = { debtVm.load() }) { Text("Thử lại") }
                    }
                    debtState.details?.debts.isNullOrEmpty() -> Text(
                        when {
                            debtState.selectedMember != null -> {
                                val name = group.members.firstOrNull { it.memberId == debtState.selectedMember }?.displayName
                                "Không có công nợ nào với ${name ?: "người này"}" + if (debtState.selectedPlan != null) " trong plan này" else ""
                            }
                            debtState.selectedPlan == null -> "Không còn công nợ trong nhóm"
                            else -> "Plan này không có công nợ"
                        },
                        modifier = Modifier.fillMaxWidth().padding(24.dp), textAlign = TextAlign.Center, color = colors.onSurfaceVariant,
                    )
                    else -> {
                        Surface(
                            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
                            shape = RoundedCornerShape(16.dp), color = colors.surface, shadowElevation = 2.dp,
                        ) {
                            Column(Modifier.padding(horizontal = 16.dp)) {
                                debtState.details!!.debts.forEachIndexed { index, debt ->
                                    if (index > 0) HorizontalDivider(color = colors.outlineVariant)
                                    DebtPairRow(
                                        debt, debtState.details!!.myMemberId, defaultExpanded = index == 0, onOpenBill = onOpenBill,
                                        actions = debtState.selectedPlan == null,
                                        busy = debtState.acting == debt.payer.memberId,
                                        onRemind = { requesting = debt.payer.memberId },
                                        onReceived = { debtVm.confirmReceived(debt) },
                                        onPay = { paying = debt.receiver.memberId },
                                    )
                                }
                            }
                        }
                        Text(
                            if (debtState.selectedPlan == null)
                                "Mỗi cặp còn nợ chỉ cần chuyển một khoản sau khi bù trừ tất cả plan. Số trên từng hóa đơn là trước bù trừ."
                            else "Số trên từng hóa đơn là trước bù trừ.",
                            Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
                            color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium,
                        )
                    }
                }
            }

            if (state.loading || state.error != null) {
                Column(
                    Modifier.fillMaxWidth().padding(24.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    when {
                        state.loading -> {
                            CircularProgressIndicator()
                            Text("Đang tải công nợ…", color = colors.onSurfaceVariant)
                        }
                        state.notFound -> {
                            Text("Không tìm thấy nhóm.", textAlign = TextAlign.Center)
                            Button(onClick = onBack) { Text("Quay lại") }
                        }
                        else -> {
                            Text("Không tải được công nợ.", textAlign = TextAlign.Center)
                            Button(onClick = vm::load) { Text("Thử lại") }
                        }
                    }
                }
            }
        }
    }
    val groupName = group?.name.orEmpty()
    requesting?.let { payer ->
        paymentSheets.request(groupName, null, payer, { requesting = null }) {
            requesting = null
            debtVm.load()
        }
    }
    paying?.let { receiver ->
        paymentSheets.transfer(groupName, receiver, { paying = null }) { paymentId ->
            paying = null
            onTransferDone(paymentId)
        }
    }
}

@Composable
private fun ConfirmedBanner(done: PaymentResult, busy: Boolean, onUndo: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
        shape = RoundedCornerShape(14.dp),
        color = if (done.reversed) colors.surfaceVariant else MooColors.ReceiveSoft,
    ) {
        Row(Modifier.padding(start = 16.dp, end = 4.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                if (done.reversed) "Đã hoàn tác. ${done.payer.displayName} lại nợ bạn ${done.amountVnd.formatVnd()}."
                else "Đã nhận ${done.amountVnd.formatVnd()} từ ${done.payer.displayName}.",
                Modifier.weight(1f).padding(vertical = 10.dp),
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.SemiBold,
            )
            if (!done.reversed) TextButton(onClick = onUndo, enabled = !busy) { Text("Hoàn tác") }
        }
    }
}

@Composable
private fun DebtBalanceCard(group: GroupDetail?, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    val money = MooMooTheme.money
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        color = colors.surface,
        shadowElevation = 2.dp,
    ) {
        Column {
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
                BalanceCell(
                    "Bạn cần thu",
                    group?.receivableVnd,
                    money.receive,
                    Modifier.weight(1f).padding(16.dp),
                    amountColor = MooColors.ReceiveAmount,
                )
                VerticalDivider(Modifier.fillMaxHeight(), color = colors.outlineVariant)
                BalanceCell(
                    "Bạn cần trả",
                    group?.payableVnd,
                    money.pay,
                    Modifier.weight(1f).padding(16.dp),
                    amountColor = MooColors.PayAmount,
                )
            }
            HorizontalDivider(color = colors.outlineVariant)
            Text(
                when {
                    group == null -> "Chỉ tính hóa đơn đã chốt"
                    group.settled -> "Không còn công nợ trong nhóm"
                    group.receivableVnd == 0L && group.payableVnd == 0L -> "Chưa có hóa đơn nào được chốt"
                    else -> "Chỉ tính hóa đơn đã chốt"
                },
                Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                color = colors.onSurfaceVariant,
                style = MaterialTheme.typography.bodyMedium,
            )
        }
    }
}


@Composable
private fun PlanFilter(label: String, selected: Boolean, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        onClick = onClick, shape = RoundedCornerShape(50),
        color = if (selected) colors.primary else colors.surface,
    ) {
        Text(label, Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
            color = if (selected) colors.onPrimary else colors.onSurface,
            style = MaterialTheme.typography.labelLarge)
    }
}

@Composable
private fun DebtPairRow(
    debt: DebtPair,
    myMemberId: String,
    defaultExpanded: Boolean,
    onOpenBill: (String) -> Unit,
    actions: Boolean,
    busy: Boolean,
    onRemind: () -> Unit,
    onReceived: () -> Unit,
    onPay: () -> Unit,
) {
    var expanded by rememberSaveable(debt.payer.memberId, debt.receiver.memberId) { mutableStateOf(defaultExpanded) }
    val colors = MaterialTheme.colorScheme
    val payerName = if (debt.payer.memberId == myMemberId) "Bạn" else debt.payer.displayName
    val receiverName = if (debt.receiver.memberId == myMemberId) "Bạn" else debt.receiver.displayName
    Column {
        Row(
            Modifier.fillMaxWidth().clickable { expanded = !expanded }.padding(vertical = 16.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy((-8).dp)) {
                MemberAvatar(debt.payer.displayName, debt.payer.avatarKey, debt.payer.userId, size = 34)
                MemberAvatar(debt.receiver.displayName, debt.receiver.avatarKey, debt.receiver.userId, size = 34)
            }
            Column(Modifier.weight(1f)) {
                Text("$payerName → $receiverName", style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold)
                Text("${debt.bills.size} hóa đơn", style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
            }
            Text((debt.amount.toLongOrNull() ?: 0L).formatVnd(), style = MaterialTheme.typography.titleMedium,
                color = when (myMemberId) { debt.receiver.memberId -> MooColors.ReceiveAmount; debt.payer.memberId -> MooColors.PayAmount; else -> colors.onSurface })
            MooIcon(if (expanded) MooGlyph.Down else MooGlyph.Right, colors.onSurfaceVariant, 16.dp)
        }
        if (expanded && actions && myMemberId in listOf(debt.payer.memberId, debt.receiver.memberId)) {
            Row(Modifier.fillMaxWidth().padding(bottom = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (debt.receiver.memberId == myMemberId) {
                    OutlinedButton(onClick = onRemind, enabled = !busy, modifier = Modifier.weight(1f), shape = RoundedCornerShape(12.dp)) {
                        MooIcon(MooGlyph.Bell, colors.primary, 16.dp)
                        Text("Nhắc", Modifier.padding(start = 6.dp), color = colors.onSurface)
                    }
                    Button(onClick = onReceived, enabled = !busy, modifier = Modifier.weight(1f), shape = RoundedCornerShape(12.dp)) {
                        if (busy) CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp, color = colors.onPrimary)
                        else Text("Đã nhận")
                    }
                } else {
                    Button(onClick = onPay, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(12.dp)) {
                        MooIcon(MooGlyph.Transfer, colors.onPrimary, 16.dp)
                        Text("Chuyển tiền", Modifier.padding(start = 6.dp))
                    }
                }
            }
        }
        if (expanded) debt.bills.forEach { bill ->
            Surface(
                onClick = { onOpenBill(bill.billId) },
                modifier = Modifier.fillMaxWidth().padding(bottom = 10.dp),
                shape = RoundedCornerShape(12.dp), color = colors.surfaceVariant,
            ) {
                Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(listOfNotNull(bill.planTitle, bill.merchantName).joinToString(" · "),
                            style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                        val day = debtBillDate(bill.confirmedAt)
                        val prefix = when {
                            bill.offset -> "Đối trừ"
                            bill.refund -> "Trả lại"
                            else -> "Còn thiếu"
                        }
                        Text("${if (day.isNotEmpty()) "Chốt $day · " else ""}$prefix ${(bill.amount.toLongOrNull() ?: 0L).formatVnd()}",
                            style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
                    }
                    MooIcon(MooGlyph.Right, colors.onSurfaceVariant, 16.dp)
                }
            }
        }
    }
}
