package app.moomoo.app.feature.payments

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import app.moomoo.app.navigation.PocScreen
import app.moomoo.app.ui.components.MooTopBar
import app.moomoo.app.ui.components.PlaceholderBody
import app.moomoo.app.ui.components.PlaceholderLink

/** 22 Chuyển tiền thành công. Reached from the Chuyển tiền sheet (21). */
@Composable
fun TransferDoneScreen(
    paymentId: String,
    onDone: () -> Unit,
) {
    Column(Modifier.fillMaxSize()) {
        MooTopBar("Chuyển tiền thành công", subtitle = paymentId)
        PlaceholderBody(
            screens = listOf(PocScreen.TransferDone),
            links = listOf(PlaceholderLink("Xong", onDone)),
        )
    }
}
