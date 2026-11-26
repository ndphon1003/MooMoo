package app.moomoo.app.feature.orders

import androidx.compose.runtime.Composable
import app.moomoo.app.navigation.PocScreen
import app.moomoo.app.ui.components.PlaceholderBody
import app.moomoo.app.ui.components.PlaceholderLink

/**
 * Chat tab of a plan. The same tab goes through these states: 05 no menu yet → 08 assistant is ordering
 * → 09 order drafted → 11 order approved, plus 12 "show the counter".
 */
@Composable
fun PlanChatTab(
    planId: String,
    onOpenBills: () -> Unit,
) {
    PlaceholderBody(
        screens =
            listOf(
                PocScreen.PlanChat,
                PocScreen.AssistantOrdering,
                PocScreen.AssistantOrderDone,
                PocScreen.OrderApproved,
                PocScreen.ShowCounter,
            ),
        links = listOf(PlaceholderLink("Sang tab Hóa đơn", onOpenBills)),
        sheets = listOf(PocScreen.AddMenu, PocScreen.AskChatPermission, PocScreen.DraftOrder, PocScreen.RequestPayment),
    )
}
