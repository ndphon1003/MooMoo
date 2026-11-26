package app.moomoo.app.feature.dashboard

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import app.moomoo.app.navigation.DemoIds
import app.moomoo.app.navigation.PocScreen
import app.moomoo.app.ui.components.MooTopBar
import app.moomoo.app.ui.components.PlaceholderBody
import app.moomoo.app.ui.components.PlaceholderLink

/** 01 Trang chủ (DS-01, DS-02): totals to receive/pay, to-do list, the member's groups. */
@Composable
fun HomeScreen(
    memberName: String,
    onOpenGroup: (groupId: String) -> Unit,
    onDevTools: () -> Unit,
    /** Demo sessions get "Đổi tài khoản" (opens the switch sheet); real members only "Đăng xuất". */
    canSwitchAccount: Boolean,
    onSwitchAccount: () -> Unit,
    onSignOut: () -> Unit,
) {
    Column(Modifier.fillMaxSize()) {
        MooTopBar("Chia bill nhóm", subtitle = "Xin chào, $memberName") {
            if (canSwitchAccount) {
                TextButton(onClick = onSwitchAccount) { Text("Đổi tài khoản", color = Color.White) }
            } else {
                TextButton(onClick = onSignOut) { Text("Đăng xuất", color = Color.White) }
            }
        }
        PlaceholderBody(
            screens = listOf(PocScreen.Home),
            links =
                listOf(
                    PlaceholderLink("Nhóm: Hội ăn trưa") { onOpenGroup(DemoIds.GROUP) },
                    PlaceholderLink("Công cụ cho dev") { onDevTools() },
                ),
        )
    }
}
