package app.moomoo.shared.feature.orders

import app.moomoo.shared.core.network.ApiClient
import app.moomoo.shared.core.network.ApiJson
import app.moomoo.shared.feature.menus.MenuOption
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject

@Serializable
data class PlanOrder(
    val id: String,
    val status: String,
    val processingStatus: String,
    val menuIds: List<String> = emptyList(),
    val items: List<OrderLine> = emptyList(),
    val ambiguities: List<OrderChoice> = emptyList(),
    val subtotal: String = "0",
    val revision: String? = null,
    val hasNewMessages: Boolean = false,
    val updatedAt: String? = null,
    val confirmedAt: String? = null,
    val confirmedByMemberId: String? = null,
) {
    val isDraft: Boolean get() = status == "DRAFT" && processingStatus == "READY"
    val isConfirmed: Boolean get() = status == "CONFIRMED"
    val openChoices: List<OrderChoice> get() = ambiguities.filter { it.status == "OPEN" }
    val canConfirm: Boolean
        get() = isDraft && revision != null && !hasNewMessages && items.isNotEmpty() && openChoices.isEmpty()
    val itemCount: Int get() = items.sumOf { it.quantity }
}

@Serializable
data class OrderLine(
    val id: String,
    val memberId: String,
    val menuItemId: String? = null,
    val itemName: String,
    val quantity: Int,
    val selectedOptions: List<MenuOption> = emptyList(),
    val note: String? = null,
    val totalPrice: String,
    val sourceMessageIds: List<String> = emptyList(),
)

@Serializable
data class OrderChoice(
    val id: String,
    val memberId: String,
    val question: String,
    val status: String,
    val orderItemId: String? = null,
    val sourceMessageId: String? = null,
    val candidates: List<String>? = null,
    val requestDetails: OrderChoiceDetails? = null,
)

@Serializable
data class OrderChoiceDetails(
    val quantity: Int? = null,
    val size: String? = null,
    val note: String? = null,
    val actionHint: String? = null,
    val repairMode: String? = null,
)

@Serializable
data class EditOrderLine(
    val memberId: String,
    val menuItemId: String,
    val quantity: Int,
    val optionIds: List<String>,
    val note: String,
)

@Serializable
data class ResolveOrderChoice(
    val action: String,
    val targetOrderItemId: String? = null,
    val menuItemId: String? = null,
    val quantity: Int? = null,
    val optionIds: List<String>? = null,
    val note: String? = null,
)

@Serializable
data class MerchantOrder(
    val lines: List<MerchantLine>,
    val subtotal: String,
    val menuGroups: List<MerchantMenuGroup> = emptyList(),
)

@Serializable
data class MerchantMenuGroup(
    val menuId: String,
    val merchantName: String? = null,
    val lines: List<MerchantLine>,
    val subtotal: String,
)

@Serializable
data class MerchantLine(
    val itemName: String,
    val quantity: Int,
    val selectedOptions: List<MenuOption> = emptyList(),
    val note: String? = null,
)

@Serializable
data class GeneratedOrder(val persisted: Boolean, val order: PlanOrder? = null)

@Serializable
private data class OrdersResponse(val orders: List<PlanOrder>)

@Serializable
private data class ConfirmOrderRequest(val expectedRevision: String)

class OrderRepository(private val api: ApiClient) {
    private fun path(planId: String, orderId: String? = null): String =
        "api/plans/$planId/orders" + if (orderId == null) "" else "/$orderId"

    suspend fun list(planId: String): List<PlanOrder> = api.get<OrdersResponse>(path(planId)).orders

    suspend fun add(planId: String, orderId: String, line: EditOrderLine, clientRequestId: String): PlanOrder {
        val fields = ApiJson.encodeToJsonElement(EditOrderLine.serializer(), line).jsonObject
        val body = JsonObject(fields + ("clientRequestId" to JsonPrimitive(clientRequestId)))
        return api.post("${path(planId, orderId)}/items", body)
    }

    suspend fun edit(planId: String, orderId: String, lineId: String, line: EditOrderLine): PlanOrder =
        api.patch("${path(planId, orderId)}/items/$lineId", line)

    suspend fun remove(planId: String, orderId: String, lineId: String): PlanOrder =
        api.delete("${path(planId, orderId)}/items/$lineId")

    suspend fun resolve(planId: String, orderId: String, choiceId: String, choice: ResolveOrderChoice): PlanOrder =
        api.patch("${path(planId, orderId)}/ambiguities/$choiceId", choice)

    suspend fun confirm(planId: String, orderId: String, expectedRevision: String): PlanOrder =
        api.post("${path(planId, orderId)}/confirm", ConfirmOrderRequest(expectedRevision))

    suspend fun merchant(planId: String, orderId: String): MerchantOrder =
        api.get("${path(planId, orderId)}/merchant-view")
}
