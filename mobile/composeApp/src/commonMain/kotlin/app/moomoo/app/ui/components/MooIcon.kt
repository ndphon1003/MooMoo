package app.moomoo.app.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Fill
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

internal enum class MooGlyph(val path: String, val strokeWidth: Float = 1.8f) {
    Back("M14.5 5.5 L8 12 L14.5 18.5", 2.4f),
    Wallet("M19 8 H5 A2 2 0 0 0 3 10 V18 A2 2 0 0 0 5 20 H19 A2 2 0 0 0 21 18 V10 A2 2 0 0 0 19 8 Z M5 8 V6 A2 2 0 0 1 7 4 H17 A2 2 0 0 1 19 6 V8 M3 12 H21 M16.5 16 H17.5"),
    Plus("M12 4 V20 M4 12 H20"),
    Bell("M5 17 C7 15 7 13 7 10 A5 5 0 0 1 17 10 C17 13 17 15 19 17 Z M10 20 Q12 22 14 20"),
    Transfer("M12 19 V5 M7 10 L12 5 L17 10", 2.2f),
    Bowl("M3 13 H21 C20 18 17 21 12 21 C7 21 4 18 3 13 Z M8 9 Q10 7 8.5 5.5 M12 9 Q14 7 12.5 5 M16 9 Q18 7 16.5 5.5"),
    Down("M6.5 9.5 L12 15 L17.5 9.5", 2.3f),
    Right("M9 7 L14 12 L9 17", 2.2f),
    Chat("M20 11.5 A8 8 0 0 1 12 19.5 H4 L5.5 15.5 A8 8 0 1 1 20 11.5 Z M8.5 12 H9 M12 12 H12.5 M15.5 12 H16"),
    Shield("M12 21 C8 19 5 16 5 12 V6 L12 3 L19 6 V12 C19 16 16 19 12 21 Z M9 12 L11 14 L15 10"),
    Link("M10 13 L14 9 M8 15 L6.5 16.5 A3.5 3.5 0 0 1 1.5 11.5 L6 7 A3.5 3.5 0 0 1 11 7 M13 17 A3.5 3.5 0 0 0 18 17 L22.5 12.5 A3.5 3.5 0 0 0 17.5 7.5 L16 9"),
    Close("M6 6 L18 18 M18 6 L6 18", 2f),
    Menu("M6 3 H15 L19 7 V21 H6 Z M15 3 V7 H19 M9 11 H16 M9 15 H16 M9 18 H13"),
    Receipt("M6 3 H18 V21 L15 19 L12 21 L9 19 L6 21 Z M9 7 H15 M9 11 H15 M9 15 H13"),
    Keyboard("M5 6 H19 A2 2 0 0 1 21 8 V16 A2 2 0 0 1 19 18 H5 A2 2 0 0 1 3 16 V8 A2 2 0 0 1 5 6 Z M7 10 H7.5 M12 10 H12.5 M16.5 10 H17 M8 14 H16"),
    Attach("M20 10 L12 18 A4 4 0 0 1 6 12 L14 4 A2.8 2.8 0 0 1 18 8 L10 16 A1.4 1.4 0 0 1 8 14 L15 7"),
    Camera("M3 7 H7 L9 4 H15 L17 7 H21 V20 H3 Z M15.5 13.2 A3.5 3.5 0 1 1 8.5 13.2 A3.5 3.5 0 1 1 15.5 13.2 Z"),
    Sparkles("M10 3 L11.9 8.1 L17 10 L11.9 11.9 L10 17 L8.1 11.9 L3 10 L8.1 8.1 Z M18.5 14 V21 M15 17.5 H22"),
    Store("M4 10 L5 4 H19 L20 10 V20 H4 Z M4 10 H20 M8 20 V14 H16 V20 M4 12 H20"),
    Leave("M11 4 H5 V20 H11 M10 12 H21 M17 8 L21 12 L17 16"),
    More("M5 12 H5.3 M12 12 H12.3 M19 12 H19.3", 2.8f),
    Send("M4 4 L22 12 L4 20 L8.5 13.4 L15.5 12 L8.5 10.6 Z"),
    Check("M5 12.5 L10 17.5 L19 7", 2.6f),
    Share("M20.5 5 A2.5 2.5 0 1 1 15.5 5 A2.5 2.5 0 1 1 20.5 5 Z M8.5 12 A2.5 2.5 0 1 1 3.5 12 A2.5 2.5 0 1 1 8.5 12 Z M20.5 19 A2.5 2.5 0 1 1 15.5 19 A2.5 2.5 0 1 1 20.5 19 Z M8.2 10.8 L15.8 6.2 M8.2 13.2 L15.8 17.8"),
}

@Composable
internal fun MooIcon(glyph: MooGlyph, color: Color, size: Dp = 18.dp) {
    val path = remember(glyph) { PathParser().parsePathString(glyph.path).toPath() }
    Canvas(Modifier.size(size)) {
        scale(this.size.width / 24f, this.size.height / 24f, pivot = Offset.Zero) {
            val style = if (glyph == MooGlyph.Send) Fill
                else Stroke(width = glyph.strokeWidth, cap = StrokeCap.Round, join = StrokeJoin.Round)
            drawPath(path, color, style = style)
        }
    }
}

@Composable
internal fun MooIconBadge(
    glyph: MooGlyph,
    size: Dp = 40.dp,
    iconSize: Dp = 20.dp,
    color: Color = MaterialTheme.colorScheme.primary,
    background: Color = MaterialTheme.colorScheme.primaryContainer,
) {
    Box(
        Modifier.size(size).background(background, RoundedCornerShape(size * 0.3f)),
        contentAlignment = Alignment.Center,
    ) {
        MooIcon(glyph, color, iconSize)
    }
}
