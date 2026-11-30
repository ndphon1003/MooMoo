package app.moomoo.shared.feature.bills

/** An approved order line, as the bill editor needs it. [name] includes the printed options. */
data class OrderItemRef(
    val id: String,
    val memberId: String,
    val name: String,
    val quantity: Int,
    val totalPrice: Long,
)

/** [quantity] of a receipt line eaten by [memberId]; [orderItemId] links it to the approved order. */
data class DraftAssignment(val memberId: String, val orderItemId: String?, val quantity: Int)

data class DraftLine(
    val key: Int,
    val itemName: String,
    val quantity: Int,
    val unitPrice: Long,
    val assignments: List<DraftAssignment>,
) {
    val amount: Long get() = quantity.toLong() * unitPrice
    val assignedQuantity: Int get() = assignments.sumOf { it.quantity }
    val fullyAssigned: Boolean get() = assignments.isNotEmpty() && assignedQuantity == quantity
    val memberIds: List<String> get() = assignments.map { it.memberId }.distinct()
}

/**
 * The receipt the buyer is entering or correcting (screen 23 and bill review). The app only previews
 * totals; the backend recalculates every difference and each member's share.
 */
data class BillDraft(
    val merchantName: String?,
    val billNumber: String?,
    val lines: List<DraftLine>,
    val discount: Long = 0,
    val fee: Long = 0,
) {
    val subtotal: Long get() = lines.sumOf { it.amount }
    val total: Long get() = subtotal - discount + fee

    val problem: String?
        get() = when {
            lines.isEmpty() -> "Thêm ít nhất một món."
            lines.any { it.itemName.isBlank() } -> "Nhập tên cho từng món."
            lines.any { it.quantity < 1 } -> "Số lượng phải từ 1 trở lên."
            lines.any { !it.fullyAssigned } -> "Chọn người ăn cho từng món."
            discount > subtotal -> "Giảm giá không được lớn hơn tạm tính."
            else -> null
        }

    fun receipt(): ReceiptInput = ReceiptInput(
        merchantName = merchantName?.trim()?.takeIf { it.isNotEmpty() },
        billNumber = billNumber?.trim()?.takeIf { it.isNotEmpty() },
        subtotal = subtotal,
        totalDiscount = discount,
        totalFee = fee,
        totalAmount = total,
        items = lines.map { ReceiptLine(it.itemName.trim(), it.quantity, it.unitPrice, it.amount) },
    )

    /**
     * Assignments for the API. A link to an order line never takes more than that line's quantity
     * (the backend rejects over-allocation); the rest becomes an extra item for the same member.
     */
    fun matches(order: List<OrderItemRef>): List<MatchInput> {
        val capacity = order.associate { it.id to it.quantity }.toMutableMap()
        val owners = order.associate { it.id to it.memberId }
        val result = linkedMapOf<Triple<Int, String?, String>, Int>()
        lines.forEachIndexed { index, line ->
            for (assignment in line.assignments) {
                val linked = assignment.orderItemId?.takeIf { owners[it] == assignment.memberId }
                val linkedQuantity = linked?.let { minOf(assignment.quantity, capacity[it] ?: 0) } ?: 0
                if (linked != null && linkedQuantity > 0) {
                    capacity[linked] = (capacity[linked] ?: 0) - linkedQuantity
                    result.merge(Triple(index, linked, assignment.memberId), linkedQuantity, Int::plus)
                }
                val extra = assignment.quantity - linkedQuantity
                if (extra > 0) result.merge(Triple(index, null, assignment.memberId), extra, Int::plus)
            }
        }
        return result.map { (key, quantity) -> MatchInput(key.first, key.second, key.third, quantity) }
    }

    fun update(key: Int, change: (DraftLine) -> DraftLine) =
        copy(lines = lines.map { if (it.key == key) change(it) else it })

    fun remove(key: Int) = copy(lines = lines.filterNot { it.key == key })

    fun add(memberId: String) = copy(
        lines = lines + DraftLine(nextKey(), "", 1, 0, listOf(DraftAssignment(memberId, null, 1))),
    )

    private fun nextKey() = (lines.maxOfOrNull { it.key } ?: -1) + 1

    companion object {
        /** Screen 23: prefilled from the approved order so the buyer only corrects prices and lines. */
        fun fromOrder(order: List<OrderItemRef>, merchantName: String? = null) = BillDraft(
            merchantName = merchantName,
            billNumber = null,
            lines = order.mapIndexed { index, item ->
                DraftLine(
                    key = index,
                    itemName = item.name,
                    quantity = item.quantity,
                    unitPrice = if (item.quantity > 0) item.totalPrice / item.quantity else item.totalPrice,
                    assignments = listOf(DraftAssignment(item.memberId, item.id, item.quantity)),
                )
            },
        )

        /** Correcting a read or reconciled receipt keeps the current assignments. */
        fun fromBill(bill: PlanBill) = BillDraft(
            merchantName = bill.merchantName,
            billNumber = bill.billNumber,
            lines = bill.items.mapIndexed { index, item ->
                DraftLine(
                    key = index,
                    itemName = item.itemName,
                    quantity = item.quantity,
                    unitPrice = item.unitPrice.toLongOrNull() ?: 0,
                    assignments = item.matches.map { DraftAssignment(it.memberId, it.orderItemId, it.matchedQuantity) },
                )
            },
            discount = bill.totalDiscount.toLongOrNull() ?: 0,
            fee = bill.totalFee.toLongOrNull() ?: 0,
        )
    }
}

/** Give the whole line to [memberId], keeping the order link when that member ordered this item. */
fun DraftLine.assignTo(memberId: String, order: List<OrderItemRef>): DraftLine {
    val sameName = order.filter { it.memberId == memberId && it.name.equals(itemName.trim(), ignoreCase = true) }
    val link = assignments.firstOrNull { it.memberId == memberId }?.orderItemId ?: sameName.firstOrNull()?.id
    return copy(assignments = listOf(DraftAssignment(memberId, link, quantity)))
}

/** A new quantity keeps one member's assignment in step; a shared line goes to its first member. */
fun DraftLine.withQuantity(quantity: Int, order: List<OrderItemRef>): DraftLine {
    val next = copy(quantity = quantity)
    val first = assignments.firstOrNull() ?: return next
    return next.assignTo(first.memberId, order)
}
