package app.moomoo.app.feature.plans

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Tab
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import app.moomoo.app.navigation.PlanTab
import app.moomoo.app.navigation.PocScreen
import app.moomoo.app.ui.components.MooTopBar
import app.moomoo.app.ui.components.PlaceholderBody
import app.moomoo.app.ui.components.PlaceholderLink
import app.moomoo.app.ui.components.RoundButton

/** 03 Chat nhóm: the group's chat; plans appear as cards in it. */
@Composable
fun GroupChatScreen(
    groupId: String,
    onBack: () -> Unit,
    onOpenPlan: () -> Unit,
    onOpenDebts: () -> Unit,
) {
    Column(Modifier.fillMaxSize()) {
        MooTopBar("Hội ăn trưa", subtitle = "Chat nhóm · $groupId", onBack = onBack, branded = false) {
            RoundButton("₫", onOpenDebts, onBrand = false)
        }
        PlaceholderBody(
            screens = listOf(PocScreen.GroupChat),
            links = listOf(PlaceholderLink("Mở plan: Mì cay Sasin", onOpenPlan), PlaceholderLink("Công nợ", onOpenDebts)),
        )
    }
}

/**
 * The plan screen (05–18): header and the two tabs. The tab contents belong to other features
 * (orders for Chat, bills for Hóa đơn), so the caller passes them in and this feature stays independent.
 */
@Composable
fun PlanScreen(
    planId: String,
    initialTab: PlanTab,
    onBack: () -> Unit,
    chatTab: @Composable (openBills: () -> Unit) -> Unit,
    billsTab: @Composable () -> Unit,
) {
    var tab by rememberSaveable { mutableStateOf(initialTab) }
    Column(Modifier.fillMaxSize()) {
        MooTopBar("Mì cay Sasin", subtitle = "Hội ăn trưa · $planId", onBack = onBack, branded = false)
        PrimaryTabRow(selectedTabIndex = tab.ordinal, containerColor = MaterialTheme.colorScheme.surface) {
            Tab(tab == PlanTab.Chat, onClick = { tab = PlanTab.Chat }, text = { Text("Chat") })
            Tab(tab == PlanTab.Bills, onClick = { tab = PlanTab.Bills }, text = { Text("Hóa đơn") })
        }
        Box(Modifier.weight(1f)) {
            when (tab) {
                PlanTab.Chat -> chatTab { tab = PlanTab.Bills }
                PlanTab.Bills -> billsTab()
            }
        }
    }
}
