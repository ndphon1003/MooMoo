package app.moomoo.app.feature.debts

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import app.moomoo.app.navigation.PocScreen
import app.moomoo.app.ui.components.MooTopBar
import app.moomoo.app.ui.components.PlaceholderBody
import app.moomoo.app.ui.components.PlaceholderLink

/** 20 Công nợ: who owes whom in the group, filtered by plan. Amounts come from the API, never computed here. */
@Composable
fun DebtsScreen(
    groupId: String,
    onBack: () -> Unit,
    onTransferDone: () -> Unit,
) {
    Column(Modifier.fillMaxSize()) {
        MooTopBar("Công nợ", subtitle = "Hội ăn trưa · $groupId", onBack = onBack)
        PlaceholderBody(
            screens = listOf(PocScreen.Debts),
            sheets = listOf(PocScreen.RequestPayment, PocScreen.Transfer),
            sheetActions = mapOf(PocScreen.Transfer to PlaceholderLink("Chuyển tiền", onTransferDone)),
        )
    }
}
