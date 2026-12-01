package app.moomoo.app.feature.bills

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.moomoo.shared.core.network.ApiException
import app.moomoo.shared.feature.bills.Allocation
import app.moomoo.shared.feature.bills.BillDraft
import app.moomoo.shared.feature.bills.BillRepository
import app.moomoo.shared.feature.bills.DuplicateReview
import app.moomoo.shared.feature.bills.OrderItemRef
import app.moomoo.shared.feature.bills.PlanBill
import app.moomoo.shared.feature.bills.PlanBillSplit
import app.moomoo.shared.feature.debts.PaymentRepository
import app.moomoo.shared.feature.bills.Resolution
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlin.uuid.Uuid

/** Steps of reading a photographed receipt (screen 15). */
internal enum class ReadStep(val label: String) {
    Upload("Tải ảnh hóa đơn"),
    Read("Đọc món, giá và số thực trả"),
    Match("Ghép với đơn đã duyệt"),
}

internal data class BillEditor(val billId: String?, val requestId: String, val draft: BillDraft, val saving: Boolean = false)

internal data class BillsState(
    val bills: List<PlanBill> = emptyList(),
    val loaded: Boolean = false,
    val loadError: Boolean = false,
    val selectedId: String? = null,
    val reading: ReadStep? = null,
    val busy: Boolean = false,
    val error: String? = null,
    val editor: BillEditor? = null,
    val acknowledged: Map<String, Resolution> = emptyMap(),
    val duplicatesReviewed: Boolean = false,
    /** "Đã nhận" confirmations made on this screen, by member, so the receiver can undo them (PM-04). */
    val received: Map<String, String> = emptyMap(),
) {
    val selected: PlanBill? get() = bills.firstOrNull { it.id == selectedId }
}

internal class BillsViewModel(
    private val repository: BillRepository,
    private val payments: PaymentRepository,
    private val groupId: String,
    private val planId: String,
    /** The plan's stage follows its bills, so every change that adds, confirms or removes one refreshes it. */
    private val onPlanChanged: () -> Unit,
) : ViewModel() {
    private val mutableState = MutableStateFlow(BillsState())
    val state = mutableState.asStateFlow()

    fun load() {
        viewModelScope.launch {
            try {
                val bills = repository.list(planId)
                mutableState.update { it.copy(bills = bills, loaded = true, loadError = false) }
                state.value.selectedId?.let { refreshSelected(it) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                mutableState.update { it.copy(loaded = true, loadError = !it.loaded || it.bills.isEmpty()) }
            }
        }
    }

    fun select(id: String?) {
        val carried = state.value.bills.firstOrNull { it.id == id }?.carriedResolutions.orEmpty()
        mutableState.update {
            it.copy(selectedId = id, error = null, acknowledged = carried.associateBy { r -> r.discrepancyId }, duplicatesReviewed = false)
        }
        if (id != null) viewModelScope.launch { refreshSelected(id) }
    }

    /**
     * DB-04 "Sửa bill" on a confirmed bill: opens a draft copy for review (screens 16/17). Debts keep the
     * confirmed version until the copy is confirmed again; money already received carries over.
     */
    fun revise(bill: PlanBill) = act {
        val draft = repository.revise(planId, bill, Uuid.random().toString())
        put(draft, select = true)
        mutableState.update { it.copy(acknowledged = draft.carriedResolutions.associateBy { r -> r.discrepancyId }) }
        reloadList()
    }

    /** The list hides older versions, so it changes when a revision starts, is confirmed or is discarded. */
    private suspend fun reloadList() {
        val bills = repository.list(planId)
        mutableState.update { state ->
            val selected = state.selected
            // Keep the open bill's details (paid status), which the list does not include.
            val merged = bills.map { if (it.id == selected?.id) selected else it }
            state.copy(bills = if (selected != null && bills.none { it.id == selected.id }) merged + selected else merged)
        }
    }

    /** Details include duplicate candidates, which the list does not. */
    private suspend fun refreshSelected(id: String) {
        try {
            put(repository.bill(planId, id))
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
        }
    }

    fun clearError() = mutableState.update { it.copy(error = null) }

    fun photoError(message: String) = mutableState.update { it.copy(error = message) }

    /** BL-01 → BL-02 → BL-04: upload, read, then match with the approved order. */
    fun usePhoto(orderId: String, jpeg: ByteArray) {
        if (state.value.reading != null) return
        viewModelScope.launch {
            mutableState.update { it.copy(reading = ReadStep.Upload, error = null) }
            var bill: PlanBill? = null
            try {
                bill = repository.uploadPhoto(planId, orderId, Uuid.random().toString(), jpeg)
                put(bill, select = true)
                onPlanChanged()
                mutableState.update { it.copy(reading = ReadStep.Read) }
                bill = repository.extract(planId, bill.id)
                put(bill)
                mutableState.update { it.copy(reading = ReadStep.Match) }
                put(repository.reconcile(planId, bill))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                mutableState.update { it.copy(error = message(e)) }
                bill?.let { runCatching { put(repository.bill(planId, it.id)) } }
            } finally {
                mutableState.update { it.copy(reading = null) }
            }
        }
    }

    /** A receipt that could not be read can be read again before the buyer types it in. */
    fun readAgain(bill: PlanBill) = act {
        val read = if (bill.isReadable) bill else repository.extract(planId, bill.id).also { put(it) }
        put(repository.reconcile(planId, read, overwrite = read.items.any { it.matches.isNotEmpty() } || read.discrepancies.isNotEmpty()))
    }

    fun startManual(order: List<OrderItemRef>, merchantName: String?) = mutableState.update {
        it.copy(editor = BillEditor(null, Uuid.random().toString(), BillDraft.fromOrder(order, merchantName)), error = null)
    }

    fun startEdit(bill: PlanBill) = mutableState.update {
        it.copy(editor = BillEditor(bill.id, "", BillDraft.fromBill(bill)), error = null)
    }

    fun editDraft(draft: BillDraft) = mutableState.update { state ->
        state.copy(editor = state.editor?.copy(draft = draft), error = null)
    }

    fun closeEditor() = mutableState.update { if (it.editor?.saving == true) it else it.copy(editor = null) }

    /** Demo: the merchant's receipt for the approved order, saved like a manual entry. */
    fun useSample(orderId: String, order: List<OrderItemRef>, merchantName: String?) {
        save(orderId, order, BillEditor(null, Uuid.random().toString(), BillDraft.fromOrder(order, merchantName)))
    }

    fun saveEditor(orderId: String, order: List<OrderItemRef>) {
        val editor = state.value.editor ?: return
        if (editor.draft.problem != null) return
        save(orderId, order, editor)
    }

    private fun save(orderId: String, order: List<OrderItemRef>, editor: BillEditor) {
        viewModelScope.launch {
            mutableState.update { it.copy(busy = true, error = null, editor = it.editor?.copy(saving = true)) }
            try {
                val receipt = editor.draft.receipt()
                val matches = editor.draft.matches(order)
                val current = editor.billId?.let { id -> state.value.bills.firstOrNull { it.id == id } }
                val saved = if (current == null) {
                    repository.createManual(planId, orderId, editor.requestId, receipt, matches)
                } else {
                    repository.edit(planId, current, receipt, matches)
                }
                put(saved, select = true)
                mutableState.update { it.copy(editor = null, acknowledged = emptyMap()) }
                onPlanChanged()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                mutableState.update { it.copy(error = message(e), editor = it.editor?.copy(saving = false)) }
                if (e is ApiException && e.status == 409) load()
            } finally {
                mutableState.update { it.copy(busy = false, editor = it.editor?.copy(saving = false)) }
            }
        }
    }

    fun acknowledge(discrepancyId: String, reason: String, notPurchased: Boolean = false) = mutableState.update {
        it.copy(acknowledged = it.acknowledged + (discrepancyId to Resolution(discrepancyId, reason, notPurchased.takeIf { n -> n })))
    }

    fun undo(discrepancyId: String) = mutableState.update { it.copy(acknowledged = it.acknowledged - discrepancyId) }

    fun reviewDuplicates(reviewed: Boolean) = mutableState.update { it.copy(duplicatesReviewed = reviewed) }

    fun confirm() {
        val snapshot = state.value
        val bill = snapshot.selected ?: return
        val resolutions = bill.openDiscrepancies.mapNotNull { snapshot.acknowledged[it.id] }
        if (resolutions.size != bill.openDiscrepancies.size) return
        val suspected = bill.duplicateCandidates.filterNot { it.definite }.map { it.id }
        if (suspected.isNotEmpty() && !snapshot.duplicatesReviewed) return
        act {
            val review = suspected.takeIf { it.isNotEmpty() }?.let { DuplicateReview(it, "Người mua đã kiểm tra, không trùng hóa đơn khác") }
            repository.confirm(planId, bill, resolutions, review)
            onPlanChanged()
            // Details carry each member's paid status (screen 18), which the confirm response does not.
            put(repository.bill(planId, bill.id))
            // A confirmed revision replaces the old version in the list.
            if (bill.isRevision) reloadList()
        }
    }

    /**
     * The payer confirms a member paid this share outside the app (PM-04). The key is created when the
     * buyer opens the confirmation, so a repeated tap settles the debt only once.
     */
    fun markReceived(bill: PlanBill, split: PlanBillSplit, idempotencyKey: String) = act {
        val amount = split.outstandingAmount?.toLongOrNull()?.takeIf { it > 0 } ?: return@act
        val result = payments.confirmReceived(groupId, split.memberId, idempotencyKey, amount)
        mutableState.update { it.copy(received = it.received + (split.memberId to result.id)) }
        put(repository.bill(planId, bill.id))
        onPlanChanged()
    }

    fun undoReceived(bill: PlanBill, memberId: String) = act {
        val transactionId = state.value.received[memberId] ?: return@act
        payments.undoReceived(groupId, transactionId)
        mutableState.update { it.copy(received = it.received - memberId) }
        put(repository.bill(planId, bill.id))
        onPlanChanged()
    }

    /** Screen 17: which lines the discount applies to and how it is shared; the backend recalculates the split. */
    fun applyDiscount(bill: PlanBill, order: List<OrderItemRef>, allocation: Allocation) = act {
        val draft = BillDraft.fromBill(bill)
        put(repository.edit(planId, bill, draft.receipt(), draft.matches(order), allocation))
        mutableState.update { it.copy(acknowledged = emptyMap()) }
    }

    fun discard(bill: PlanBill) = act {
        repository.discard(planId, bill)
        mutableState.update { state -> state.copy(bills = state.bills.filterNot { it.id == bill.id }, selectedId = null) }
        // Discarding a revision brings the confirmed bill back to the list.
        if (bill.isRevision) reloadList()
        onPlanChanged()
    }

    private fun act(block: suspend () -> Unit) {
        if (state.value.busy) return
        viewModelScope.launch {
            mutableState.update { it.copy(busy = true, error = null) }
            try {
                block()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                mutableState.update { it.copy(error = message(e)) }
                state.value.selectedId?.let { refreshSelected(it) }
            } finally {
                mutableState.update { it.copy(busy = false) }
            }
        }
    }

    private fun put(bill: PlanBill, select: Boolean = false) = mutableState.update { state ->
        val known = state.bills.any { it.id == bill.id }
        val bills = if (known) state.bills.map { if (it.id == bill.id) bill else it } else state.bills + bill
        state.copy(bills = bills, selectedId = if (select) bill.id else state.selectedId)
    }

    private fun message(e: Exception): String = when ((e as? ApiException)?.code) {
        "bill_unreadable" -> "Trợ lý chưa đọc được hóa đơn này. Đọc lại hoặc nhập tay nhé."
        "duplicate_bill_image" -> "Ảnh này đã được thêm vào plan."
        "duplicate_bill" -> "Hóa đơn này đã được chốt trước đó."
        "bill_ai_rate_limit" -> "Hôm nay đã hết lượt đọc hóa đơn. Nhập tay nhé."
        "ai_unavailable" -> "Trợ lý đang tạm nghỉ. Nhập tay hoặc thử lại sau."
        "bill_revision_conflict", "bill_conflict" -> "Hóa đơn vừa thay đổi. Kiểm tra lại rồi thử lần nữa."
        "bill_payer_inactive" -> "Người trả đã rời nhóm nên chưa chốt được hóa đơn này."
        "invalid_bill_match" -> "Số lượng chia cho mọi người vượt quá đơn. Kiểm tra lại từng món."
        "confirmed_order_required" -> "Cần duyệt đơn trước khi thêm hóa đơn."
        "invalid_bill_allocation" -> "Chọn lại món được giảm giá. Chia đều không được làm phần của ai âm."
        "debt_changed" -> "Khoản nợ vừa thay đổi. Đã tải lại, kiểm tra rồi thử lại."
        "bill_revision_stale" -> "Hóa đơn gốc vừa được sửa ở nơi khác. Tải lại rồi thử lần nữa."
        "bill_not_confirmed" -> "Chỉ sửa được hóa đơn đã chốt."
        "purchases_closed" -> "Plan đã chốt mua nên không thêm hóa đơn mới được."
        else -> if (e is ApiException) "Chưa xử lý được hóa đơn. Thử lại nhé." else "Mất kết nối. Kiểm tra mạng rồi thử lại."
    }
}
