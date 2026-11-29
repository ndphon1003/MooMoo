package app.moomoo.app.feature.plans

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.moomoo.app.ui.components.MooGlyph
import app.moomoo.app.ui.components.MooIcon
import app.moomoo.shared.feature.orders.MerchantLine
import app.moomoo.shared.feature.orders.OrderRepository

@Composable
internal fun MerchantOrderScreen(
    planId: String,
    orderId: String,
    planTitle: String,
    orders: OrderRepository,
    onClose: () -> Unit,
    vm: MerchantOrderViewModel = viewModel(key = "merchant-$orderId") {
        MerchantOrderViewModel(orders, planId, orderId)
    },
) {
    MerchantDisplayEffect()
    val state by vm.state.collectAsStateWithLifecycle()
    val order = (state as? MerchantOrderState.Ready)?.order
    val groups = order?.menuGroups.orEmpty()
    val merchantName = groups.singleOrNull()?.merchantName?.takeIf(String::isNotBlank)
    val colors = MaterialTheme.colorScheme

    Column(Modifier.fillMaxSize().background(colors.background)) {
        MerchantHeader(
            title = "Cho quầy xem",
            subtitle = merchantName ?: planTitle,
            onClose = onClose,
        )

        if (order != null && order.lines.isNotEmpty()) {
            LazyColumn(
                Modifier.weight(1f).fillMaxWidth(),
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 16.dp),
            ) {
                item {
                    Row(
                        Modifier.fillMaxWidth().padding(bottom = 10.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            "Món đã duyệt",
                            Modifier.weight(1f).semantics { heading() },
                            style = MaterialTheme.typography.titleMedium,
                        )
                        Text(
                            "${order.lines.sumOf(MerchantLine::quantity)} món",
                            style = MaterialTheme.typography.bodyMedium,
                            color = colors.onSurfaceVariant,
                        )
                    }
                }
                if (groups.size > 1) {
                    groups.forEachIndexed { index, group ->
                        item {
                            Text(
                                group.merchantName?.takeIf(String::isNotBlank) ?: "Menu ${index + 1}",
                                Modifier.fillMaxWidth().padding(top = if (index == 0) 0.dp else 12.dp)
                                    .clip(RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp))
                                    .background(colors.primaryContainer)
                                    .padding(horizontal = 16.dp, vertical = 10.dp).semantics { heading() },
                                style = MaterialTheme.typography.titleLarge,
                                color = colors.onSurface,
                            )
                        }
                        itemsIndexed(group.lines) { row, line ->
                            MerchantOrderLine(line, divider = row < group.lines.lastIndex)
                        }
                        item {
                            MerchantSubtotal(
                                "Tạm tính menu",
                                group.subtotal,
                                Modifier.clip(RoundedCornerShape(bottomStart = 16.dp, bottomEnd = 16.dp))
                                    .background(colors.surface),
                            )
                        }
                    }
                } else {
                    itemsIndexed(order.lines) { row, line ->
                        val shape = RoundedCornerShape(
                            topStart = if (row == 0) 16.dp else 0.dp,
                            topEnd = if (row == 0) 16.dp else 0.dp,
                            bottomStart = if (row == order.lines.lastIndex) 16.dp else 0.dp,
                            bottomEnd = if (row == order.lines.lastIndex) 16.dp else 0.dp,
                        )
                        MerchantOrderLine(line, Modifier.clip(shape), divider = row < order.lines.lastIndex)
                    }
                }
            }
        } else {
            Column(
                Modifier.weight(1f).fillMaxWidth().padding(24.dp)
                    .semantics { liveRegion = LiveRegionMode.Polite },
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
            ) {
                when (val current = state) {
                    MerchantOrderState.Loading -> {
                        CircularProgressIndicator(Modifier.size(28.dp))
                        Text("Đang tải đơn cho quầy…", color = colors.onSurfaceVariant)
                    }
                    is MerchantOrderState.Failed -> {
                        Text(current.message, color = colors.onSurface, textAlign = TextAlign.Center)
                        if (current.canRetry) Button(onClick = vm::load) { Text("Thử lại") }
                    }
                    is MerchantOrderState.Ready -> Text("Đơn này chưa có món.", textAlign = TextAlign.Center)
                }
            }
        }

        Surface(color = colors.surface, shadowElevation = 3.dp) {
            Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
                HorizontalDivider(color = colors.outlineVariant)
                if (order != null && order.lines.isNotEmpty()) {
                    MerchantSubtotal("Tạm tính theo menu", order.subtotal)
                }
                Button(
                    onClick = onClose,
                    modifier = Modifier.fillMaxWidth()
                        .padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 12.dp)
                        .heightIn(min = 50.dp),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Text("Xong", style = MaterialTheme.typography.titleMedium)
                }
            }
        }
    }
}

@Composable
private fun MerchantHeader(title: String, subtitle: String, onClose: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().background(colors.primary).statusBarsPadding()
            .padding(horizontal = 16.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(
                title,
                Modifier.semantics { heading() },
                color = colors.onPrimary,
                style = MaterialTheme.typography.titleLarge,
            )
            Text(subtitle, color = colors.onPrimary, style = MaterialTheme.typography.bodyMedium)
        }
        IconButton(
            onClick = onClose,
            modifier = Modifier.size(48.dp).semantics { contentDescription = "Đóng đơn cho quầy" },
        ) {
            Box(
                Modifier.size(38.dp).background(colors.onPrimary.copy(alpha = 0.2f), CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                MooIcon(MooGlyph.Close, colors.onPrimary, 22.dp)
            }
        }
    }
}

@Composable
private fun MerchantOrderLine(line: MerchantLine, modifier: Modifier = Modifier, divider: Boolean) {
    val colors = MaterialTheme.colorScheme
    Row(
        modifier.fillMaxWidth().background(colors.surface).padding(horizontal = 16.dp, vertical = 14.dp)
            .semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Text(
            "${line.quantity}×",
            Modifier.widthIn(min = 56.dp),
            color = colors.primary,
            style = MaterialTheme.typography.headlineLarge.copy(fontSize = 36.sp, lineHeight = 42.sp),
            fontWeight = FontWeight.Bold,
        )
        Column(
            Modifier.weight(1f).padding(top = 4.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text(
                line.itemName,
                style = MaterialTheme.typography.headlineSmall.copy(fontSize = 28.sp, lineHeight = 34.sp),
                fontWeight = FontWeight.Bold,
            )
            val detail = line.selectedOptions.map { it.name } + listOfNotNull(line.note?.takeIf(String::isNotBlank))
            if (detail.isNotEmpty()) {
                Text(detail.joinToString(" · "), style = MaterialTheme.typography.bodyLarge)
            }
        }
    }
    if (divider) HorizontalDivider(color = colors.outlineVariant)
}

@Composable
private fun MerchantSubtotal(label: String, subtotal: String, modifier: Modifier = Modifier) {
    Row(
        modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            label,
            Modifier.weight(1f),
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.bodyLarge,
        )
        Text(subtotal.orderMoney(), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
    }
}
