package app.moomoo.app.feature.plans

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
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

internal enum class ChatGlyph(val path: String, val strokeWidth: Float = 1.8f) {
    Back("M14.5 5.5 L8 12 L14.5 18.5", 2.4f),
    Wallet("M19 8 H5 A2 2 0 0 0 3 10 V18 A2 2 0 0 0 5 20 H19 A2 2 0 0 0 21 18 V10 A2 2 0 0 0 19 8 Z M5 8 V6 A2 2 0 0 1 7 4 H17 A2 2 0 0 1 19 6 V8 M3 12 H21 M16.5 16 H17.5"),
    Plus("M12 4 V20 M4 12 H20"),
    Bell("M5 17 C7 15 7 13 7 10 A5 5 0 0 1 17 10 C17 13 17 15 19 17 Z M10 20 Q12 22 14 20"),
    Transfer("M12 19 V5 M7 10 L12 5 L17 10", 2.2f),
    Bowl("M3 13 H21 C20 18 17 21 12 21 C7 21 4 18 3 13 Z M8 9 Q10 7 8.5 5.5 M12 9 Q14 7 12.5 5 M16 9 Q18 7 16.5 5.5"),
    Down("M6.5 9.5 L12 15 L17.5 9.5", 2.3f),
    Right("M9 7 L14 12 L9 17", 2.2f),
    Send("M4 4 L22 12 L4 20 L8.5 13.4 L15.5 12 L8.5 10.6 Z")
}

@Composable
internal fun ChatIcon(glyph: ChatGlyph, color: Color, size: Dp = 18.dp) {
    val path = remember(glyph) { PathParser().parsePathString(glyph.path).toPath() }
    Canvas(Modifier.size(size)) {
        scale(this.size.width / 24f, this.size.height / 24f, pivot = Offset.Zero) {
            val style = if (glyph == ChatGlyph.Send) Fill
                else Stroke(width = glyph.strokeWidth, cap = StrokeCap.Round, join = StrokeJoin.Round)
            drawPath(path, color, style = style)
        }
    }
}
