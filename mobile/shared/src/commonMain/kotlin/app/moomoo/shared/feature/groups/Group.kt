package app.moomoo.shared.feature.groups

import app.moomoo.shared.core.money.Vnd
import kotlinx.serialization.Serializable

/**
 * One row of "Nhóm của bạn" on 01 Trang chủ, from `GET /api/groups` (apps/api/src/features/groups).
 * Money comes as strings of whole đồng; [receivable] / [payable] are the member's netted balance in
 * this group, counting confirmed bills only.
 */
@Serializable
data class GroupSummary(
    val id: String,
    val name: String,
    val avatarKey: String? = null,
    val createdAt: String,
    /** OWNER (the member created the group) or MEMBER. */
    val role: String,
    val memberCount: Int,
    /** The first three members, for the stacked avatars. */
    val members: List<GroupMember> = emptyList(),
    override val receivable: String = "0",
    override val payable: String = "0",
    /** The group has confirmed bills and nothing is owed any more: "Đã xong". */
    override val settled: Boolean = false,
    val unreadCount: Int = 0,
    val lastMessage: LastMessage? = null,
    /** Latest message, else creation time; the list is sorted by it. */
    val lastActivityAt: String = createdAt,
) : GroupBalance

/** The member's balance inside one group, shared by the home row and the group page. */
interface GroupBalance {
    val receivable: String
    val payable: String
    val settled: Boolean

    val receivableVnd: Vnd get() = receivable.toVnd()
    val payableVnd: Vnd get() = payable.toVnd()

    /** Positive: others owe the member; negative: the member owes. */
    val netVnd: Vnd get() = receivableVnd - payableVnd
}

internal fun String.toVnd(): Vnd = substringBefore('.').toLongOrNull() ?: 0

/** The newest group chat message. [senderName] is null for system notices. */
@Serializable
data class LastMessage(
    val type: String,
    val content: String,
    val senderName: String? = null,
    val createdAt: String,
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
    /** A new group has no debts or messages yet. */
    val summary: GroupSummary
        get() = GroupSummary(id, name, avatarKey, createdAt, role, memberCount, members = members.take(3))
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

/** `GET /api/groups/{id}`: everything 02 Trang nhóm draws. */
@Serializable
data class GroupDetail(
    val id: String,
    val name: String,
    val description: String? = null,
    val avatarKey: String? = null,
    val createdAt: String,
    val role: String,
    /** The signed-in member's id in this group, to tell "you" apart in the activity. */
    val myMemberId: String,
    val memberCount: Int,
    val members: List<GroupMember>,
    override val receivable: String = "0",
    override val payable: String = "0",
    override val settled: Boolean = false,
    val unreadCount: Int = 0,
    val lastMessage: LastMessage? = null,
    val plans: List<GroupPlan> = emptyList(),
    val activity: List<GroupActivity> = emptyList(),
    val aiConsent: Boolean = false,
    /** Pairwise balances with the signed-in member, positive when the other member owes them. */
    val memberDebts: Map<String, String>? = null,
) : GroupBalance {
    fun debtWith(memberId: String): Vnd? = memberDebts?.let { it[memberId]?.toVnd() ?: 0L }
}

/**
 * A plan on 02 Trang nhóm. [stage] is the plans API value (NO_MENU, ORDERING, ORDER_CONFIRMED,
 * BILL_ADDED, BILL_CONFIRMED); [paidOff] once a confirmed bill has nothing left to pay.
 * [progress] is how many of the five bar steps are filled.
 */
@Serializable
data class GroupPlan(
    val id: String,
    val title: String,
    val status: String,
    val stage: String,
    val paidOff: Boolean = false,
    val progress: Int,
    val messageCount: Int,
    val createdAt: String,
    val lastMessageAt: String? = null,
    val lastActivityAt: String = createdAt,
) {
    companion object {
        const val STEPS = 5
    }
}

/** Who did something in "Hoạt động gần đây". */
@Serializable
data class ActivityPerson(
    val memberId: String,
    val userId: String,
    val displayName: String,
    val avatarKey: String? = null,
)

/**
 * One row of "Hoạt động gần đây": GROUP_CREATED, PLAN_CREATED, BILL_CONFIRMED, PAYMENT
 * ([actor] paid [counterpart]) or REMINDER ([actor] reminded [counterpart]).
 */
@Serializable
data class GroupActivity(
    val id: String,
    val type: String,
    val at: String,
    val actor: ActivityPerson? = null,
    val counterpart: ActivityPerson? = null,
    val amount: String? = null,
    val planTitle: String? = null,
) {
    val amountVnd: Vnd? get() = amount?.toVnd()
}
