package app.moomoo.app.feature.groups

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import app.moomoo.app.navigation.PocScreen
import app.moomoo.app.ui.components.MooTopBar
import app.moomoo.app.ui.components.PlaceholderBody
import app.moomoo.app.ui.components.PlaceholderLink
import app.moomoo.app.ui.components.RoundButton

/** 02 Trang nhóm: group debts summary, quick actions, the group's plans, recent activity. */
@Composable
fun GroupScreen(
    groupId: String,
    onBack: () -> Unit,
    onOpenChat: () -> Unit,
    onOpenInfo: () -> Unit,
    onOpenDebts: () -> Unit,
    onOpenPlan: () -> Unit,
    onTransferDone: () -> Unit,
) {
    Column(Modifier.fillMaxSize()) {
        MooTopBar("Hội ăn trưa", subtitle = "3 thành viên · Xem thông tin · $groupId", onBack = onBack) {
            RoundButton("✉", onOpenChat)
        }
        PlaceholderBody(
            screens = listOf(PocScreen.Group),
            links =
                listOf(
                    PlaceholderLink("Chat nhóm", onOpenChat),
                    PlaceholderLink("Thông tin nhóm", onOpenInfo),
                    PlaceholderLink("Công nợ trong nhóm", onOpenDebts),
                    PlaceholderLink("Plan: Mì cay Sasin", onOpenPlan),
                ),
            sheets = listOf(PocScreen.RequestPayment, PocScreen.Transfer),
            sheetActions = mapOf(PocScreen.Transfer to PlaceholderLink("Chuyển tiền", onTransferDone)),
        )
    }
}

/** 04 Thông tin nhóm: members, invite link, leave group, AI permission. */
@Composable
fun GroupInfoScreen(
    groupId: String,
    onBack: () -> Unit,
) {
    Column(Modifier.fillMaxSize()) {
        MooTopBar("Thông tin nhóm", subtitle = groupId, onBack = onBack)
        PlaceholderBody(
            screens = listOf(PocScreen.GroupInfo),
            sheets = listOf(PocScreen.AskChatPermission),
        )
    }
}
