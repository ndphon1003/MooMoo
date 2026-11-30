package app.moomoo.shared.feature.bills

import app.moomoo.shared.core.network.ApiClient
import io.ktor.client.request.forms.MultiPartFormDataContent
import io.ktor.client.request.forms.formData
import io.ktor.http.Headers
import io.ktor.http.HttpHeaders
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * A plan receipt as returned by apps/api/src/features/bills (BL-01–08, SP-01–04).
 * Money in responses is a decimal string of whole đồng; the backend computes every split.
 */
@Serializable
data class PlanBill(
    val id: String,
    val orderId: String,
    val status: String,
    val processingStatus: String,
    val sourceType: String = "MANUAL",
    val merchantName: String? = null,
    val billNumber: String? = null,
    val purchasedAt: String? = null,
    val paidByMemberId: String,
    val confirmedAt: String? = null,
    val createdAt: String? = null,
    val revision: String,
    val reconciliationRunning: Boolean = false,
    val subtotal: String = "0",
    val totalDiscount: String = "0",
    val totalFee: String = "0",
    val totalAmount: String = "0",
    val imageUrl: String? = null,
    val splitStatus: String = "PENDING",
    val items: List<PlanBillItem> = emptyList(),
    val discrepancies: List<BillDiscrepancy> = emptyList(),
    val splits: List<PlanBillSplit> = emptyList(),
    val adjustments: List<BillAdjustment> = emptyList(),
    val duplicateCandidates: List<DuplicateCandidate> = emptyList(),
    /** DB-04: a revision of a confirmed bill has the next version number and points at the bill it replaces. */
    val version: Int = 1,
    val previousBillId: String? = null,
    val nextBill: NextBill? = null,
) {
    val isDraft: Boolean get() = status == "DRAFT"
    val isConfirmed: Boolean get() = status == "CONFIRMED"

    /** A draft that will replace a confirmed bill once it is confirmed again. */
    val isRevision: Boolean get() = isDraft && previousBillId != null

    /** A confirmed bill with a revision in progress; the list shows the revision instead. */
    val beingRevised: Boolean get() = isConfirmed && nextBill?.status == "DRAFT"

    /** Reasons the buyer gave last time, carried by the backend to the same differences of a revision. */
    val carriedResolutions: List<Resolution>
        get() = openDiscrepancies.mapNotNull { difference ->
            difference.previousReason?.let { Resolution(difference.id, it, difference.previousNotPurchased.takeIf { n -> n }) }
        }
    val isReadable: Boolean get() = processingStatus == "READY"
    val openDiscrepancies: List<BillDiscrepancy> get() = discrepancies.filter { it.status == "OPEN" }

    /** Screen 17: how the receipt discount is shared now; the whole bill by item price unless the buyer chose. */
    val discountAllocation: Allocation
        get() {
            val discounts = adjustments.filter { it.type == "DISCOUNT" }
            val method = discounts.firstOrNull()?.allocationMethod ?: "PROPORTIONAL"
            val ids = discounts.flatMap { it.items.map { item -> item.billItemId } }.toSet()
            val indices = items.indices.filter { items[it].id in ids }
            return Allocation(method, indices.takeIf { it.isNotEmpty() && it.size < items.size })
        }

    /** Totals or unassigned quantities: they must be corrected, not acknowledged. */
    val needsCorrection: Boolean get() = openDiscrepancies.any { it.blocking } || splitStatus == "BLOCKED"
}

@Serializable
data class PlanBillItem(
    val id: String,
    val itemName: String,
    val quantity: Int,
    val unitPrice: String,
    val totalAmount: String,
    val matches: List<BillMatch> = emptyList(),
)

@Serializable
data class BillMatch(
    val id: String = "",
    val orderItemId: String? = null,
    val memberId: String,
    val matchedQuantity: Int,
    val allocatedAmount: String = "0",
)

@Serializable
data class NextBill(val id: String, val status: String, val version: Int = 1)

@Serializable
data class BillDiscrepancy(
    val id: String,
    val billItemId: String? = null,
    val orderItemId: String? = null,
    val type: String,
    val expectedValue: JsonElement? = null,
    val actualValue: JsonElement? = null,
    val status: String = "OPEN",
    val resolution: JsonElement? = null,
) {
    val previousReason: String?
        get() = ((resolution as? JsonObject)?.get("reason") as? JsonPrimitive)?.content?.takeIf { it.isNotBlank() }
    val previousNotPurchased: Boolean
        get() = ((resolution as? JsonObject)?.get("notPurchased") as? JsonPrimitive)?.content == "true"

    val blocking: Boolean get() = type == "TOTAL" || type == "MEMBER"

    /** An ordered quantity that no line of this receipt covers: it may be on another receipt or not bought. */
    val missingFromReceipt: Boolean get() = type == "QUANTITY" && billItemId == null && orderItemId != null

    val expected: String get() = expectedValue.text()
    val actual: String get() = actualValue.text()
}

private fun JsonElement?.text(): String = (this as? JsonPrimitive)?.content ?: this?.toString().orEmpty()

@Serializable
data class PlanBillSplit(
    val id: String = "",
    val memberId: String,
    val itemAmount: String = "0",
    val discountAmount: String = "0",
    val feeAmount: String = "0",
    val finalAmount: String,
    /** Confirmed bills only (PM-04): paid so far and still owed to the payer; null for the payer's own share. */
    val settledAmount: String? = null,
    val outstandingAmount: String? = null,
    /** SP-03: the lines that add up to [finalAmount] (ITEM, DISCOUNT, FEE), stored with the split. */
    val details: List<SplitDetail> = emptyList(),
    /** SP-03: the same lines as the API explains them (item name, price, voucher and fee share). */
    val explanation: SplitExplanation? = null,
) {
    val owes: Boolean get() = outstandingAmount != null
    val paid: Boolean get() = outstandingAmount != null && (outstandingAmount.toLongOrNull() ?: 0) == 0L

    /** DB-04: paid more than a revised share; the bill payer owes this member the difference. */
    val overpaid: Boolean get() = (outstandingAmount?.toLongOrNull() ?: 0) < 0
}

@Serializable
data class SplitDetail(
    val id: String = "",
    val type: String,
    val amount: String,
    val explanation: String? = null,
    val billItemMatchId: String? = null,
    val adjustmentId: String? = null,
)

/** SP-03: GET bill explains each split; [total] is the sum of [lines] and equals the share when [matchesShare]. */
@Serializable
data class SplitExplanation(val lines: List<ExplainedLine> = emptyList(), val total: String = "0", val matchesShare: Boolean = false)

/** One API explanation line. [amount] is signed integer VND: a discount is negative. */
@Serializable
data class ExplainedLine(
    val type: String,
    val name: String = "",
    val quantity: Int = 1,
    val unitPrice: String? = null,
    val voucherCode: String? = null,
    val adjustmentAmount: String? = null,
    val method: String? = null,
    val itemCount: Int? = null,
    val amount: String,
)

@Serializable
data class BillAdjustment(
    val id: String = "",
    val type: String,
    val amount: String = "0",
    val scope: String = "ALL",
    val allocationMethod: String = "PROPORTIONAL",
    val items: List<BillAdjustmentItem> = emptyList(),
)

@Serializable
data class BillAdjustmentItem(val billItemId: String)

/** [method] PROPORTIONAL (by item price) or EQUAL; [billIndices] null applies the discount to the whole bill. */
@Serializable
data class Allocation(val method: String, val billIndices: List<Int>? = null)

@Serializable
data class DuplicateCandidate(val id: String, val planId: String? = null, val definite: Boolean = false)

/** One receipt line as the API accepts it: integer VND, line amount before discount. */
@Serializable
data class ReceiptLine(val itemName: String, val quantity: Int, val unitPrice: Long, val totalAmount: Long)

@Serializable
data class ReceiptInput(
    val merchantName: String?,
    val billNumber: String?,
    val subtotal: Long,
    val totalDiscount: Long,
    val totalFee: Long,
    val totalAmount: Long,
    val items: List<ReceiptLine>,
)

/** Who ate [quantity] of receipt line [billIndex]; [orderItemId] is null for an item not in the order. */
@Serializable
data class MatchInput(val billIndex: Int, val orderItemId: String?, val memberId: String, val quantity: Int)

@Serializable
data class Resolution(val discrepancyId: String, val reason: String, val notPurchased: Boolean? = null)

@Serializable
data class DuplicateReview(val ids: List<String>, val reason: String)

@Serializable
private data class BillList(val bills: List<PlanBill>)

@Serializable
private data class CreateBill(
    val requestId: String,
    val orderId: String,
    val receipt: ReceiptInput,
    val matches: List<MatchInput>,
)

@Serializable
private data class EditBill(
    val expectedRevision: String,
    val receipt: ReceiptInput,
    val matches: List<MatchInput>,
    val allocation: Allocation? = null,
)

@Serializable
private data class ReconcileBill(val expectedRevision: String, val overwrite: Boolean? = null)

@Serializable
private data class ConfirmBill(
    val expectedRevision: String,
    val reviewed: Boolean,
    val resolutions: List<Resolution>,
    val duplicateReview: DuplicateReview? = null,
)

@Serializable
private data class ReviseBill(val expectedRevision: String, val requestId: String)

@Serializable
private data class Empty(val ok: Boolean? = null)

private const val AiTimeoutMillis = 95_000L

class BillRepository(private val api: ApiClient) {
    private fun path(planId: String) = "api/plans/$planId/bills"

    suspend fun list(planId: String): List<PlanBill> = api.get<BillList>(path(planId)).bills

    suspend fun bill(planId: String, billId: String): PlanBill = api.get("${path(planId)}/$billId")

    suspend fun image(planId: String, billId: String): ByteArray = api.get("${path(planId)}/$billId/image")

    /** BL-01: store the photo as a draft receipt. Retrying with the same [requestId] and bytes is safe. */
    suspend fun uploadPhoto(planId: String, orderId: String, requestId: String, jpeg: ByteArray): PlanBill {
        val form = MultiPartFormDataContent(
            formData {
                append("image", jpeg, Headers.build {
                    append(HttpHeaders.ContentType, "image/jpeg")
                    append(HttpHeaders.ContentDisposition, "filename=\"bill.jpg\"")
                })
            },
        )
        return api.postForm("${path(planId)}/image?orderId=$orderId&requestId=$requestId", form)
    }

    /** BL-02: the assistant reads merchant, lines, discount and amount paid. */
    suspend fun extract(planId: String, billId: String): PlanBill =
        api.post("${path(planId)}/$billId/extract", Empty(), timeoutMillis = AiTimeoutMillis)

    /** BL-04: match receipt lines with the approved order and preview each member's share. */
    suspend fun reconcile(planId: String, bill: PlanBill, overwrite: Boolean = false): PlanBill =
        api.post(
            "${path(planId)}/${bill.id}/reconcile",
            ReconcileBill(bill.revision, overwrite.takeIf { it }),
            timeoutMillis = AiTimeoutMillis,
        )

    /** BL-03 manual entry with explicit assignments, so the split is calculated without AI. */
    suspend fun createManual(
        planId: String,
        orderId: String,
        requestId: String,
        receipt: ReceiptInput,
        matches: List<MatchInput>,
    ): PlanBill = api.post(path(planId), CreateBill(requestId, orderId, receipt, matches))

    /** BL-06: replace the draft's lines and assignments; the backend recalculates differences and split. */
    suspend fun edit(
        planId: String,
        bill: PlanBill,
        receipt: ReceiptInput,
        matches: List<MatchInput>,
        allocation: Allocation? = null,
    ): PlanBill = api.patch("${path(planId)}/${bill.id}", EditBill(bill.revision, receipt, matches, allocation))

    /** BL-07: the buyer confirms after resolving every remaining difference. */
    suspend fun confirm(
        planId: String,
        bill: PlanBill,
        resolutions: List<Resolution>,
        duplicateReview: DuplicateReview? = null,
    ): PlanBill = api.post(
        "${path(planId)}/${bill.id}/confirm",
        ConfirmBill(bill.revision, reviewed = true, resolutions = resolutions, duplicateReview = duplicateReview),
    )

    /**
     * DB-04: open a draft copy of a confirmed bill. Debts keep the confirmed version until the copy is
     * confirmed; money already received carries over. Asking again returns the open draft.
     */
    suspend fun revise(planId: String, bill: PlanBill, requestId: String): PlanBill =
        api.post("${path(planId)}/${bill.id}/revise", ReviseBill(bill.revision, requestId))

    suspend fun discard(planId: String, bill: PlanBill) {
        api.delete<Empty>("${path(planId)}/${bill.id}?expectedRevision=${bill.revision}")
    }
}
