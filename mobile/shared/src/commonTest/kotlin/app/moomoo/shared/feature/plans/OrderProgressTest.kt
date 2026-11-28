package app.moomoo.shared.feature.plans

import kotlin.test.Test
import kotlin.test.assertEquals

class OrderProgressTest {
    private val plan = PlanDetail(
        id = "p1",
        groupId = "g1",
        title = "Lunch",
        status = "ACTIVE",
        stage = "ORDERING",
        buyerMemberId = "buyer",
        myMemberId = "buyer",
    )

    private fun draft(processing: String?, version: Int = 2) = plan.copy(
        orderStatus = "DRAFT",
        orderId = "order-$version",
        orderVersion = version,
        orderProcessingStatus = processing,
    )

    @Test
    fun onlyReadyDraftsCanBeReviewed() {
        assertEquals(OrderAction.GENERATE, plan.orderAction())
        assertEquals(OrderAction.RETRY, draft("PENDING").orderAction())
        assertEquals(OrderAction.NONE, draft("PENDING").copy(myMemberId = "other").orderAction())
        assertEquals(OrderAction.WAIT, draft("PROCESSING").orderAction())
        assertEquals(OrderAction.RETRY, draft("FAILED").orderAction())
        assertEquals(OrderAction.REVIEW, draft("READY").orderAction())
        assertEquals(OrderAction.RETRY, draft("READY").copy(orderNeedsRegeneration = true).orderAction())
        assertEquals(OrderAction.NONE, draft("READY").copy(orderNeedsRegeneration = true, myMemberId = "other").orderAction())
        assertEquals(OrderAction.CHECK, draft(null).orderAction())
        assertEquals(OrderAction.CHECK, draft("UNKNOWN").orderAction())
        assertEquals(OrderAction.WAIT, draft("READY").orderAction(requesting = true))
        assertEquals(OrderAction.NONE, draft("FAILED").copy(myMemberId = "other").orderAction())
        assertEquals(OrderAction.NONE, draft("READY").copy(status = "COMPLETED").orderAction())
    }

    @Test
    fun timeoutRecoveryDistinguishesTheNewAttemptFromAnOldDraft() {
        assertEquals(OrderObservation.NOT_OBSERVED, plan.orderObservationAfter(1))
        assertEquals(OrderObservation.NOT_OBSERVED, draft("READY", 1).orderObservationAfter(1))
        assertEquals(OrderObservation.PROCESSING, draft("PROCESSING").orderObservationAfter(1))
        assertEquals(OrderObservation.NEEDS_REGENERATION, draft("PENDING").orderObservationAfter(1))
        assertEquals(OrderObservation.READY, draft("READY").orderObservationAfter(1))
        assertEquals(OrderObservation.FAILED, draft("FAILED").orderObservationAfter(1))
        assertEquals(OrderObservation.UNKNOWN, draft(null).orderObservationAfter(1))
    }
}
