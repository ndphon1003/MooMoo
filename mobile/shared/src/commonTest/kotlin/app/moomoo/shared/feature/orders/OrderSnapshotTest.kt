package app.moomoo.shared.feature.orders

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.time.Instant

class OrderSnapshotTest {
    private val now = Instant.parse("2026-11-28T12:00:00Z")

    @Test
    fun failedReservationDoesNotOpenReview() {
        val snapshot = selectOrderSnapshot(listOf(PlanOrder("failed", "DRAFT", "FAILED")), now)
        assertTrue(snapshot.failed)
        assertFalse(snapshot.processing)
        assertNull(snapshot.reviewable)
    }

    @Test
    fun interruptedReservationBecomesRetryableAfterFiveMinutes() {
        val pending = PlanOrder("pending", "DRAFT", "PROCESSING", updatedAt = "2026-11-28T11:55:00Z")
        val active = pending.copy(updatedAt = "2026-11-28T11:59:00Z")
        assertTrue(selectOrderSnapshot(listOf(active), now).processing)
        assertTrue(selectOrderSnapshot(listOf(active), now, reportedStatus = "FAILED").failed)
        val expired = selectOrderSnapshot(listOf(pending), now)
        assertTrue(expired.failed)
        assertFalse(expired.processing)
    }

    @Test
    fun failedRegenerationPreservesLastUsableDraft() {
        val failed = PlanOrder("failed", "DRAFT", "FAILED")
        val previous = PlanOrder("usable", "DRAFT", "READY")
        val snapshot = selectOrderSnapshot(listOf(failed, previous), now)
        assertTrue(snapshot.failed)
        assertEquals(previous, snapshot.reviewable)
    }

    @Test
    fun reviewOnlyConfirmsReadyDraftWithItemsAndNoOpenChoicesOrNewChat() {
        val line = OrderLine("line", "member", itemName = "Mì bò", quantity = 1, totalPrice = "45000")
        val draft = PlanOrder("order", "DRAFT", "READY", items = listOf(line), revision = "viewed-revision")
        val choice = OrderChoice("choice", "member", "Chọn món", "OPEN")
        assertTrue(draft.canConfirm)
        assertFalse(draft.copy(revision = null).canConfirm)
        assertFalse(draft.copy(hasNewMessages = true).canConfirm)
        assertFalse(draft.copy(ambiguities = listOf(choice)).canConfirm)
        assertFalse(draft.copy(processingStatus = "PROCESSING").canConfirm)
        assertFalse(draft.copy(items = emptyList()).canConfirm)
    }
}
