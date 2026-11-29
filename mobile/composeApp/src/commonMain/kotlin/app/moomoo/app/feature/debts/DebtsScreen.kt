package app.moomoo.app.feature.debts

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.moomoo.app.feature.groups.BalanceCell
import app.moomoo.app.feature.groups.GroupViewModel
import app.moomoo.app.ui.components.MooTopBar
import app.moomoo.app.ui.theme.MooColors
import app.moomoo.app.ui.theme.MooMooTheme
import app.moomoo.shared.feature.groups.GroupDetail
import app.moomoo.shared.feature.groups.GroupRepository

@Composable
fun DebtsScreen(
    groupId: String,
    groups: GroupRepository,
    onBack: () -> Unit,
    vm: GroupViewModel = viewModel(key = "debts-$groupId") { GroupViewModel(groups, groupId) },
) {
    DebtStatusBar()
    val state by vm.state.collectAsStateWithLifecycle()
    val group = state.group?.takeUnless { state.notFound }
    val colors = MaterialTheme.colorScheme

    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        val current = vm.state.value
        if (current.group != null && !current.loading) vm.load()
    }

    Column(Modifier.fillMaxSize().background(colors.background)) {
        MooTopBar(
            "Công nợ",
            subtitle = group?.name,
            onBack = onBack,
        )
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).navigationBarsPadding()) {
            if (group != null || state.loading) {
                Box {
                    Box(Modifier.fillMaxWidth().height(38.dp).background(colors.primary))
                    DebtBalanceCard(group, Modifier.padding(horizontal = 16.dp))
                }
            }

            if (state.loading || state.error != null) {
                Column(
                    Modifier.fillMaxWidth().padding(24.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    when {
                        state.loading -> {
                            CircularProgressIndicator()
                            Text("Đang tải công nợ…", color = colors.onSurfaceVariant)
                        }
                        state.notFound -> {
                            Text("Không tìm thấy nhóm.", textAlign = TextAlign.Center)
                            Button(onClick = onBack) { Text("Quay lại") }
                        }
                        else -> {
                            Text("Không tải được công nợ.", textAlign = TextAlign.Center)
                            Button(onClick = vm::load) { Text("Thử lại") }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DebtBalanceCard(group: GroupDetail?, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    val money = MooMooTheme.money
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        color = colors.surface,
        shadowElevation = 2.dp,
    ) {
        Column {
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
                BalanceCell(
                    "Bạn cần thu",
                    group?.receivableVnd,
                    money.receive,
                    Modifier.weight(1f).padding(16.dp),
                    amountColor = MooColors.ReceiveAmount,
                )
                VerticalDivider(Modifier.fillMaxHeight(), color = colors.outlineVariant)
                BalanceCell(
                    "Bạn cần trả",
                    group?.payableVnd,
                    money.pay,
                    Modifier.weight(1f).padding(16.dp),
                    amountColor = MooColors.PayAmount,
                )
            }
            HorizontalDivider(color = colors.outlineVariant)
            Text(
                when {
                    group == null -> "Chỉ tính hóa đơn đã chốt"
                    group.settled -> "Không còn công nợ trong nhóm"
                    group.receivableVnd == 0L && group.payableVnd == 0L -> "Chưa có hóa đơn nào được chốt"
                    else -> "Chỉ tính hóa đơn đã chốt"
                },
                Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                color = colors.onSurfaceVariant,
                style = MaterialTheme.typography.bodyMedium,
            )
        }
    }
}
