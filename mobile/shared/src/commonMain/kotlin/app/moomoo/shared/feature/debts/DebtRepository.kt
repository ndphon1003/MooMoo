package app.moomoo.shared.feature.debts

import app.moomoo.shared.core.network.ApiClient
import kotlinx.serialization.Serializable
import kotlinx.datetime.TimeZone
import kotlinx.datetime.toLocalDateTime
import kotlin.time.Instant

@Serializable
data class DebtPerson(val memberId: String, val userId: String, val displayName: String, val avatarKey: String? = null)

@Serializable
data class DebtBill(
    val billId: String, val planId: String, val planTitle: String, val merchantName: String? = null,
    val confirmedAt: String? = null, val amount: String, val offset: Boolean = false,
    /** DB-04: money the bill's payer gives back to a member who overpaid after a revision. */
    val refund: Boolean = false,
)

@Serializable
data class DebtPair(val payer: DebtPerson, val receiver: DebtPerson, val amount: String, val bills: List<DebtBill>)

@Serializable
data class DebtDetails(val myMemberId: String, val debts: List<DebtPair>)

@Serializable
data class BillPlan(val id: String, val title: String)

@Serializable
data class SourceBillItem(val id: String, val itemName: String, val quantity: Int, val unitPrice: String, val totalAmount: String)

@Serializable
data class BillShare(val memberId: String, val displayName: String, val amount: String)

@Serializable
data class SourceBill(
    val id: String, val billNumber: String? = null, val merchantName: String? = null, val confirmedAt: String? = null,
    val subtotal: String, val totalDiscount: String, val totalFee: String, val totalAmount: String,
    val plan: BillPlan, val paidBy: String, val items: List<SourceBillItem>, val splits: List<BillShare> = emptyList(),
)

class DebtRepository(private val api: ApiClient) {
    /** Netted pairs, optionally only one plan and/or only pairs where [memberId] pays or receives (DB-03). */
    suspend fun details(groupId: String, planId: String? = null, memberId: String? = null): DebtDetails {
        val query = listOfNotNull(planId?.let { "planId=$it" }, memberId?.let { "memberId=$it" })
        return api.get("api/groups/$groupId/debt-details" + if (query.isEmpty()) "" else "?" + query.joinToString("&"))
    }

    suspend fun bill(groupId: String, billId: String): SourceBill = api.get("api/groups/$groupId/bills/$billId")
}

/** Date of confirmation in the viewer's time zone. */
fun debtBillDate(iso: String?, zone: TimeZone = TimeZone.currentSystemDefault()): String {
    val date = runCatching { Instant.parse(iso ?: return "").toLocalDateTime(zone).date }.getOrNull() ?: return ""
    return "${date.day.toString().padStart(2, '0')}/${(date.month.ordinal + 1).toString().padStart(2, '0')}"
}
