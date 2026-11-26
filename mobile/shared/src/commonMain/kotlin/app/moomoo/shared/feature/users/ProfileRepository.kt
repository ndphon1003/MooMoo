package app.moomoo.shared.feature.users

import app.moomoo.shared.core.network.ApiClient
import app.moomoo.shared.core.session.SessionStore
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable

@Serializable
internal data class ProfilePatch(val displayName: String, val avatarKey: String?)

/**
 * The signed-in member's profile and wallet (US-02, #90). [profile] is the latest answer from the API;
 * screens collect it, so a rename shows up everywhere at once. Saving a new name also renames the
 * [SessionStore] session, so the home greeting changes without another request.
 *
 * Errors come out as [app.moomoo.shared.core.network.ApiException]; a 400 means the name is empty or
 * longer than 100 characters.
 */
class ProfileRepository(
    private val api: ApiClient,
    private val sessions: SessionStore,
) {
    private val _profile = MutableStateFlow<UserProfile?>(null)
    val profile: StateFlow<UserProfile?> = _profile.asStateFlow()

    /** `GET /api/users/me`. */
    suspend fun refresh(): UserProfile = keep(api.get("api/users/me"))

    /** `GET /api/users/me/wallet`. Always fresh: the balance changes after every transfer. */
    suspend fun wallet(): Wallet = api.get("api/users/me/wallet")

    /**
     * `PATCH /api/users/me` with the new name and avatar. [avatarLetter] null clears the chosen letter,
     * so the avatar follows the name again.
     */
    suspend fun update(
        displayName: String,
        avatarLetter: String?,
    ): UserProfile {
        val patch = ProfilePatch(displayName.trim(), avatarLetter?.let(Avatar::keyFor))
        return keep(api.patch("api/users/me", patch))
    }

    private fun keep(profile: UserProfile): UserProfile {
        _profile.value = profile
        if (sessions.current.value?.let { it.userId == profile.id && it.displayName != profile.displayName } == true) {
            sessions.rename(profile.displayName)
        }
        return profile
    }
}
