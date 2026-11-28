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
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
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
import app.moomoo.app.ui.theme.MooMooTheme
import app.moomoo.shared.feature.groups.GroupPlan
import app.moomoo.shared.feature.users.Avatar

@Composable
fun PlanProgressSteps(filled: Int, modifier: Modifier = Modifier) {
    val steps = GroupPlan.STEPS
    val colors = MaterialTheme.colorScheme
    val active = if (filled >= steps) MooMooTheme.money.receive else colors.primary
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        repeat(steps) { step ->
            Box(Modifier.weight(1f).height(4.dp).background(
                if (step < filled) active else colors.outlineVariant,
                RoundedCornerShape(2.dp),
            ))
        }
    }
}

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

/** Avatar colors from the POC screens (P magenta, V blue, T teal, L orange, M purple). */
private val AvatarColors =
    listOf(
        Color(0xFFA50064),
        Color(0xFF2F80ED),
        Color(0xFF13A3A0),
        Color(0xFFF2994A),
        Color(0xFF8E44AD),
    )

/**
 * A member's avatar (US-02): their chosen letter, or the first letter of their name, on a colored
 * circle. Use it wherever a person appears (home, chat, orders, bills) so a rename shows the same
 * everywhere. [seed] (the user id) keeps a member's color stable when they rename.
 */
@Composable
fun MemberAvatar(
    name: String,
    avatarKey: String? = null,
    seed: String = name,
    size: Int = 36,
    modifier: Modifier = Modifier,
) {
    val color = AvatarColors[Avatar.colorIndex(seed, AvatarColors.size)]
    Box(modifier.size(size.dp).clip(CircleShape).background(color), contentAlignment = Alignment.Center) {
        Text(
            Avatar.of(name, avatarKey).letter,
            color = Color.White,
            fontWeight = FontWeight.Bold,
            fontSize = (size * 0.42f).sp,
        )
    }
}
