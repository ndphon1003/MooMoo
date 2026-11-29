package app.moomoo.app.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** Colors read from the POC v4 screens (docs/screens). Screens use MaterialTheme or [MooMooTheme.money]. */
object MooColors {
    val Brand = Color(0xFFA50064) // MoMo magenta: header, primary buttons, my chat bubbles
    val BrandSoft = Color(0xFFFDEBF3) // pale pink behind icons and chips
    val Background = Color(0xFFF1F0F5)
    val Surface = Color.White
    val TextPrimary = Color(0xFF1F1F24)
    val TextSecondary = Color(0xFF7A7A85)
    val Divider = Color(0xFFE6E5EB)
    val Receive = Color(0xFF12A150) // "Bạn cần thu", "Cần thu"
    val ReceiveAmount = Color(0xFF087A44)
    val ReceiveSoft = Color(0xFFE3F6EA)
    val Pay = Color(0xFFE0102F) // "Bạn cần trả", "Bạn nợ"
    val PayAmount = Color(0xFFB42318)
    val PaySoft = Color(0xFFFDE5E8)
}

/** Colors for money that has no Material role: green to receive, red to pay. */
@Immutable
data class MoneyColors(
    val receive: Color = MooColors.Receive,
    val receiveSoft: Color = MooColors.ReceiveSoft,
    val pay: Color = MooColors.Pay,
    val paySoft: Color = MooColors.PaySoft,
)

private val LocalMoneyColors = staticCompositionLocalOf { MoneyColors() }

private val LightColors =
    lightColorScheme(
        primary = MooColors.Brand,
        onPrimary = Color.White,
        primaryContainer = MooColors.BrandSoft,
        onPrimaryContainer = MooColors.Brand,
        secondaryContainer = MooColors.BrandSoft,
        onSecondaryContainer = MooColors.Brand,
        background = MooColors.Background,
        onBackground = MooColors.TextPrimary,
        surface = MooColors.Surface,
        onSurface = MooColors.TextPrimary,
        surfaceVariant = MooColors.Background,
        onSurfaceVariant = MooColors.TextSecondary,
        outlineVariant = MooColors.Divider,
        error = MooColors.Pay,
    )

private val base = Typography()
private val MooTypography =
    Typography(
        headlineMedium = base.headlineMedium.copy(fontWeight = FontWeight.Bold),
        titleLarge = TextStyle(fontSize = 22.sp, fontWeight = FontWeight.Bold, lineHeight = 28.sp),
        titleMedium = TextStyle(fontSize = 18.sp, fontWeight = FontWeight.SemiBold, lineHeight = 24.sp),
        bodyLarge = base.bodyLarge,
        bodyMedium = base.bodyMedium,
        labelLarge = base.labelLarge.copy(fontWeight = FontWeight.Bold),
    )

private val MooShapes =
    Shapes(
        small = RoundedCornerShape(12.dp),
        medium = RoundedCornerShape(16.dp),
        large = RoundedCornerShape(20.dp),
    )

/** App-wide theme. Brand colors and typography live here, so screens never hard-code them. */
@Composable
fun MooMooTheme(content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalMoneyColors provides MoneyColors()) {
        MaterialTheme(colorScheme = LightColors, typography = MooTypography, shapes = MooShapes, content = content)
    }
}

object MooMooTheme {
    val money: MoneyColors
        @Composable get() = LocalMoneyColors.current
}
