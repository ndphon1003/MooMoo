package app.moomoo.app.feature.bills

import androidx.compose.runtime.Composable
import app.moomoo.app.navigation.PocScreen
import app.moomoo.app.ui.components.PlaceholderBody
import app.moomoo.app.ui.components.PlaceholderLink

/**
 * Hóa đơn tab of a plan: 13 empty → 15 reading the bill → 16 reconcile with the order → 18 finalized.
 * The voucher sheet (17) belongs to splits; it opens from here.
 */
@Composable
fun BillsTab(
    planId: String,
    onOpenDebts: () -> Unit,
) {
    PlaceholderBody(
        screens = listOf(PocScreen.BillsEmpty, PocScreen.ReadingBill, PocScreen.ReconcileBill, PocScreen.BillFinalized),
        links = listOf(PlaceholderLink("Xem công nợ", onOpenDebts)),
        sheets = listOf(PocScreen.AddBill, PocScreen.ManualBill, PocScreen.Voucher, PocScreen.RequestPayment),
    )
}
