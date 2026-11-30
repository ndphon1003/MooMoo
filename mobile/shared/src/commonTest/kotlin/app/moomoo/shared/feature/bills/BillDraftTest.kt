package app.moomoo.shared.feature.bills

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class BillDraftTest {
    private val order = listOf(
        OrderItemRef("oi1", "phon", "Mì cay kim chi bò", 1, 70_000),
        OrderItemRef("oi2", "vu", "Mì cay kim chi gà", 1, 55_000),
        OrderItemRef("oi3", "thao", "Mì cay kim chi bò", 2, 140_000),
    )

    @Test
    fun prefillsFromTheApprovedOrder() {
        val draft = BillDraft.fromOrder(order)
        assertEquals(265_000, draft.subtotal)
        assertEquals(70_000, draft.lines[2].unitPrice)
        assertNull(draft.problem)
        assertEquals(
            listOf(MatchInput(0, "oi1", "phon", 1), MatchInput(1, "oi2", "vu", 1), MatchInput(2, "oi3", "thao", 2)),
            draft.matches(order),
        )
    }

    @Test
    fun extraQuantityBecomesAnExtraItemForTheSameMember() {
        val draft = BillDraft.fromOrder(order).update(1) { it.withQuantity(3, order) }.copy(discount = 20_000)
        assertEquals(
            listOf(MatchInput(1, "oi2", "vu", 1), MatchInput(1, null, "vu", 2)),
            draft.matches(order).filter { it.billIndex == 1 },
        )
        assertEquals(375_000 - 20_000, draft.total)
    }

    @Test
    fun reassigningKeepsTheOrderLinkOnlyForTheMemberWhoOrderedIt() {
        val line = BillDraft.fromOrder(order).lines[0]
        assertEquals(DraftAssignment("thao", "oi3", 1), line.assignTo("thao", order).assignments.single())
        assertEquals(DraftAssignment("vu", null, 1), line.assignTo("vu", order).assignments.single())
    }

    @Test
    fun linesWithoutAMemberCannotBeSaved() {
        val draft = BillDraft(null, null, listOf(DraftLine(0, "Trà", 1, 35_000, emptyList())))
        assertEquals("Chọn người ăn cho từng món.", draft.problem)
        assertEquals("Giảm giá không được lớn hơn tạm tính.", BillDraft.fromOrder(order).copy(discount = 999_999).problem)
    }
}
