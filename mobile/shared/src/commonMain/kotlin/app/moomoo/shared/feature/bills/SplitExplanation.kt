package app.moomoo.shared.feature.bills

import app.moomoo.shared.core.money.formatVnd
import kotlin.math.abs

/** One line of "why this amount" (SP-03). [amount] is signed: a discount is negative. */
data class ExplanationLine(val label: String, val detail: String, val amount: Long)

/**
 * The lines behind one member's share: each item eaten, that member's part of every discount, and the fee.
 * Uses the API's explanation (#161) and falls back to the stored split details for older responses.
 * They add up to the share.
 */
fun PlanBill.explain(split: PlanBillSplit): List<ExplanationLine> =
    split.explanation?.takeIf { it.lines.isNotEmpty() }?.lines?.map { it.toLine() } ?: explainFromDetails(split)

private fun how(method: String?) = if (method == "EQUAL") "chia đều" else "theo giá món"

private fun ExplainedLine.toLine(): ExplanationLine {
    val value = amount.toLongOrNull() ?: 0
    return when (type) {
        "ITEM" -> ExplanationLine(
            name.ifBlank { "Món" },
            unitPrice?.toLongOrNull()?.let { "$quantity × ${it.formatVnd()}" } ?: "",
            value,
        )
        "DISCOUNT" -> ExplanationLine(
            "Phần voucher" + (voucherCode?.let { " $it" } ?: ""),
            listOfNotNull(
                adjustmentAmount?.toLongOrNull()?.let { "${it.formatVnd()} ${how(method)}" } ?: how(method),
                itemCount?.let { "$it món được giảm" },
            ).joinToString(" · "),
            value,
        )
        "FEE" -> ExplanationLine(
            "Phần phí",
            adjustmentAmount?.toLongOrNull()?.let { "Phí ${it.formatVnd()} ${how(method)}" } ?: how(method),
            value,
        )
        else -> ExplanationLine(name.ifBlank { type }, "", value)
    }
}

private fun PlanBill.explainFromDetails(split: PlanBillSplit): List<ExplanationLine> {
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
                val scope = adjustment?.items?.takeIf { it.isNotEmpty() && it.size < items.size }
                    ?.let { " · ${it.size} món được giảm" } ?: ""
                ExplanationLine(
                    "Phần voucher",
                    "${adjustment?.amount?.toLongOrNull()?.formatVnd() ?: ""} ${how(adjustment?.allocationMethod)}$scope".trim(),
                    -amount,
                )
            }
            "FEE" -> {
                val fee = adjustments.firstOrNull { it.id == detail.adjustmentId }
                ExplanationLine(
                    "Phần phí",
                    "Phí ${(fee?.amount ?: totalFee).toLongOrNull()?.formatVnd() ?: ""} ${how(fee?.allocationMethod)}".trim(),
                    amount,
                )
            }
            else -> ExplanationLine(detail.explanation ?: detail.type, "", amount)
        }
    }
}

/** True when the explanation adds up to the share, the SP-03 acceptance rule. */
fun PlanBill.explanationMatches(split: PlanBillSplit): Boolean =
    explain(split).sumOf { it.amount } == (split.finalAmount.toLongOrNull() ?: -1)

private fun signed(amount: Long) = (if (amount < 0) "−" else "") + abs(amount).formatVnd()

/**
 * Text for "Chia sẻ" on screens 16 and 18: the bill, then each member's share with the lines behind it,
 * so the group can check the numbers outside the app.
 */
fun PlanBill.shareText(members: Map<String, String>, title: String? = null): String = buildString {
    val head = listOfNotNull(title ?: merchantName ?: "Hóa đơn", billNumber?.let { "#$it" }).joinToString(" ")
    appendLine("$head · ${(totalAmount.toLongOrNull() ?: 0).formatVnd()}")
    appendLine("Người trả: ${members[paidByMemberId] ?: "—"}")
    if (!isConfirmed) appendLine("Chưa chốt, số tiền có thể thay đổi.")
    splits.forEach { split ->
        appendLine()
        val name = members[split.memberId] ?: "Thành viên"
        appendLine("$name: ${(split.finalAmount.toLongOrNull() ?: 0).formatVnd()}")
        explain(split).forEach { line ->
            val detail = if (line.detail.isNotEmpty()) " (${line.detail})" else ""
            appendLine("• ${line.label}$detail: ${signed(line.amount)}")
        }
    }
    append("\nGửi từ MooMoo")
}
