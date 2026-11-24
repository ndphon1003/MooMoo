package app.moomoo.shared.core.money

/**
 * Money is always a whole number of đồng. The server (the TypeScript API) decides every split;
 * the app only formats and previews amounts.
 */
typealias Vnd = Long

/** 1234567 -> "1.234.567 ₫", the way Vietnamese apps show money. */
fun Vnd.formatVnd(): String {
    val digits = kotlin.math.abs(this).toString()
    val grouped = digits.reversed().chunked(3).joinToString(".").reversed()
    return (if (this < 0) "-" else "") + grouped + " ₫"
}
