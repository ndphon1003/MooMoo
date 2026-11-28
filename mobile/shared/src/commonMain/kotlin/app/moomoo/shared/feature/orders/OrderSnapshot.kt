package app.moomoo.shared.feature.orders

import kotlin.time.Clock
import kotlin.time.Duration.Companion.minutes
import kotlin.time.Instant

data class OrderSnapshot(
    val reviewable: PlanOrder? = null,
    val processing: Boolean = false,
    val failed: Boolean = false,
)

/** Server results are sorted by version, newest first. A reservation is not a ready order. */
fun selectOrderSnapshot(
    orders: List<PlanOrder>,
    now: Instant = Clock.System.now(),
    reportedStatus: String? = null,
): OrderSnapshot {
    val recent = orders.firstOrNull { it.status != "SUPERSEDED" }
    val reviewable = orders.firstOrNull { it.isDraft || it.isConfirmed }
    val processing = recent?.status == "DRAFT" && recent.processingStatus == "PROCESSING"
    val updated = recent?.updatedAt?.let { runCatching { Instant.parse(it) }.getOrNull() }
    val expired = processing && (
        reportedStatus == "FAILED" || (updated != null && now - updated >= 5.minutes)
    )
    return OrderSnapshot(
        reviewable = reviewable,
        processing = processing && !expired,
        failed = expired || (recent?.status == "DRAFT" && recent.processingStatus == "FAILED"),
    )
}
