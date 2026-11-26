package app.moomoo.shared.feature.groups

import kotlinx.serialization.Serializable

/** One row of "Nhóm của bạn" on 01 Trang chủ, from `GET /api/groups` (apps/api/src/features/groups). */
@Serializable
data class GroupSummary(
    val id: String,
    val name: String,
    val avatarKey: String? = null,
    val createdAt: String,
    /** OWNER (the member created the group) or MEMBER. */
    val role: String,
    val memberCount: Int,
)

/** A member as the group screens draw them: name and letter avatar come from the user's profile. */
@Serializable
data class GroupMember(
    val memberId: String,
    val userId: String,
    val displayName: String,
    val avatarKey: String? = null,
    val role: String,
)

/** The answer to `POST /api/groups`: the new group with every member, the creator first. */
@Serializable
data class CreatedGroup(
    val id: String,
    val name: String,
    val description: String? = null,
    val avatarKey: String? = null,
    val createdAt: String,
    val role: String,
    val memberCount: Int,
    val members: List<GroupMember>,
) {
    val summary: GroupSummary get() = GroupSummary(id, name, avatarKey, createdAt, role, memberCount)
}

/** Someone the member already shares a group with, from `GET /api/groups/people` (no friends list yet). */
@Serializable
data class KnownPerson(
    val userId: String,
    val displayName: String,
    val avatarKey: String? = null,
    val phoneNumber: String,
    val sharedGroups: Int,
)

@Serializable
internal data class PeopleList(val people: List<KnownPerson>)

@Serializable
internal data class GroupList(val groups: List<GroupSummary>)

@Serializable
internal data class CreateGroupRequest(val name: String, val memberPhoneNumbers: List<String>)
