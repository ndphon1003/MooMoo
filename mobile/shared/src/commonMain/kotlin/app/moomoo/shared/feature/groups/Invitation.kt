package app.moomoo.shared.feature.groups

import kotlinx.serialization.Serializable

/** `POST /api/groups/{id}/invitations` (GR-03): a new invite, valid until [expiresAt]. */
@Serializable
data class GroupInvite(
    /** As people read it: `K7QM-2XPD`. */
    val code: String,
    /** The link to share; it opens a small web page that hands over to the app. */
    val url: String,
    val groupName: String,
    val expiresAt: String,
)

/** `GET /api/invitations/{code}`: what the join screen shows before the member taps "Tham gia". */
@Serializable
data class InvitationPreview(
    val code: String,
    val expiresAt: String,
    val invitedBy: GroupMember,
    val group: InvitedGroup,
    val alreadyMember: Boolean = false,
)

@Serializable
data class InvitedGroup(
    val id: String,
    val name: String,
    val avatarKey: String? = null,
    val memberCount: Int,
    /** The first three members, for the stacked avatars. */
    val members: List<GroupMember> = emptyList(),
)

/** `POST /api/invitations/{code}/accept`. [joined] is false when the member was already in. */
@Serializable
data class JoinResult(
    val groupId: String,
    val groupName: String,
    val joined: Boolean,
    val alreadyMember: Boolean = false,
)

@Serializable
internal class EmptyBody

/**
 * Invite codes as the API makes them: 8 characters without look-alikes (no 0/O, 1/I/L), shown
 * as `K7QM-2XPD`. [find] pulls one out of whatever the member pastes or opens: the code typed in
 * any case, the share text, the web link or a `moomoo://join/…` link.
 */
object InviteCode {
    const val ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
    const val LENGTH = 8
    private val inLink = Regex("""/join/([A-Za-z0-9]{4}-?[A-Za-z0-9]{4})(?![A-Za-z0-9])""")
    private val anywhere = Regex("""(?<![A-Za-z0-9])([A-Za-z0-9]{4}-?[A-Za-z0-9]{4})(?![A-Za-z0-9])""")

    /** The code in [text] as `K7QM2XPD`, or null. A link wins over other words. */
    fun find(text: String): String? {
        val trimmed = text.trim()
        normalize(trimmed)?.let { return it }
        inLink.find(trimmed)?.let { m -> normalize(m.groupValues[1])?.let { return it } }
        return anywhere.findAll(trimmed).firstNotNullOfOrNull { normalize(it.groupValues[1]) }
    }

    /** `k7qm 2xpd` → `K7QM2XPD`; null when it isn't exactly a code. */
    fun normalize(raw: String): String? {
        val code = raw.filterNot { it == '-' || it.isWhitespace() }.uppercase()
        return code.takeIf { it.length == LENGTH && it.all { c -> c in ALPHABET } }
    }

    fun format(code: String): String = if (code.length == LENGTH) "${code.take(4)}-${code.drop(4)}" else code
}
