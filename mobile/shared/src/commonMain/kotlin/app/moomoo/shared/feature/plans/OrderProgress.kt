package app.moomoo.shared.feature.plans

/** A draft is not reviewable until the backend has actually saved the generated result. */
enum class OrderAction {
    GENERATE, WAIT, REVIEW, RETRY, CHECK, NONE,
}

fun PlanDetail.orderAction(requesting: Boolean = false): OrderAction {
    if (status != "ACTIVE" || stage != "ORDERING") return OrderAction.NONE
    val buyer = myMemberId != null && myMemberId == buyerMemberId
    if (requesting) return OrderAction.WAIT
    if (orderStatus == null) return if (buyer) OrderAction.GENERATE else OrderAction.NONE
    if (orderStatus != "DRAFT") return OrderAction.NONE
    return when (orderProcessingStatus) {
        "PROCESSING" -> OrderAction.WAIT
        "PENDING" -> if (buyer) OrderAction.RETRY else OrderAction.NONE
        "READY" -> if (orderNeedsRegeneration) {
            if (buyer) OrderAction.RETRY else OrderAction.NONE
        } else OrderAction.REVIEW
        "FAILED" -> if (buyer) OrderAction.RETRY else OrderAction.NONE
        // Missing/unknown status (including an older backend) is never proof of success.
        else -> OrderAction.CHECK
    }
}

enum class OrderObservation {
    NOT_OBSERVED, PROCESSING, READY, FAILED, NEEDS_REGENERATION, UNKNOWN,
}

/** Do not mistake the previous order's result for the outcome of the current generation request. */
fun PlanDetail.orderObservationAfter(previousVersion: Int): OrderObservation {
    if (orderId == null || (orderVersion ?: 0) <= previousVersion) return OrderObservation.NOT_OBSERVED
    if (orderStatus == "CONFIRMED") return OrderObservation.READY
    if (orderStatus != "DRAFT") return OrderObservation.UNKNOWN
    return when (orderProcessingStatus) {
        "PROCESSING" -> OrderObservation.PROCESSING
        "PENDING" -> OrderObservation.NEEDS_REGENERATION
        "READY" -> if (orderNeedsRegeneration) OrderObservation.NEEDS_REGENERATION else OrderObservation.READY
        "FAILED" -> OrderObservation.FAILED
        else -> OrderObservation.UNKNOWN
    }
}
