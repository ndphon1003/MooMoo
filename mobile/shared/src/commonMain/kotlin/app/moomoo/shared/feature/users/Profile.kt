package app.moomoo.shared.feature.users

import app.moomoo.shared.core.money.Vnd
import kotlinx.serialization.Serializable

/**
 * The signed-in member's profile, from `GET /api/users/me` (apps/api/src/features/users/service.ts).
 * [avatarKey] is `initial:<A-Z>` (a letter avatar the member chose) or null (first letter of the name).
 */
@Serializable
data class UserProfile(
    val id: String,
    val displayName: String,
    val phoneNumber: String,
    val avatarKey: String? = null,
    val email: String? = null,
    val bio: String? = null,
) {
    val avatar: Avatar get() = Avatar.of(displayName, avatarKey)

    /** The letter the member picked (`initial:X`), or null when the avatar follows the name. */
    val chosenLetter: String? get() = Avatar.letterIn(avatarKey)
}

/**
 * The member's MoMo wallet, from `GET /api/users/me/wallet`. The API sends the balance as a string
 * of whole đồng ("500000") so it never loses precision; [balanceVnd] reads it.
 * [walletMode] is "simulated" until the app talks to real MoMo.
 */
@Serializable
data class Wallet(
    val id: String,
    val phoneNumber: String,
    val balance: String,
    val walletMode: String = "simulated",
    val status: String = "active",
    val currency: String = "VND",
) {
    val balanceVnd: Vnd get() = balance.substringBefore('.').toLongOrNull() ?: 0
    val isSimulated: Boolean get() = walletMode == "simulated"
}

/**
 * What to draw for a member (US-02): one letter on a colored circle. Shared by every screen that
 * shows a person (home, chat, orders, bills), so a rename or a new avatar shows the same everywhere.
 * [colorIndex] picks one of the app's avatar colors and stays the same for a given [seed] (the user id).
 */
data class Avatar(val letter: String) {
    companion object {
        /** Letters the member can pick: the API accepts `initial:A`…`initial:Z`. */
        val choices: List<String> = ('A'..'Z').map { it.toString() }

        fun of(
            displayName: String,
            avatarKey: String? = null,
        ): Avatar {
            val chosen = letterIn(avatarKey)
            return Avatar(chosen ?: displayName.trim().take(1).uppercase().ifEmpty { "?" })
        }

        /** "initial:K" -> "K"; anything else (null, a future uploaded image key) -> null. */
        fun letterIn(avatarKey: String?): String? =
            avatarKey?.takeIf { it.startsWith(INITIAL) }?.removePrefix(INITIAL)?.takeIf { it.length == 1 }

        fun keyFor(letter: String): String = INITIAL + letter

        fun colorIndex(
            seed: String,
            colors: Int,
        ): Int = seed.fold(0) { acc, c -> (acc * 31 + c.code) and 0x7fffffff } % colors

        private const val INITIAL = "initial:"
    }
}
