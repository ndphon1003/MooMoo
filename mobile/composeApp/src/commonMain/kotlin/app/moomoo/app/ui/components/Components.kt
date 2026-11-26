package app.moomoo.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * Top bar of the POC screens. [branded] = magenta header (01, 02, 20); otherwise white (03, 05, 13).
 * [actions] go on the right, e.g. a chat or wallet button.
 */
@Composable
fun MooTopBar(
    title: String,
    subtitle: String? = null,
    onBack: (() -> Unit)? = null,
    branded: Boolean = true,
    actions: @Composable RowScope.() -> Unit = {},
) {
    val bg = if (branded) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surface
    val fg = if (branded) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface
    Row(
        Modifier.fillMaxWidth().background(bg).statusBarsPadding().padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (onBack != null) {
            RoundButton("‹", onBack, branded)
            Spacer(Modifier.width(12.dp))
        }
        Column(Modifier.weight(1f)) {
            Text(title, color = fg, style = MaterialTheme.typography.titleLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (subtitle != null) {
                Text(subtitle, color = fg.copy(alpha = 0.8f), style = MaterialTheme.typography.bodyMedium, maxLines = 1)
            }
        }
        actions()
    }
}

/** Circle button used in the top bar (back, chat, wallet). Text glyph until we add an icon set. */
@Composable
fun RoundButton(
    glyph: String,
    onClick: () -> Unit,
    onBrand: Boolean = true,
) {
    val bg = if (onBrand) Color.White.copy(alpha = 0.2f) else MaterialTheme.colorScheme.surfaceVariant
    val fg = if (onBrand) Color.White else MaterialTheme.colorScheme.onSurface
    Box(Modifier.size(44.dp).clip(CircleShape).background(bg).clickable(onClick = onClick), contentAlignment = Alignment.Center) {
        Text(glyph, color = fg, fontSize = 24.sp, fontWeight = FontWeight.Bold)
    }
}

/** White rounded card on the grey background, as in every POC screen. */
@Composable
fun MooCard(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    Card(
        modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.large,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 1.dp),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
    }
}

/** Section heading such as "Việc cần làm", "Nhóm của bạn", with an optional action on the right. */
@Composable
fun SectionHeader(
    title: String,
    action: String? = null,
    onAction: () -> Unit = {},
) {
    Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
        if (action != null) {
            Text(
                action,
                color = MaterialTheme.colorScheme.primary,
                style = MaterialTheme.typography.labelLarge,
                modifier = Modifier.clickable(onClick = onAction).padding(4.dp),
            )
        }
    }
}

/** Letter avatar (P, V, T…) until US-02 adds real avatars. */
@Composable
fun LetterAvatar(
    name: String,
    color: Color = MaterialTheme.colorScheme.primary,
    size: Int = 36,
) {
    Box(Modifier.size(size.dp).clip(CircleShape).background(color), contentAlignment = Alignment.Center) {
        Text(name.take(1).uppercase(), color = Color.White, fontWeight = FontWeight.Bold)
    }
}
