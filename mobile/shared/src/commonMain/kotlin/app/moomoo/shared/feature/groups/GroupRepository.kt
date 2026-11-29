package app.moomoo.shared.feature.groups

import app.moomoo.shared.core.network.ApiClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.Serializable

/**
 * The signed-in member's groups (GR-01 #94, list for GR-02). [groups] is null until the first
 * [refresh]; screens collect it, so a group created in the sheet shows on Home at once.
 *
 * Errors come out as [app.moomoo.shared.core.network.ApiException]. [create] gets a 404
 * `member_not_found` when a phone number has no MooMoo account; nothing is created then.
 */
class GroupRepository(
    private val api: ApiClient,
) {
    private val _groups = MutableStateFlow<List<GroupSummary>?>(null)
    val groups: StateFlow<List<GroupSummary>?> = _groups.asStateFlow()

    /** `GET /api/groups`: most recent activity first, with the member's balance in each group. */
    suspend fun refresh(): List<GroupSummary> = api.get<GroupList>("api/groups").groups.also { _groups.value = it }

    /** `GET /api/groups/people`: people from the member's groups, most shared groups first. */
    suspend fun knownPeople(): List<KnownPerson> = api.get<PeopleList>("api/groups/people").people

    /**
     * `GET /api/groups/{id}` for 02 Trang nhóm. Also refreshes that group's row in [groups], so the
     * home list shows the same balance and unread count when the member goes back.
     * A 404 `group_not_found` means the member is not (or no longer) in the group.
     */
    suspend fun group(id: String): GroupDetail {
        val detail = api.get<GroupDetail>("api/groups/$id")
        _groups.update { list ->
            list?.map {
                if (it.id != detail.id) {
                    it
                } else {
                    it.copy(
                        name = detail.name,
                        avatarKey = detail.avatarKey,
                        memberCount = detail.memberCount,
                        members = detail.members.take(3),
                        receivable = detail.receivable,
                        payable = detail.payable,
                        settled = detail.settled,
                        unreadCount = detail.unreadCount,
                        lastMessage = detail.lastMessage,
                    )
                }
            }
        }
        return detail
    }

    suspend fun setAiConsent(groupId: String, enabled: Boolean): Boolean =
        api.patch<AiConsent, AiConsent>("api/groups/$groupId/ai-consent", AiConsent(enabled)).aiConsent

    /** Leave uses the server's current balance, and removes successful departures from the cache. */
    suspend fun leave(groupId: String): LeaveGroupResult {
        val result = api.post<EmptyBody, LeaveGroupResult>("api/groups/$groupId/leave", EmptyBody())
        if (result.left) _groups.update { list -> list?.filterNot { it.id == groupId } }
        return result
    }

    /** Forget the list, e.g. when another member signs in on this phone. */
    fun clear() {
        _groups.value = null
    }

    /**
     * `POST /api/groups`. The caller becomes the owner; [memberPhoneNumbers] (0912… or +84912…)
     * join as members. The new group goes to the top of [groups] without another request.
     */
    suspend fun create(
        name: String,
        memberPhoneNumbers: List<String>,
    ): CreatedGroup {
        val created = api.post<CreateGroupRequest, CreatedGroup>("api/groups", CreateGroupRequest(name.trim(), memberPhoneNumbers))
        _groups.update { list -> listOf(created.summary) + list.orEmpty().filterNot { it.id == created.id } }
        return created
    }

    /**
     * `POST /api/groups/{id}/invitations` (GR-03): a new invite link for "Sao chép link mời".
     * Every call makes a new code; each one works for 7 days.
     */
    suspend fun createInvite(groupId: String): GroupInvite = api.post<EmptyBody, GroupInvite>("api/groups/$groupId/invitations", EmptyBody())

    /**
     * `GET /api/invitations/{code}`: the group behind [code] before joining. 404
     * `invitation_not_found` for a wrong code, 410 `invitation_expired` for an old or revoked one.
     */
    suspend fun invitation(code: String): InvitationPreview = api.get("api/invitations/${InviteCode.normalize(code) ?: code}")

    /**
     * `POST /api/invitations/{code}/accept`: join as a member, then reload [groups] so the new
     * group shows on Home. 409 `group_full` when the group has 50 members.
     */
    suspend fun join(code: String): JoinResult {
        val result = api.post<EmptyBody, JoinResult>("api/invitations/${InviteCode.normalize(code) ?: code}/accept", EmptyBody())
        try {
            refresh()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Joined anyway; Home reloads the list next time it opens.
        }
        return result
    }
}

@Serializable
private data class AiConsent(val aiConsent: Boolean)

@Serializable
data class LeaveGroupResult(val left: Boolean, val receivable: String = "0", val payable: String = "0")
