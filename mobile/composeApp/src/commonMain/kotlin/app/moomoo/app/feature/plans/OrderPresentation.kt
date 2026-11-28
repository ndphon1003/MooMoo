package app.moomoo.app.feature.plans

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.moomoo.app.ui.components.MemberAvatar
import app.moomoo.app.ui.components.MooCard
import app.moomoo.app.ui.components.MooGlyph
import app.moomoo.app.ui.components.MooIconBadge
import app.moomoo.shared.core.money.formatVnd
import app.moomoo.shared.feature.orders.OrderLine
import app.moomoo.shared.feature.orders.PlanOrder

internal fun String.orderMoney(): String = toLongOrNull()?.formatVnd() ?: this
internal val OrderChoiceTextColor = Color(0xFF9B5000)

@Composable
internal fun OrderStageBanner(
    state: PlanScreenState,
    onOpen: () -> Unit,
    onRetry: () -> Unit,
    onMerchant: () -> Unit,
    onBill: () -> Unit,
) {
    val order = state.order
    val colors = MaterialTheme.colorScheme
    val failed = state.orderFailed
    val generating = state.generating
    val confirmed = order?.isConfirmed == true && !state.needsRegeneration && !failed
    val newMessagesAfterConfirm = confirmed && order.hasNewMessages
    val title = when {
        generating -> "Đang lên đơn…"
        state.needsRegeneration -> "Cần lên đơn lại"
        confirmed -> "Đơn đã duyệt"
        failed -> "Chưa lên được đơn"
        else -> "Đơn nháp"
    }
    val subtitle = when {
        generating -> state.plan?.userMessageCount?.takeIf { it in 1..200 }
            ?.let { "Đọc $it tin nhắn, ghép với menu" } ?: "Đọc tin nhắn, ghép với menu"
        state.needsRegeneration -> "Chat hoặc menu đã thay đổi."
        confirmed -> "${order.itemCount} món · ${order.subtotal.orderMoney()}"
        failed -> "Bạn có thể thử lên lại."
        order != null && order.hasNewMessages -> "Có tin nhắn mới"
        order != null -> {
            val pending = order.openChoices.size
            "${order.itemCount} món" + if (pending > 0) " · $pending món cần chọn" else ""
        }
        else -> ""
    }
    Surface(color = colors.background) {
        MooCard(Modifier.padding(horizontal = 12.dp, vertical = 6.dp)) {
            Row(
                Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                MooIconBadge(MooGlyph.Menu, size = 32.dp, iconSize = 17.dp)
                Column(Modifier.weight(1f)) {
                    Text(title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold)
                    Text(
                        subtitle,
                        style = MaterialTheme.typography.bodySmall,
                        color = if (!generating && !confirmed && !failed && order?.openChoices?.isNotEmpty() == true) {
                            OrderChoiceTextColor
                        } else colors.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                when {
                    generating -> CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                    confirmed -> {
                        OutlinedButton(onClick = onMerchant, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 10.dp)) {
                            Text("Cho quầy")
                        }
                        if (state.canManageOrder && state.plan?.stage in listOf("ORDERING", "ORDER_CONFIRMED")) {
                            Button(onClick = onBill, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 10.dp)) {
                                Text("Thêm bill")
                            }
                        }
                    }
                    (failed || state.needsRegeneration) && state.canManageOrder ->
                        Button(onClick = onRetry) { Text("Lên lại") }
                    order != null -> Button(onClick = onOpen) { Text("Xem đơn") }
                }
            }
            if (newMessagesAfterConfirm && !generating) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        "Có tin nhắn mới",
                        Modifier.weight(1f),
                        color = OrderChoiceTextColor,
                        style = MaterialTheme.typography.bodySmall,
                    )
                    if (state.canManageOrder) {
                        TextButton(onClick = onRetry) { Text("Cập nhật đơn") }
                    }
                }
            }
            state.orderError?.takeUnless { state.askingConsent || generating }?.let {
                Text(it, style = MaterialTheme.typography.bodySmall, color = colors.error)
            }
        }
    }
}

@Composable
internal fun OrderTimelineCard(state: PlanScreenState, onOpen: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val order = state.order
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(7.dp),
        ) {
            MooIconBadge(MooGlyph.Menu, size = 25.dp, iconSize = 13.dp)
            Text("Trợ lý chia bill", style = MaterialTheme.typography.labelMedium, color = colors.onSurfaceVariant)
        }
        if (state.generating) {
            Row(
                Modifier.background(colors.surface, MaterialTheme.shapes.large).padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(7.dp),
            ) {
                CircularProgressIndicator(Modifier.size(15.dp), strokeWidth = 2.dp)
                Text("Đang đọc chat…", style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
            }
        } else if (order != null) {
            MooCard {
                val pending = order.openChoices.size
                val people = (order.items.map { it.memberId } + order.openChoices.map { it.memberId }).distinct().size
                val summary = when {
                    order.isConfirmed -> "Đã duyệt ${order.itemCount} món cho $people người."
                    order.items.isEmpty() && pending == 0 -> "Chưa tìm thấy món trong tin nhắn."
                    else -> "Mình lên đơn ${order.itemCount} món cho $people người." +
                        if (pending > 0) " Có $pending lựa chọn cần xác nhận." else ""
                }
                Text(summary, style = MaterialTheme.typography.bodyMedium)
                HorizontalDivider(color = colors.outlineVariant)
                order.items.take(5).forEach { line ->
                    OrderPreviewLine(line, state.members[line.memberId].orEmpty())
                }
                if (order.items.size > 5) Text("+ ${order.items.size - 5} dòng", style = MaterialTheme.typography.labelMedium)
                order.openChoices.take((5 - order.items.size).coerceAtLeast(0)).forEach { choice ->
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        MemberAvatar(state.members[choice.memberId] ?: "?", seed = choice.memberId, size = 23)
                        Text("Cần chọn", color = OrderChoiceTextColor, style = MaterialTheme.typography.labelLarge)
                    }
                }
                if (order.items.size + pending > 5 && pending > 0) {
                    Text("$pending món cần chọn", color = OrderChoiceTextColor, style = MaterialTheme.typography.labelLarge)
                }
                Button(onClick = onOpen, modifier = Modifier.fillMaxWidth()) {
                    Text(if (order.isDraft && state.canManageOrder) "Chọn món và duyệt" else "Xem đơn")
                }
            }
            if (order.isConfirmed) {
                val name = state.members[order.confirmedByMemberId]
                Box(Modifier.fillMaxWidth().padding(top = 3.dp), contentAlignment = Alignment.Center) {
                    Text(
                        if (name == null) "Đã duyệt đơn ${order.itemCount} món" else "$name đã duyệt đơn ${order.itemCount} món",
                        modifier = Modifier.background(colors.outlineVariant, MaterialTheme.shapes.large).padding(horizontal = 10.dp, vertical = 5.dp),
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.onSurfaceVariant,
                    )
                }
            }
        }
    }
}

@Composable
private fun OrderPreviewLine(line: OrderLine, name: String) {
    Row(
        Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        MemberAvatar(name.ifBlank { "?" }, seed = line.memberId, size = 23)
        Text(
            if (line.quantity == 1) line.itemName else "${line.quantity} × ${line.itemName}",
            Modifier.weight(1f),
            style = MaterialTheme.typography.bodyMedium,
            maxLines = 2,
        )
        Text(line.totalPrice.orderMoney(), style = MaterialTheme.typography.labelLarge)
    }
}

@Composable
internal fun MerchantOrderDialog(state: PlanScreenState, onRetry: () -> Unit, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Đơn đã duyệt · Cho quầy") },
        text = {
            val merchant = state.merchantOrder
            when {
                merchant != null -> Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    merchant.lines.forEach {
                        Text("${it.quantity} × ${it.itemName}", style = MaterialTheme.typography.titleMedium)
                        val detail = (it.selectedOptions.map { option -> option.name } + listOfNotNull(it.note?.takeIf(String::isNotBlank)))
                        if (detail.isNotEmpty()) Text(detail.joinToString(" · "), style = MaterialTheme.typography.bodyMedium)
                    }
                    HorizontalDivider()
                    Text("Tạm tính ${merchant.subtotal.orderMoney()}", fontWeight = FontWeight.Bold)
                }
                state.merchantError != null -> Column {
                    Text(state.merchantError, color = MaterialTheme.colorScheme.error)
                    TextButton(onClick = onRetry) { Text("Thử lại") }
                }
                else -> CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp)
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Đóng") } },
    )
}
