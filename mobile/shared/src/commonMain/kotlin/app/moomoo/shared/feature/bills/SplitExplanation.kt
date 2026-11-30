package app.moomoo.shared.feature.bills

import app.moomoo.shared.core.money.formatVnd

/** One line of "why this amount" (SP-03). [amount] is signed: a discount is negative. */
data class ExplanationLine(val label: String, val detail: String, val amount: Long)

/**
 * The lines behind one member's share, built only from what the backend stored with the split:
 * each item eaten, that member's part of every discount, and the fee. They add up to the share.
 */
fun PlanBill.explain(split: PlanBillSplit): List<ExplanationLine> {
    val matches = items.flatMap { item -> item.matches.map { it.id to (item to it) } }.toMap()
    val order = listOf("ITEM", "DISCOUNT", "FEE")
    return split.details.sortedBy { order.indexOf(it.type).let { i -> if (i < 0) order.size else i } }.map { detail ->
        val amount = detail.amount.toLongOrNull() ?: 0
        when (detail.type) {
            "ITEM" -> {
                val (item, match) = matches[detail.billItemMatchId] ?: (null to null)
                val quantity = match?.matchedQuantity ?: 1
                val price = item?.unitPrice?.toLongOrNull()
                ExplanationLine(
                    item?.itemName ?: detail.explanation ?: "Món",
                    if (price != null) "$quantity × ${price.formatVnd()}" else "",
                    amount,
                )
            }
            "DISCOUNT" -> {
                val adjustment = adjustments.firstOrNull { it.id == detail.adjustmentId }
                val how = if (adjustment?.allocationMethod == "EQUAL") "chia đều" else "theo giá món"
                val scope = adjustment?.items?.takeIf { it.isNotEmpty() && it.size < items.size }
                    ?.let { " · ${it.size} món được giảm" } ?: ""
                ExplanationLine("Phần voucher", "${adjustment?.amount?.toLongOrNull()?.formatVnd() ?: ""} $how$scope".trim(), -amount)
            }
            "FEE" -> {
                val fee = adjustments.firstOrNull { it.id == detail.adjustmentId }
                val how = if (fee?.allocationMethod == "EQUAL") "chia đều" else "theo giá món"
                ExplanationLine("Phần phí", "Phí ${(fee?.amount ?: totalFee).toLongOrNull()?.formatVnd() ?: ""} $how".trim(), amount)
            }
            else -> ExplanationLine(detail.explanation ?: detail.type, "", amount)
        }
    }
}

/** True when the explanation adds up to the share, the SP-03 acceptance rule. */
fun PlanBill.explanationMatches(split: PlanBillSplit): Boolean =
    explain(split).sumOf { it.amount } == (split.finalAmount.toLongOrNull() ?: -1)
