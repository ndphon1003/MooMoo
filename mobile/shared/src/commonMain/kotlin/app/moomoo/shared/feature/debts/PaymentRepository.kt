package app.moomoo.shared.feature.debts

import app.moomoo.shared.core.money.formatVnd
import app.moomoo.shared.core.network.ApiClient
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.datetime.TimeZone
import kotlinx.datetime.toLocalDateTime
import kotlinx.serialization.Serializable
import kotlin.time.Instant

@Serializable
data class PaymentPlan(val id: String, val title: String)

/** The receiver's MoMo wallet mapped to their account (US-03): masked phone, "simulated" until real MoMo. */
@Serializable
data class ReceiverWallet(val walletMode: String, val phoneNumber: String) {
    val isSimulated: Boolean get() = walletMode == "simulated"
    val label: String get() = "Ví MoMo $phoneNumber" + if (isSimulated) " · mô phỏng" else ""
}

/** An open "Gửi yêu cầu thanh toán" (PM-01). [created] is false when an identical request was already open. */
@Serializable
data class PaymentRequestInfo(
    val id: String,
    val payer: DebtPerson,
    val receiver: DebtPerson,
    val receiverWallet: ReceiverWallet? = null,
    val amount: String,
    val message: String? = null,
    val status: String,
    val plan: PaymentPlan? = null,
    val created: Boolean = false,
)

/** One transfer or manual confirmation (PM-02..04), the data of screen 22. */
@Serializable
data class PaymentResult(
    val id: String,
    val groupId: String,
    val provider: String,
    val status: String,
    val amount: String,
    val message: String? = null,
    val transactionCode: String,
    val payer: DebtPerson,
    val receiver: DebtPerson,
    val receiverWallet: ReceiverWallet? = null,
    val paidAt: String? = null,
    val createdAt: String,
    val reversed: Boolean = false,
) {
    val amountVnd: Long get() = amount.toLongOrNull() ?: 0L
    val succeeded: Boolean get() = status == "SUCCESS" && !reversed
}

@Serializable
private data class RequestBody(val payerMemberIds: List<String>, val planId: String? = null, val message: String? = null)

@Serializable
private data class RequestsResponse(val requests: List<PaymentRequestInfo>)

@Serializable
private data class TransferBody(val receiverMemberId: String, val amount: Long, val message: String?, val idempotencyKey: String)

@Serializable
private data class ReceivedBody(val payerMemberId: String, val idempotencyKey: String, val amount: Long? = null)

@Serializable
private data class TransactionsResponse(val transactions: List<PaymentResult>)

@Serializable
private class Empty

/**
 * Payment requests, simulated MoMo transfers and "Đã nhận" confirmations. Every result is kept in
 * [result] so screen 22 can show it without another request, and so a repeated tap returns the
 * same transaction: the server de-duplicates by the idempotency key the caller passes.
 */
class PaymentRepository(private val api: ApiClient) {
    private val results = MutableStateFlow<Map<String, PaymentResult>>(emptyMap())

    fun result(id: String): Flow<PaymentResult?> = results.map { it[id] }.distinctUntilChanged()

    private fun keep(result: PaymentResult) = result.also { r -> results.update { it + (r.id to r) } }

    suspend fun loadResult(groupId: String, id: String): PaymentResult =
        keep(api.get("api/groups/$groupId/transfers/$id"))

    /** The caller's latest payments in the group, newest first. */
    suspend fun recent(groupId: String): List<PaymentResult> =
        api.get<TransactionsResponse>("api/groups/$groupId/transfers").transactions.onEach(::keep)

    suspend fun transfer(groupId: String, receiverMemberId: String, amount: Long, message: String?, idempotencyKey: String) =
        keep(
            api.post<TransferBody, PaymentResult>(
                "api/groups/$groupId/transfers",
                TransferBody(receiverMemberId, amount, message?.trim()?.ifEmpty { null }, idempotencyKey),
            ),
        )

    /** Sends one request per payer; the server writes each person's message and posts it in the group chat. */
    suspend fun requestPayment(groupId: String, payerMemberIds: List<String>, planId: String? = null): List<PaymentRequestInfo> =
        api.post<RequestBody, RequestsResponse>("api/groups/$groupId/payment-requests", RequestBody(payerMemberIds, planId)).requests

    suspend fun openRequests(groupId: String): List<PaymentRequestInfo> =
        api.get<RequestsResponse>("api/groups/$groupId/payment-requests").requests

    /** [amount] limits the confirmation to one bill's share (screen 18); null settles everything owed. */
    suspend fun confirmReceived(groupId: String, payerMemberId: String, idempotencyKey: String, amount: Long? = null) =
        keep(
            api.post<ReceivedBody, PaymentResult>(
                "api/groups/$groupId/received",
                ReceivedBody(payerMemberId, idempotencyKey, amount),
            ),
        )

    suspend fun undoReceived(groupId: String, transactionId: String) =
        keep(api.post<Empty, PaymentResult>("api/groups/$groupId/transfers/$transactionId/undo", Empty()))

    fun clear() {
        results.value = emptyMap()
    }
}

/** The message each payer receives; the server writes the same text. */
fun paymentRequestMessage(payerName: String, amountVnd: Long, receiverName: String, groupName: String) =
    "$payerName ơi, bạn chuyển lại ${amountVnd.formatVnd()} cho $receiverName nha. Chi tiết trong nhóm $groupName."

/** "05:11 · 22/11/2026" in the viewer's time zone, as on screen 22. */
fun paymentTime(iso: String?, zone: TimeZone = TimeZone.currentSystemDefault()): String {
    val time = runCatching { Instant.parse(iso ?: return "").toLocalDateTime(zone) }.getOrNull() ?: return ""
    fun two(n: Int) = n.toString().padStart(2, '0')
    return "${two(time.hour)}:${two(time.minute)} · ${two(time.day)}/${two(time.month.ordinal + 1)}/${time.year}"
}
