package app.moomoo.shared.feature.bills

import app.moomoo.shared.core.money.formatVnd

/** A difference between the receipt and the approved order, in words the buyer can check. */
data class DiscrepancyText(val title: String, val detail: String)

object BillText {
    fun discrepancy(difference: BillDiscrepancy, bill: PlanBill, orderNames: Map<String, String>): DiscrepancyText {
        val line = bill.items.firstOrNull { it.id == difference.billItemId }?.itemName
        val ordered = difference.orderItemId?.let(orderNames::get)
        val expected = difference.expected
        val actual = difference.actual
        return when (difference.type) {
            "PRICE" -> DiscrepancyText(
                line ?: ordered ?: "Giá món",
                "Đơn ${money(expected)}/phần, bill ${money(actual)}/phần",
            )
            "ITEM" -> if (difference.orderItemId == null) {
                DiscrepancyText(actual.ifBlank { line ?: "Món thêm" }, "Không có trong đơn đã duyệt")
            } else {
                DiscrepancyText(line ?: actual, "Tên trên bill khác món đã đặt: $expected")
            }
            "QUANTITY" -> DiscrepancyText(
                ordered ?: line ?: "Số lượng",
                "Đơn có $expected phần, hóa đơn này có $actual",
            )
            "MEMBER" -> {
                val missing = (expected.toIntOrNull() ?: 0) - (actual.toIntOrNull() ?: 0)
                DiscrepancyText(line ?: "Món chưa có người", "Còn $missing phần chưa chọn người ăn")
            }
            "TOTAL" -> when {
                expected.startsWith("Discount") -> DiscrepancyText("Giảm giá", "Giảm giá lớn hơn tạm tính")
                line != null -> DiscrepancyText(line, "SL × đơn giá = ${money(expected)}, bill ghi ${money(actual)}")
                else -> DiscrepancyText("Tổng tiền chưa khớp", "Tính ra ${money(expected)}, bill ghi ${money(actual)}")
            }
            else -> DiscrepancyText(line ?: ordered ?: "Cần kiểm tra", "$expected → $actual")
        }
    }

    fun status(bill: PlanBill): String = when {
        bill.isConfirmed -> "Đã chốt"
        bill.isRevision -> "Đang sửa"
        bill.processingStatus == "PROCESSING" || bill.reconciliationRunning -> "Đang đọc"
        bill.processingStatus == "FAILED" -> "Chưa đọc được"
        else -> "Chưa chốt"
    }

    private fun money(value: String) = value.toLongOrNull()?.formatVnd() ?: value
}
