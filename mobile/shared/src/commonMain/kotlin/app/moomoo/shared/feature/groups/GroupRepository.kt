package app.moomoo.shared.feature.groups

import app.moomoo.shared.core.network.ApiClient
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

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

    /** `GET /api/groups`: newest first. */
    suspend fun refresh(): List<GroupSummary> = api.get<GroupList>("api/groups").groups.also { _groups.value = it }

    /** `GET /api/groups/people`: people from the member's groups, most shared groups first. */
    suspend fun knownPeople(): List<KnownPerson> = api.get<PeopleList>("api/groups/people").people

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
}
