package app.moomoo.shared.feature.plans

import app.moomoo.shared.core.network.ApiClient
import kotlinx.serialization.Serializable
import app.moomoo.shared.feature.orders.GeneratedOrder
import kotlinx.serialization.json.JsonObject

sealed interface Conversation {
    data class Group(val id: String) : Conversation
    data class Plan(val id: String) : Conversation
}

@Serializable
data class ChatPlanCard(val id: String, val title: String)

@Serializable
data class ChatMessage(
    val id: String,
    val type: String,
    val content: String,
    val createdAt: String,
    val senderMemberId: String? = null,
    val senderName: String? = null,
    val plan: ChatPlanCard? = null,
    val senderUserId: String? = null,
    val senderAvatarKey: String? = null,
)

@Serializable
data class ChatPage(
    val messages: List<ChatMessage>,
    val myMemberId: String,
    val olderCursor: String? = null,
    val hasMoreAfter: Boolean = false,
    val live: Boolean = false,
)

@Serializable
data class PlanDetail(
    val id: String,
    val groupId: String,
    val title: String,
    val status: String,
    val stage: String,
    val buyerMemberId: String,
    val groupName: String? = null,
    val myMemberId: String? = null,
    val aiConsent: Boolean = false,
    val canChangeAiConsent: Boolean = false,
    val userMessageCount: Int = 0,
    val orderStatus: String? = null,
    val orderId: String? = null,
    val orderVersion: Int? = null,
    val orderProcessingStatus: String? = null,
    val orderNeedsRegeneration: Boolean = false,
    val confirmedOrderId: String? = null,
    val confirmedOrderVersion: Int? = null,
)

@Serializable
data class CreatePlanRequest(val title: String, val openingMessage: String?, val clientRequestId: String)

@Serializable
private data class SendMessage(val content: String, val clientMessageId: String)

class PlanRepository(private val api: ApiClient) {
    private fun messagesPath(conversation: Conversation): String =
        when (conversation) {
            is Conversation.Group -> "api/groups/${conversation.id}/messages"
            is Conversation.Plan -> "api/plans/${conversation.id}/messages"
        }

    suspend fun messages(
        conversation: Conversation,
        after: String? = null,
        before: String? = null,
        wait: Boolean = false,
    ): ChatPage {
        require(after == null || before == null)
        val query = buildList {
            after?.let { add("after=$it") }
            before?.let { add("before=$it") }
            if (wait && before == null) add("wait=1")
        }
        return api.get(messagesPath(conversation) + if (query.isEmpty()) "" else query.joinToString("&", prefix = "?"))
    }

    suspend fun send(conversation: Conversation, content: String, clientMessageId: String): ChatMessage =
        api.post(messagesPath(conversation), SendMessage(content, clientMessageId))

    suspend fun create(groupId: String, request: CreatePlanRequest): PlanDetail =
        api.post("api/groups/$groupId/plans", request)

    suspend fun plan(id: String): PlanDetail = api.get("api/plans/$id")

    suspend fun generateOrder(planId: String, previousOrderId: String? = null): GeneratedOrder {
        val orders = "api/plans/$planId/orders"
        val endpoint = if (previousOrderId == null) "$orders/generate" else "$orders/$previousOrderId/regenerate"
        return api.post(endpoint, JsonObject(emptyMap()), timeoutMillis = 180_000)
    }
}
