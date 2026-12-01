package app.moomoo.app.feature.bills

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.moomoo.app.feature.menus.decodeMenuImage
import app.moomoo.app.feature.menus.rememberMenuPhotoPicker
import app.moomoo.app.ui.components.MemberAvatar
import app.moomoo.app.ui.components.MooGlyph
import app.moomoo.app.ui.components.MooIcon
import app.moomoo.app.ui.components.MooIconBadge
import app.moomoo.app.ui.theme.MooMooTheme
import app.moomoo.shared.core.money.formatVnd
import app.moomoo.shared.feature.bills.Allocation
import app.moomoo.shared.feature.bills.BillDiscrepancy
import app.moomoo.shared.feature.bills.BillRepository
import app.moomoo.shared.feature.bills.BillText
import app.moomoo.shared.feature.bills.OrderItemRef
import app.moomoo.shared.feature.bills.PlanBill
import app.moomoo.shared.feature.bills.PlanBillSplit
import app.moomoo.shared.feature.bills.explain
import app.moomoo.shared.feature.bills.shareText
import app.moomoo.shared.feature.debts.PaymentRepository
import kotlinx.coroutines.CancellationException
import kotlinx.datetime.TimeZone
import kotlinx.datetime.toLocalDateTime
import kotlin.time.Instant
import kotlin.uuid.Uuid

internal val PendingSoft = Color(0xFFFFF1DC)
internal val PendingText = Color(0xFFB45309)
private val ConfirmedText = Color(0xFF087A44)

/**
 * Screens 13–18: the plan's receipts. The buyer photographs or types the receipt, the backend reads
 * and matches it with the approved order (#218), the buyer resolves every difference, then confirms.
 * Confirmed shares feed the group's debts (screen 20).
 */
@Composable
internal fun BillsTab(
    planId: String,
    repository: BillRepository,
    payments: PaymentRepository,
    groupId: String,
    myMemberId: String?,
    merchantName: String?,
    orderId: String?,
    order: List<OrderItemRef>,
    members: Map<String, String>,
    canAddBill: Boolean,
    showSampleBill: Boolean,
    onPlanChanged: () -> Unit,
    onRequestPayment: () -> Unit,
) {
    val vm: BillsViewModel = viewModel(key = "bills-$planId") { BillsViewModel(repository, payments, groupId, planId, onPlanChanged) }
    val state by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(vm) { vm.load() }
    val colors = MaterialTheme.colorScheme
    val enabled = orderId != null && canAddBill
    var addingBill by rememberSaveable { mutableStateOf(false) }
    val selected = state.selected
    val orderNames = remember(order) { order.associate { it.id to it.name } }

    Column(Modifier.fillMaxSize().background(colors.background)) {
        Box(Modifier.weight(1f).fillMaxWidth()) {
            val reading = state.reading
            when {
                reading != null -> ReadingProgress(reading)
                selected != null -> BillDetail(
                    planId, repository, selected, state, members, orderNames, canAddBill, myMemberId,
                    onBack = { vm.select(null) },
                    onAcknowledge = vm::acknowledge,
                    onUndo = vm::undo,
                    onReviewDuplicates = vm::reviewDuplicates,
                    onEdit = { vm.startEdit(selected) },
                    onReadAgain = { vm.readAgain(selected) },
                    onDiscard = { vm.discard(selected) },
                    onRevise = { vm.revise(selected) },
                    onReceived = { split, key -> vm.markReceived(selected, split, key) },
                    onUndoReceived = { vm.undoReceived(selected, it) },
                    onApplyDiscount = { vm.applyDiscount(selected, order, it) },
                )
                !state.loaded -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                state.bills.isEmpty() -> EmptyBills(orderId != null, state.loadError, vm::load)
                else -> BillList(state.bills.filterNot { it.beingRevised }, members, vm::select)
            }
        }
        state.error?.takeIf { state.editor == null && !addingBill }?.let {
            Text(
                it,
                Modifier.fillMaxWidth().background(colors.surface).padding(horizontal = 16.dp, vertical = 8.dp)
                    .semantics { liveRegion = LiveRegionMode.Polite },
                color = colors.error,
                style = MaterialTheme.typography.bodyMedium,
            )
        }
        if (state.reading == null) {
            BottomAction(selected, state, enabled, myMemberId, vm, onAdd = { vm.clearError(); addingBill = true }, onRequestPayment)
        }
    }
    if (addingBill && enabled && orderId != null) {
        AddBillSheet(
            showSampleBill = showSampleBill,
            busy = state.busy,
            error = state.error,
            onDismiss = { addingBill = false },
            onPhoto = { addingBill = false; vm.usePhoto(orderId, it) },
            onPhotoError = vm::photoError,
            onSample = { addingBill = false; vm.useSample(orderId, order, merchantName) },
            onManual = { addingBill = false; vm.startManual(order, merchantName) },
        )
    }
    val editor = state.editor
    if (editor != null && orderId != null) {
        BillEditorSheet(
            editor = editor,
            order = order,
            members = members,
            error = state.error,
            onChange = vm::editDraft,
            onSave = { vm.saveEditor(orderId, order) },
            onDismiss = vm::closeEditor,
        )
    }
}

@Composable
private fun BottomAction(
    selected: PlanBill?,
    state: BillsState,
    enabled: Boolean,
    myMemberId: String?,
    vm: BillsViewModel,
    onAdd: () -> Unit,
    onRequestPayment: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    if (selected?.isConfirmed == true) {
        // Screen 18: the payer asks members who still owe for this bill (opens the PM-01 sheet, #222).
        val owing = selected.splits.any { it.owes && !it.paid && !it.overpaid }
        if (myMemberId == null || myMemberId != selected.paidByMemberId || !owing) return
        Surface(color = colors.surface, shadowElevation = 3.dp) {
            Button(
                onClick = onRequestPayment,
                modifier = Modifier.fillMaxWidth().navigationBarsPadding()
                    .padding(horizontal = 16.dp, vertical = 12.dp).heightIn(min = 48.dp),
                shape = RoundedCornerShape(12.dp),
            ) {
                MooIcon(MooGlyph.Bell, colors.onPrimary, 20.dp)
                Text("Gửi yêu cầu thanh toán", Modifier.padding(start = 8.dp), style = MaterialTheme.typography.titleMedium)
            }
        }
        return
    }
    if (selected != null && !enabled) return
    Surface(color = colors.surface, shadowElevation = 3.dp) {
        val modifier = Modifier.fillMaxWidth().navigationBarsPadding()
            .padding(horizontal = 16.dp, vertical = 12.dp).heightIn(min = 48.dp)
        val shape = RoundedCornerShape(12.dp)
        if (selected == null) {
            Button(onClick = onAdd, enabled = enabled && !state.busy, modifier = modifier, shape = shape) {
                val contentColor = if (enabled) colors.onPrimary else colors.onSurface.copy(alpha = 0.38f)
                MooIcon(MooGlyph.Plus, contentColor, 20.dp)
                Text(
                    if (state.bills.isEmpty()) "Thêm hóa đơn" else "Thêm hóa đơn khác",
                    Modifier.padding(start = 8.dp),
                    style = MaterialTheme.typography.titleMedium,
                )
            }
            return@Surface
        }
        val remaining = selected.openDiscrepancies.count { it.id !in state.acknowledged }
        val duplicates = selected.duplicateCandidates.any { !it.definite } && !state.duplicatesReviewed
        val definite = selected.duplicateCandidates.any { it.definite }
        when {
            !selected.isReadable -> Button(onClick = { vm.startEdit(selected) }, enabled = !state.busy, modifier = modifier, shape = shape) {
                Text("Nhập tay hóa đơn", style = MaterialTheme.typography.titleMedium)
            }
            selected.needsCorrection -> Button(onClick = { vm.startEdit(selected) }, enabled = !state.busy, modifier = modifier, shape = shape) {
                Text("Sửa hóa đơn", style = MaterialTheme.typography.titleMedium)
            }
            else -> Button(
                onClick = vm::confirm,
                enabled = !state.busy && remaining == 0 && !duplicates && !definite && selected.splits.isNotEmpty(),
                modifier = modifier,
                shape = shape,
            ) {
                Text(
                    when {
                        state.busy -> "Đang chốt…"
                        remaining > 0 -> "Xác nhận $remaining mục để chốt"
                        definite -> "Hóa đơn đã được chốt trước đó"
                        duplicates -> "Kiểm tra hóa đơn trùng để chốt"
                        selected.splits.isEmpty() -> "Ghép với đơn để chốt"
                        selected.isRevision -> "Chốt lại hóa đơn"
                        else -> "Chốt hóa đơn"
                    },
                    style = MaterialTheme.typography.titleMedium,
                )
            }
        }
    }
}

@Composable
private fun EmptyBills(hasConfirmedOrder: Boolean, loadError: Boolean, onRetry: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState())
            .padding(start = 20.dp, end = 20.dp, top = 76.dp, bottom = 20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        MooIconBadge(MooGlyph.Receipt, size = 66.dp, iconSize = 23.dp)
        Text(
            if (loadError) "Chưa tải được hóa đơn" else "Chưa có hóa đơn",
            modifier = Modifier.padding(top = 14.dp),
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.Bold,
        )
        Text(
            when {
                loadError -> "Kiểm tra kết nối rồi thử lại."
                hasConfirmedOrder -> "Thanh toán xong thì chụp bill để đối soát và chia tiền."
                else -> "Duyệt đơn trước khi thêm hóa đơn."
            },
            modifier = Modifier.padding(top = 4.dp),
            textAlign = TextAlign.Center,
            style = MaterialTheme.typography.bodyMedium,
            color = colors.onSurfaceVariant,
        )
        if (loadError) TextButton(onClick = onRetry) { Text("Thử lại") }
    }
}

@Composable
private fun BillList(bills: List<PlanBill>, members: Map<String, String>, onOpen: (String) -> Unit) {
    val colors = MaterialTheme.colorScheme
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        bills.forEachIndexed { index, bill ->
            Surface(
                onClick = { onOpen(bill.id) },
                shape = RoundedCornerShape(16.dp),
                color = colors.surface,
                modifier = Modifier.fillMaxWidth().semantics { role = Role.Button },
            ) {
                Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text("Hóa đơn ${index + 1}", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                            StatusChip(bill)
                        }
                        Text(
                            listOfNotNull(bill.merchantName, members[bill.paidByMemberId]?.let { "$it trả" }).joinToString(" · "),
                            color = colors.onSurfaceVariant,
                            style = MaterialTheme.typography.bodyMedium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    Text(amount(bill.totalAmount), fontWeight = FontWeight.Bold, color = colors.primary)
                    MooIcon(MooGlyph.Right, colors.onSurface, 16.dp)
                }
            }
        }
    }
}

@Composable
private fun StatusChip(bill: PlanBill) {
    val (background, content) =
        if (bill.isConfirmed) MooMooTheme.money.receiveSoft to ConfirmedText else PendingSoft to PendingText
    Text(
        BillText.status(bill),
        Modifier.background(background, RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 3.dp),
        color = content,
        style = MaterialTheme.typography.labelLarge,
        fontWeight = FontWeight.SemiBold,
    )
}

/** Screen 15: progress while the receipt is uploaded, read and matched. */
@Composable
private fun ReadingProgress(step: ReadStep) {
    val colors = MaterialTheme.colorScheme
    Column(
        Modifier.fillMaxSize().padding(horizontal = 48.dp).padding(top = 72.dp).semantics { liveRegion = LiveRegionMode.Polite },
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        MooIconBadge(MooGlyph.Receipt, size = 66.dp, iconSize = 23.dp)
        Text("Trợ lý đang đọc hóa đơn", Modifier.padding(top = 18.dp), style = MaterialTheme.typography.titleLarge)
        LinearProgressIndicator(
            progress = { (step.ordinal + 0.5f) / ReadStep.entries.size },
            modifier = Modifier.fillMaxWidth().padding(vertical = 20.dp),
        )
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            ReadStep.entries.forEach { item ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Box(Modifier.size(20.dp), contentAlignment = Alignment.Center) {
                        when {
                            item.ordinal < step.ordinal -> Text("✓", color = MooMooTheme.money.receive, fontWeight = FontWeight.Bold)
                            item == step -> CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                            else -> Text("○", color = colors.onSurfaceVariant)
                        }
                    }
                    Text(
                        item.label,
                        color = when {
                            item == step -> colors.primary
                            item.ordinal > step.ordinal -> colors.onSurfaceVariant
                            else -> colors.onSurface
                        },
                        fontWeight = if (item == step) FontWeight.SemiBold else FontWeight.Normal,
                    )
                }
            }
        }
    }
}

/** Screens 16 and 18: a receipt with its lines, differences to resolve and each member's share. */
@Composable
private fun BillDetail(
    planId: String,
    repository: BillRepository,
    bill: PlanBill,
    state: BillsState,
    members: Map<String, String>,
    orderNames: Map<String, String>,
    canEdit: Boolean,
    myMemberId: String?,
    onBack: () -> Unit,
    onAcknowledge: (String, String, Boolean) -> Unit,
    onUndo: (String) -> Unit,
    onReviewDuplicates: (Boolean) -> Unit,
    onEdit: () -> Unit,
    onReadAgain: () -> Unit,
    onDiscard: () -> Unit,
    onReceived: (PlanBillSplit, String) -> Unit,
    onUndoReceived: (String) -> Unit,
    onApplyDiscount: (Allocation) -> Unit,
    onRevise: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    var viewingImage by remember(bill.id) { mutableStateOf(false) }
    var revising by remember(bill.id) { mutableStateOf(false) }
    var discarding by remember(bill.id) { mutableStateOf(false) }
    var choosingDiscount by remember(bill.id) { mutableStateOf(false) }
    var confirmingRematch by remember(bill.id) { mutableStateOf(false) }
    // Matching again replaces matches the buyer already reviewed, so ask first.
    val hasReviewedMatches = bill.items.any { it.matches.isNotEmpty() } || bill.discrepancies.isNotEmpty()
    val readAgain = { if (hasReviewedMatches) confirmingRematch = true else onReadAgain() }
    val share = rememberShareText()
    val index = state.bills.indexOfFirst { it.id == bill.id } + 1
    val unmatched = bill.isReadable && bill.items.none { it.matches.isNotEmpty() } && bill.discrepancies.isEmpty()
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 4.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        TextButton(onClick = onBack, contentPadding = PaddingValues(0.dp)) {
            Text("‹ Tất cả hóa đơn", color = colors.primary, fontWeight = FontWeight.SemiBold)
        }
        Surface(shape = RoundedCornerShape(16.dp), color = colors.surface) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Hóa đơn $index", style = MaterialTheme.typography.titleLarge, modifier = Modifier.semantics { heading() })
                    StatusChip(bill)
                }
                bill.billNumber?.let { Text("#$it", color = colors.onSurfaceVariant) }
                Text(amount(bill.totalAmount), style = MaterialTheme.typography.headlineMedium, color = colors.primary)
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Fact("Quán", bill.merchantName ?: "—", Modifier.weight(1.4f))
                    Fact("Người trả", members[bill.paidByMemberId] ?: "—", Modifier.weight(1f))
                    Fact("Thanh toán", time(bill.purchasedAt ?: bill.confirmedAt ?: bill.createdAt), Modifier.weight(1f))
                }
                if (!bill.isReadable) {
                    Text(
                        if (bill.processingStatus == "FAILED") "Trợ lý chưa đọc được ảnh này. Đọc lại hoặc nhập tay theo ảnh gốc."
                        else "Hóa đơn chưa được đọc.",
                        color = colors.onSurfaceVariant,
                    )
                } else {
                    val voucher = bill.isDraft && canEdit && !state.busy && (bill.totalDiscount.toLongOrNull() ?: 0) > 0
                    BillLines(bill, members, onDiscount = if (voucher) { { choosingDiscount = true } } else null)
                }
                if (bill.imageUrl != null || bill.splits.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (bill.imageUrl != null) {
                        OutlinedButton(onClick = { viewingImage = true }, modifier = Modifier.weight(1f)) {
                            MooIcon(MooGlyph.Receipt, colors.onSurface, 18.dp)
                            Text("Ảnh gốc", Modifier.padding(start = 6.dp), color = colors.onSurface)
                        }
                    }
                    if (bill.splits.isNotEmpty()) {
                        OutlinedButton(onClick = { share(bill.shareText(members)) }, modifier = Modifier.weight(1f)) {
                            MooIcon(MooGlyph.Share, colors.onSurface, 18.dp)
                            Text("Chia sẻ", Modifier.padding(start = 6.dp), color = colors.onSurface)
                        }
                    }
                }
                // Edits get their own row so "Ảnh gốc" and "Chia sẻ" keep the design's two-button layout.
                val editable = bill.isDraft && canEdit && bill.isReadable && !bill.needsCorrection
                if (editable || (bill.isConfirmed && canEdit)) Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (bill.isDraft && canEdit && bill.isReadable && !bill.needsCorrection) {
                        OutlinedButton(onClick = onEdit, enabled = !state.busy, modifier = Modifier.weight(1f)) {
                            Text("Sửa hóa đơn", color = colors.onSurface)
                        }
                    }
                    // DB-04: the buyer corrects a confirmed bill by opening a new version.
                    if (bill.isConfirmed && canEdit) {
                        OutlinedButton(onClick = { revising = true }, enabled = !state.busy, modifier = Modifier.weight(1f)) {
                            Text(if (bill.beingRevised) "Tiếp tục sửa" else "Sửa hóa đơn", color = colors.onSurface)
                        }
                    }
                }
            }
        }
        if (bill.isRevision) {
            Surface(shape = RoundedCornerShape(16.dp), color = PendingSoft) {
                Text(
                    "Đang sửa hóa đơn đã chốt (lần ${bill.version}). Công nợ vẫn theo bản cũ đến khi bạn chốt lại. " +
                        "Số tiền mọi người đã trả được giữ nguyên.",
                    Modifier.padding(14.dp),
                    color = PendingText,
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
        }
        if (bill.isDraft && canEdit && !bill.isReadable && bill.sourceType == "IMAGE") {
            OutlinedButton(onClick = readAgain, enabled = !state.busy, modifier = Modifier.fillMaxWidth()) {
                Text("Đọc lại ảnh")
            }
        }
        if (bill.isDraft && canEdit && unmatched) {
            Surface(shape = RoundedCornerShape(16.dp), color = colors.surface) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Chưa ghép với đơn", style = MaterialTheme.typography.titleMedium)
                    Text("Ghép từng món với người đã đặt để chia tiền.", color = colors.onSurfaceVariant)
                    Button(onClick = readAgain, enabled = !state.busy) { Text("Ghép với đơn đã duyệt") }
                }
            }
        }
        if (bill.isDraft && (bill.openDiscrepancies.isNotEmpty() || bill.duplicateCandidates.isNotEmpty())) {
            Differences(bill, state, orderNames, canEdit, onAcknowledge, onUndo, onReviewDuplicates)
        }
        if (bill.splits.isNotEmpty()) {
            Shares(
                bill, members,
                receiving = bill.isConfirmed && myMemberId != null && myMemberId == bill.paidByMemberId,
                received = state.received.keys,
                busy = state.busy,
                onReceived = onReceived,
                onUndo = onUndoReceived,
            )
        }
        if (bill.isDraft && canEdit) {
            TextButton(onClick = { discarding = true }, enabled = !state.busy, modifier = Modifier.align(Alignment.CenterHorizontally)) {
                Text(if (bill.isRevision) "Bỏ bản sửa" else "Bỏ hóa đơn này", color = colors.error)
            }
        }
    }
    if (choosingDiscount) {
        VoucherSheet(bill, members, onDismiss = { choosingDiscount = false }) {
            choosingDiscount = false
            onApplyDiscount(it)
        }
    }
    if (viewingImage) BillImageDialog(planId, bill.id, repository) { viewingImage = false }
    if (confirmingRematch) {
        AlertDialog(
            onDismissRequest = { confirmingRematch = false },
            title = { Text("Ghép lại hóa đơn?") },
            text = { Text("Ghép lại sẽ thay kết quả ghép món bạn đã kiểm tra. Tiếp tục?") },
            dismissButton = { TextButton(onClick = { confirmingRematch = false }) { Text("Huỷ") } },
            confirmButton = {
                TextButton(onClick = { confirmingRematch = false; onReadAgain() }) { Text("Ghép lại") }
            },
        )
    }
    if (revising) {
        AlertDialog(
            onDismissRequest = { revising = false },
            title = { Text("Sửa hóa đơn đã chốt?") },
            text = {
                Text(
                    "Hóa đơn mở lại để bạn sửa món, giá và người ăn. Công nợ giữ như cũ đến khi bạn chốt lại. " +
                        "Ai đã trả thì vẫn được tính, ai trả dư sẽ được trả lại phần chênh.",
                )
            },
            dismissButton = { TextButton(onClick = { revising = false }) { Text("Thôi") } },
            confirmButton = { TextButton(onClick = { revising = false; onRevise() }) { Text("Sửa hóa đơn") } },
        )
    }
    if (discarding) {
        AlertDialog(
            onDismissRequest = { discarding = false },
            title = { Text(if (bill.isRevision) "Bỏ bản sửa?" else "Bỏ hóa đơn này?") },
            text = {
                Text(
                    if (bill.isRevision) "Các thay đổi sẽ bị bỏ. Hóa đơn đã chốt và công nợ giữ nguyên."
                    else "Hóa đơn nháp và ảnh của nó sẽ bị xóa. Hóa đơn đã chốt không bị ảnh hưởng.",
                )
            },
            dismissButton = { TextButton(onClick = { discarding = false }) { Text("Giữ lại") } },
            confirmButton = {
                TextButton(onClick = { discarding = false; onDiscard() }) { Text("Bỏ hóa đơn", color = colors.error) }
            },
        )
    }
}

@Composable
private fun Fact(label: String, value: String, modifier: Modifier) {
    Column(modifier) {
        Text(label, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
        Text(value, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun ColumnScope.BillLines(bill: PlanBill, members: Map<String, String>, onDiscount: (() -> Unit)? = null) {
    val colors = MaterialTheme.colorScheme
    Row(Modifier.padding(top = 6.dp)) {
        Text("Món", Modifier.weight(1f), color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
        Text("SL", Modifier.width(36.dp), color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall, textAlign = TextAlign.Center)
        Text("Thành tiền", Modifier.width(96.dp), color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall, textAlign = TextAlign.End)
    }
    HorizontalDivider(color = colors.outlineVariant)
    bill.items.forEach { item ->
        Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(item.itemName, style = MaterialTheme.typography.bodyLarge)
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    val ids = item.matches.map { it.memberId }.distinct()
                    ids.forEach { id -> MemberAvatar(members[id] ?: "?", seed = id, size = 22) }
                    if (ids.isEmpty()) Text("Chưa có người", color = PendingText, style = MaterialTheme.typography.bodySmall)
                    Text("${amount(item.unitPrice)}/phần", color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                }
            }
            Text("${item.quantity}", Modifier.width(36.dp), textAlign = TextAlign.Center)
            Text(amount(item.totalAmount), Modifier.width(96.dp), fontWeight = FontWeight.Bold, textAlign = TextAlign.End)
        }
    }
    HorizontalDivider(color = colors.outlineVariant)
    TotalRow("Tạm tính", amount(bill.subtotal))
    if (bill.totalDiscount != "0") {
        val allocation = bill.discountAllocation
        val how = if (allocation.method == "EQUAL") "chia đều" else "theo giá món"
        val scope = allocation.billIndices?.let { " · ${it.size} món" } ?: ""
        Row(
            Modifier.fillMaxWidth().then(
                if (onDiscount != null) Modifier.clickable(onClickLabel = "Chọn cách chia giảm giá", onClick = onDiscount) else Modifier,
            ).padding(vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Giảm giá", color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(" ($how$scope)", Modifier.weight(1f), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
            Text("−" + amount(bill.totalDiscount), color = MooMooTheme.money.receive, style = MaterialTheme.typography.bodyLarge)
            if (onDiscount != null) MooIcon(MooGlyph.Right, colors.primary, 14.dp)
        }
    }
    if (bill.totalFee != "0") TotalRow("Phí", amount(bill.totalFee))
    HorizontalDivider(color = colors.outlineVariant)
    TotalRow("Thực trả", amount(bill.totalAmount), bold = true)
}

@Composable
private fun TotalRow(label: String, value: String, color: Color = Color.Unspecified, bold: Boolean = false) {
    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
        Text(
            label,
            Modifier.weight(1f),
            fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal,
            color = if (bold) Color.Unspecified else MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Text(
            value,
            color = color,
            fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal,
            style = if (bold) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyLarge,
        )
    }
}

@Composable
private fun Differences(
    bill: PlanBill,
    state: BillsState,
    orderNames: Map<String, String>,
    canEdit: Boolean,
    onAcknowledge: (String, String, Boolean) -> Unit,
    onUndo: (String) -> Unit,
    onReviewDuplicates: (Boolean) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val open = bill.openDiscrepancies
    val duplicates = bill.duplicateCandidates
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(
            if (bill.needsCorrection) "Cần sửa" else "Cần xác nhận",
            Modifier.weight(1f).semantics { heading() },
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
        )
        Text(
            "${open.size + if (duplicates.isNotEmpty()) 1 else 0} mục",
            Modifier.background(PendingSoft, RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 3.dp),
            color = PendingText,
            fontWeight = FontWeight.SemiBold,
        )
    }
    Surface(shape = RoundedCornerShape(16.dp), color = colors.surface) {
        Column {
            open.forEachIndexed { index, difference ->
                if (index > 0) HorizontalDivider(color = colors.outlineVariant)
                DifferenceRow(difference, bill, state, orderNames, canEdit, onAcknowledge, onUndo)
            }
            if (duplicates.isNotEmpty()) {
                if (open.isNotEmpty()) HorizontalDivider(color = colors.outlineVariant)
                val definite = duplicates.any { it.definite }
                Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(if (definite) "Hóa đơn đã được chốt" else "Có thể trùng hóa đơn khác", fontWeight = FontWeight.SemiBold)
                        Text(
                            if (definite) "Ảnh hoặc số hóa đơn này đã có trong nhóm. Bỏ hóa đơn nháp này."
                            else "Kiểm tra để không tính tiền hai lần.",
                            color = colors.onSurfaceVariant,
                            style = MaterialTheme.typography.bodyMedium,
                        )
                    }
                    if (!definite && canEdit) {
                        AckButton(state.duplicatesReviewed, "Không trùng") { onReviewDuplicates(!state.duplicatesReviewed) }
                    }
                }
            }
        }
    }
}

@Composable
private fun DifferenceRow(
    difference: BillDiscrepancy,
    bill: PlanBill,
    state: BillsState,
    orderNames: Map<String, String>,
    canEdit: Boolean,
    onAcknowledge: (String, String, Boolean) -> Unit,
    onUndo: (String) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val text = BillText.discrepancy(difference, bill, orderNames)
    val done = state.acknowledged[difference.id]
    Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(24.dp).background(PendingSoft, CircleShape), contentAlignment = Alignment.Center) {
                Text("!", color = PendingText, fontWeight = FontWeight.Bold)
            }
            Column(Modifier.weight(1f).padding(start = 10.dp, end = 8.dp)) {
                Text(text.title, fontWeight = FontWeight.SemiBold)
                Text(text.detail, color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
                done?.let { Text(it.reason, color = MooMooTheme.money.receive, style = MaterialTheme.typography.bodySmall) }
            }
            if (canEdit && !difference.blocking && !difference.missingFromReceipt) {
                AckButton(done != null, "Đúng rồi") {
                    if (done != null) onUndo(difference.id) else onAcknowledge(difference.id, reason(difference), false)
                }
            }
        }
        if (canEdit && difference.missingFromReceipt) {
            Row(Modifier.padding(start = 34.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (done != null) {
                    TextButton(onClick = { onUndo(difference.id) }) { Text("Chọn lại") }
                } else {
                    OutlinedButton(onClick = { onAcknowledge(difference.id, "Không mua món này", true) }) { Text("Không mua") }
                    OutlinedButton(onClick = { onAcknowledge(difference.id, "Món này ở hóa đơn khác", false) }) { Text("Ở bill khác") }
                }
            }
        }
    }
}

private fun reason(difference: BillDiscrepancy) = when (difference.type) {
    "PRICE" -> "Giá theo hóa đơn"
    "ITEM" -> if (difference.orderItemId == null) "Món mua thêm" else "Cùng món, tên in khác"
    else -> "Người mua đã kiểm tra"
}

@Composable
private fun AckButton(done: Boolean, label: String, onClick: () -> Unit) {
    if (done) {
        OutlinedButton(onClick = onClick, border = BorderStroke(1.dp, MooMooTheme.money.receive)) {
            Text("✓ Đã xác nhận", color = MooMooTheme.money.receive)
        }
    } else {
        Button(onClick = onClick, shape = RoundedCornerShape(50)) { Text(label) }
    }
}

@Composable
private fun Shares(
    bill: PlanBill,
    members: Map<String, String>,
    receiving: Boolean,
    received: Set<String>,
    busy: Boolean,
    onReceived: (PlanBillSplit, String) -> Unit,
    onUndo: (String) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    var confirming by remember(bill.id) { mutableStateOf<Pair<PlanBillSplit, String>?>(null) }
    var explaining by remember(bill.id) { mutableStateOf(emptySet<String>()) }
    val sum = bill.splits.sumOf { it.finalAmount.toLongOrNull() ?: 0 }
    val total = bill.totalAmount.toLongOrNull() ?: 0
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(
            if (bill.isConfirmed) "Mỗi người trả" else "Dự kiến mỗi người trả",
            Modifier.weight(1f).semantics { heading() },
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
        )
        if (sum == total) {
            Text(
                "✓ Khớp ${total.formatVnd()}",
                Modifier.background(MooMooTheme.money.receiveSoft, RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 3.dp),
                color = ConfirmedText,
                fontWeight = FontWeight.SemiBold,
            )
        }
    }
    Surface(shape = RoundedCornerShape(16.dp), color = colors.surface) {
        Column {
            bill.splits.forEachIndexed { index, split ->
                if (index > 0) HorizontalDivider(color = colors.outlineVariant)
                val open = split.memberId in explaining
                Row(
                    Modifier.fillMaxWidth()
                        .clickable(
                            enabled = split.details.isNotEmpty(),
                            onClickLabel = if (open) "Ẩn giải thích" else "Xem vì sao ra số này",
                        ) { explaining = if (open) explaining - split.memberId else explaining + split.memberId }
                        .padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    MemberAvatar(members[split.memberId] ?: "?", seed = split.memberId, size = 36)
                    Column(Modifier.weight(1f).padding(start = 12.dp)) {
                        Text(
                            (members[split.memberId] ?: "Thành viên") + if (split.memberId == bill.paidByMemberId) " · người trả" else "",
                            fontWeight = FontWeight.SemiBold,
                        )
                        val discount = split.discountAmount.toLongOrNull() ?: 0
                        val fee = split.feeAmount.toLongOrNull() ?: 0
                        Text(
                            "Món ${amount(split.itemAmount)}" +
                                (if (discount > 0) " · giảm ${discount.formatVnd()}" else "") +
                                (if (fee > 0) " · phí ${fee.formatVnd()}" else ""),
                            color = colors.onSurfaceVariant,
                            style = MaterialTheme.typography.bodySmall,
                        )
                        if (split.details.isNotEmpty()) {
                            Text(
                                if (open) "Ẩn chi tiết" else "Vì sao ra số này?",
                                color = colors.primary,
                                style = MaterialTheme.typography.bodySmall,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }
                    Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(amount(split.finalAmount), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                        if (bill.isConfirmed && split.owes) PaidChip(split)
                    }
                }
                if (open) SplitExplanation(bill, split)
                if (receiving && split.owes && !split.overpaid) {
                    Row(
                        Modifier.fillMaxWidth().padding(start = 62.dp, end = 14.dp, bottom = 10.dp),
                        horizontalArrangement = Arrangement.End,
                    ) {
                        when {
                            !split.paid -> OutlinedButton(onClick = { confirming = split to Uuid.random().toString() }, enabled = !busy) {
                                Text("Đã nhận ${amount(split.outstandingAmount ?: "0")}")
                            }
                            split.memberId in received -> TextButton(onClick = { onUndo(split.memberId) }, enabled = !busy) {
                                Text("Hoàn tác")
                            }
                        }
                    }
                }
            }
        }
    }
    confirming?.let { (split, key) ->
        val name = members[split.memberId] ?: "thành viên"
        AlertDialog(
            onDismissRequest = { confirming = null },
            title = { Text("Đã nhận tiền từ $name?") },
            text = { Text("Xác nhận bạn đã nhận ${amount(split.outstandingAmount ?: "0")} cho hóa đơn này. Khoản nợ của $name sẽ giảm tương ứng.") },
            dismissButton = { TextButton(onClick = { confirming = null }) { Text("Chưa") } },
            confirmButton = {
                TextButton(onClick = { confirming = null; onReceived(split, key) }) { Text("Đã nhận") }
            },
        )
    }
}

/** SP-03: the lines behind one member's share; they add up to the amount shown. */
@Composable
private fun SplitExplanation(bill: PlanBill, split: PlanBillSplit) {
    val colors = MaterialTheme.colorScheme
    Column(
        Modifier.fillMaxWidth().padding(start = 62.dp, end = 14.dp, bottom = 12.dp)
            .background(colors.surfaceVariant, RoundedCornerShape(12.dp)).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        bill.explain(split).forEach { line ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(line.label, style = MaterialTheme.typography.bodyMedium)
                    if (line.detail.isNotEmpty()) {
                        Text(line.detail, color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                    }
                }
                Text(
                    (if (line.amount < 0) "−" else "") + kotlin.math.abs(line.amount).formatVnd(),
                    color = if (line.amount < 0) MooMooTheme.money.receive else colors.onSurface,
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
        }
        HorizontalDivider(color = colors.outlineVariant)
        Row {
            Text("Phải trả", Modifier.weight(1f), fontWeight = FontWeight.Bold)
            Text(amount(split.finalAmount), fontWeight = FontWeight.Bold)
        }
    }
}

/** Screen 18 (PM-04): whether a member has paid the payer for this bill. */
@Composable
private fun PaidChip(split: PlanBillSplit) {
    val (text, background, content) = when {
        split.paid -> Triple("Đã trả", MooMooTheme.money.receiveSoft, ConfirmedText)
        // DB-04: paid more than the revised share, so the payer gives the difference back.
        split.overpaid -> Triple("Trả lại ${amount((-(split.outstandingAmount?.toLongOrNull() ?: 0)).toString())}", PendingSoft, PendingText)
        (split.settledAmount?.toLongOrNull() ?: 0) > 0 -> Triple("Còn ${amount(split.outstandingAmount ?: "0")}", PendingSoft, PendingText)
        else -> Triple("Chưa trả", PendingSoft, PendingText)
    }
    Text(
        text,
        Modifier.background(background, RoundedCornerShape(50)).padding(horizontal = 8.dp, vertical = 2.dp),
        color = content,
        style = MaterialTheme.typography.labelMedium,
        fontWeight = FontWeight.SemiBold,
    )
}

@Composable
private fun BillImageDialog(planId: String, billId: String, repository: BillRepository, onDismiss: () -> Unit) {
    var image by remember(billId) { mutableStateOf<ImageBitmap?>(null) }
    var failed by remember(billId) { mutableStateOf(false) }
    LaunchedEffect(planId, billId) {
        try {
            image = decodeMenuImage(repository.image(planId, billId))
            failed = image == null
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            failed = true
        }
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Ảnh hóa đơn gốc") },
        text = {
            val loaded = image
            when {
                loaded != null -> Image(loaded, contentDescription = "Ảnh hóa đơn", modifier = Modifier.fillMaxWidth().heightIn(max = 480.dp), contentScale = ContentScale.Fit)
                failed -> Text("Không tải được ảnh.")
                else -> CircularProgressIndicator()
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Đóng") } },
    )
}

/** Screen 14: choose a photo, the demo receipt or manual entry. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AddBillSheet(
    showSampleBill: Boolean,
    busy: Boolean,
    error: String?,
    onDismiss: () -> Unit,
    onPhoto: (ByteArray) -> Unit,
    onPhotoError: (String) -> Unit,
    onSample: () -> Unit,
    onManual: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    var choosingSource by rememberSaveable { mutableStateOf(false) }
    val picker = rememberMenuPhotoPicker(onPhoto = onPhoto, onError = onPhotoError)
    val preparing = picker?.busy == true || busy

    ModalBottomSheet(
        onDismissRequest = { if (!preparing) onDismiss() },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        sheetGesturesEnabled = !preparing,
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
                enabled = !preparing,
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
                        enabled = picker != null && !preparing,
                    ) {
                        if (picker?.capture != null) choosingSource = true else picker?.choose?.invoke()
                    }
                    if (showSampleBill) {
                        HorizontalDivider(color = colors.outlineVariant)
                        BillSource("Dùng bill mẫu", "Bill của quán cho đơn vừa duyệt", MooGlyph.Receipt, !preparing, onSample)
                    }
                    HorizontalDivider(color = colors.outlineVariant)
                    BillSource("Nhập tay", "Khi ảnh mờ hoặc không giữ bill", MooGlyph.Keyboard, !preparing, onManual)
                }
            }
            val preparingPhoto = picker?.busy == true
            val message = if (preparingPhoto) "Đang chuẩn bị ảnh…" else error
            if (message != null) {
                Text(
                    message,
                    Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    color = if (preparingPhoto) colors.onSurfaceVariant else colors.error,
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

internal fun amount(value: String): String = value.toLongOrNull()?.formatVnd() ?: value

private fun time(iso: String?): String {
    val instant = runCatching { Instant.parse(iso ?: return "—") }.getOrNull() ?: return "—"
    val local = instant.toLocalDateTime(TimeZone.currentSystemDefault())
    val two = { n: Int -> n.toString().padStart(2, '0') }
    return "${two(local.hour)}:${two(local.minute)}, ${two(local.day)}/${two(local.month.ordinal + 1)}"
}
