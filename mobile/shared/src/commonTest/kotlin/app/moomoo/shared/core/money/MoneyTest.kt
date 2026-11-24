package app.moomoo.shared.core.money

import kotlin.test.Test
import kotlin.test.assertEquals

class MoneyTest {
    @Test
    fun formatsWithDotsAndDongSign() {
        assertEquals("0 ₫", 0L.formatVnd())
        assertEquals("48.000 ₫", 48_000L.formatVnd())
        assertEquals("1.234.567 ₫", 1_234_567L.formatVnd())
        assertEquals("-30.000 ₫", (-30_000L).formatVnd())
    }
}
