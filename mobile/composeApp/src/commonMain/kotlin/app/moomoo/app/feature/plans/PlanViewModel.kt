package app.moomoo.app.feature.plans

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.moomoo.shared.core.network.ApiException
import app.moomoo.shared.feature.groups.GroupRepository
import app.moomoo.shared.feature.menus.MenuRepository
import app.moomoo.shared.feature.menus.PlanMenu
import app.moomoo.shared.feature.orders.EditOrderLine
import app.moomoo.shared.feature.orders.MerchantOrder
import app.moomoo.shared.feature.orders.OrderRepository
import app.moomoo.shared.feature.orders.OrderSnapshot
import app.moomoo.shared.feature.orders.PlanOrder
import app.moomoo.shared.feature.orders.ResolveOrderChoice
import app.moomoo.shared.feature.orders.selectOrderSnapshot
import app.moomoo.shared.feature.plans.ChatMessage
import app.moomoo.shared.feature.plans.Conversation
import app.moomoo.shared.feature.plans.OrderObservation
import app.moomoo.shared.feature.plans.PlanDetail
import app.moomoo.shared.feature.plans.orderObservationAfter
import app.moomoo.shared.feature.plans.PlanRepository
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlin.uuid.Uuid

internal data class PlanScreenState(
    val plan: PlanDetail? = null,
    val loadError: String? = null,
    val orderError: String? = null,
    val askingConsent: Boolean = false,
    val requestingOrder: Boolean = false,
    val observingAfterVersion: Int? = null,
    val orderSnapshot: OrderSnapshot = OrderSnapshot(),
    val editingOrder: Boolean = false,
    val completedEdits: Int = 0,
    val menus: List<PlanMenu> = emptyList(),
    val members: Map<String, String> = emptyMap(),
    val loadingCatalog: Boolean = false,
    val catalogError: String? = null,
    val merchantOrder: MerchantOrder? = null,
    val merchantError: String? = null,
    val sourceMessages: List<ChatMessage> = emptyList(),
    val readingSources: Boolean = false,
) {
    val order: PlanOrder? get() = orderSnapshot.reviewable
    val generating: Boolean
        get() = requestingOrder || orderSnapshot.processing || plan?.orderProcessingStatus == "PROCESSING"
    val orderFailed: Boolean
        get() = orderSnapshot.failed || plan?.orderProcessingStatus == "FAILED"
    val needsRegeneration: Boolean
        get() = plan?.orderNeedsRegeneration == true || plan?.orderProcessingStatus == "PENDING"
    val canManageOrder: Boolean
        get() = plan?.let { it.status == "ACTIVE" && it.buyerMemberId == it.myMemberId } == true
}

internal class PlanViewModel(
    private val plans: PlanRepository,
    private val orders: OrderRepository,
    private val menus: MenuRepository,
    private val groups: GroupRepository,
    private val planId: String,
) : ViewModel() {
    private val mutableState = MutableStateFlow(PlanScreenState())
    val state = mutableState.asStateFlow()
    private val requests = Mutex()
    private var orderRevision = 0
    private var previousOrderId: String? = null
    private data class PendingAddition(val orderId: String, val line: EditOrderLine, val requestId: String)
    private var pendingAddition: PendingAddition? = null

    suspend fun follow() {
        while (currentCoroutineContext().isActive) {
            reload()
            delay(if (state.value.generating) 2_000 else 6_000)
        }
    }

    fun refresh() {
        viewModelScope.launch { reload() }
    }

    private suspend fun reload(): PlanDetail? = requests.withLock {
        val plan = try {
            plans.plan(planId)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            mutableState.update {
                if (e is ApiException && (e.status == 403 || e.status == 404)) {
                    PlanScreenState(loadError = "Bạn không thể mở plan này.")
                } else {
                    it.copy(loadError = "Chưa tải được plan. Kiểm tra kết nối rồi thử lại.")
                }
            }
            return@withLock null
        }
        mutableState.update { current ->
            val updated = current.copy(plan = plan, loadError = null)
            val baseline = current.observingAfterVersion ?: return@update updated
            if (current.askingConsent) return@update updated
            when (plan.orderObservationAfter(baseline)) {
                OrderObservation.PROCESSING -> updated.copy(orderError = null)
                OrderObservation.READY -> updated.copy(orderError = null, observingAfterVersion = null)
                OrderObservation.NEEDS_REGENERATION -> updated.copy(
                    orderError = "Chat hoặc menu đã thay đổi. Cần lên đơn lại.", observingAfterVersion = null,
                )
                OrderObservation.FAILED -> updated.copy(
                    orderError = "Lên đơn chưa thành công. Thử lại nhé.", observingAfterVersion = null,
                )
                else -> updated
            }
        }
        if (plan.orderId != null || plan.confirmedOrderId != null || state.value.order != null) refreshOrders(plan)
        return@withLock plan
    }

    private suspend fun refreshOrders(plan: PlanDetail) {
        val revision = orderRevision
        try {
            val next = selectOrderSnapshot(orders.list(planId), reportedStatus = plan.orderProcessingStatus)
            if (revision != orderRevision) return
            mutableState.update {
                val newResult = next.reviewable?.id != it.order?.id && !next.processing
                it.copy(orderSnapshot = next, orderError = if (newResult) null else it.orderError)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Keep the last known state during a temporary outage or a rollout without order endpoints.
        }
    }

    fun requestOrder(regenerateId: String? = null) {
        val snapshot = state.value
        val plan = snapshot.plan ?: return
        if (!snapshot.canManageOrder || snapshot.generating || snapshot.editingOrder) return
        previousOrderId = regenerateId ?: plan.orderId?.takeIf {
            (plan.orderStatus == "DRAFT" && (snapshot.needsRegeneration || snapshot.orderFailed)) ||
                snapshot.order?.let { it.id == plan.orderId && it.isConfirmed && it.hasNewMessages } == true
        }
        if (!plan.aiConsent) {
            mutableState.update { it.copy(askingConsent = true, orderError = null) }
        } else {
            generate(grantConsent = false)
        }
    }

    fun dismissConsent() {
        if (!state.value.requestingOrder) mutableState.update { it.copy(askingConsent = false, orderError = null) }
    }

    fun grantAndGenerate() {
        if (state.value.canManageOrder && state.value.plan?.canChangeAiConsent == true) generate(grantConsent = true)
    }

    private fun generate(grantConsent: Boolean) {
        if (state.value.requestingOrder) return
        val previous = previousOrderId
        mutableState.update { it.copy(requestingOrder = true, orderError = null) }
        viewModelScope.launch {
            try {
                if (grantConsent) {
                    requests.withLock {
                        val plan = state.value.plan ?: return@launch
                        if (!groups.setAiConsent(plan.groupId, true)) return@launch
                        mutableState.update { it.copy(plan = plan.copy(aiConsent = true), askingConsent = false) }
                    }
                }
                val latest = reload() ?: return@launch
                if (latest.orderProcessingStatus == "PROCESSING" || !state.value.canManageOrder) return@launch
                val baseline = latest.orderVersion ?: 0
                mutableState.update { it.copy(observingAfterVersion = baseline) }
                val generated = plans.generateOrder(planId, previous)
                val saved = generated.order
                if (generated.persisted && saved != null) {
                    accept(saved)
                } else {
                    mutableState.update { it.copy(orderError = "Máy chủ chưa lưu đơn. Kiểm tra lại trạng thái.", observingAfterVersion = null) }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (e is ApiException && e.code == "ai_consent_required") {
                    mutableState.update { it.copy(plan = it.plan?.copy(aiConsent = false), askingConsent = true, observingAfterVersion = null) }
                } else {
                    val message = when {
                        state.value.orderSnapshot.processing -> null
                        grantConsent && state.value.askingConsent -> "Chưa lưu được quyền đọc chat. Thử lại nhé."
                        e is ApiException && e.status == 404 -> "Tính năng lên đơn chưa sẵn sàng trên máy chủ này."
                        e is ApiException && e.status == 409 -> "Plan vừa thay đổi hoặc đơn đang được xử lý. Hãy kiểm tra lại."
                        e is ApiException && e.status == 400 -> "Chưa đủ dữ liệu để lên đơn. Kiểm tra menu và tin nhắn trong plan."
                        e is ApiException && e.status == 504 -> "Trợ lý đọc chat quá lâu. Bạn có thể lên lại."
                        e is ApiException && e.status == 429 -> "Plan đã đạt giới hạn lên đơn. Hãy thử lại sau."
                        else -> "Chưa nhận được kết quả lên đơn. App sẽ tiếp tục cập nhật."
                    }
                    mutableState.update { it.copy(orderError = message) }
                }
            } finally {
                mutableState.update { it.copy(requestingOrder = false) }
            }
            reload()
        }
    }

    private fun accept(order: PlanOrder) {
        orderRevision++
        mutableState.update { it.copy(orderSnapshot = OrderSnapshot(reviewable = order), orderError = null) }
    }

    fun loadMembers() {
        val groupId = state.value.plan?.groupId ?: return
        if (state.value.members.isNotEmpty()) return
        viewModelScope.launch {
            try {
                val members = groups.group(groupId).members.associate { it.memberId to it.displayName }
                mutableState.update { it.copy(members = members) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Item and price review is available even if member names are temporarily unavailable.
            }
        }
    }

    fun loadCatalog() {
        if (state.value.loadingCatalog) return
        mutableState.update { it.copy(loadingCatalog = true, catalogError = null) }
        viewModelScope.launch {
            try {
                val catalog = menus.list(planId)
                mutableState.update { it.copy(menus = catalog) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                mutableState.update { it.copy(catalogError = "Chưa tải được menu để sửa món.") }
            } finally {
                mutableState.update { it.copy(loadingCatalog = false) }
            }
        }
    }

    fun saveLine(orderId: String, lineId: String?, line: EditOrderLine) =
        mutate(orderId) {
            if (lineId != null) {
                orders.edit(planId, orderId, lineId, line)
            } else {
                val attempt = pendingAddition?.takeIf { it.orderId == orderId && it.line == line }
                    ?: PendingAddition(orderId, line, Uuid.random().toString()).also { pendingAddition = it }
                orders.add(planId, orderId, line, attempt.requestId).also { pendingAddition = null }
            }
        }

    fun removeLine(orderId: String, lineId: String) = mutate(orderId) { orders.remove(planId, orderId, lineId) }

    fun resolve(orderId: String, choiceId: String, choice: ResolveOrderChoice) =
        mutate(orderId) { orders.resolve(planId, orderId, choiceId, choice) }

    fun confirm(orderId: String, viewedRevision: String) {
        val reviewed = state.value.order ?: return
        if (reviewed.id != orderId || reviewed.revision != viewedRevision) {
            mutableState.update { it.copy(orderError = "Đơn vừa cập nhật. Xem lại rồi xác nhận.") }
            refresh()
            return
        }
        if (reviewed.canConfirm) mutate(orderId) { orders.confirm(planId, orderId, viewedRevision) }
    }

    private fun mutate(orderId: String, action: suspend () -> PlanOrder) {
        val snapshot = state.value
        val draft = snapshot.order ?: return
        if (!snapshot.canManageOrder || snapshot.editingOrder || snapshot.generating || snapshot.needsRegeneration ||
            draft.id != orderId || !draft.isDraft
        ) return
        mutableState.update { it.copy(editingOrder = true, orderError = null) }
        viewModelScope.launch {
            try {
                accept(action())
                mutableState.update { it.copy(completedEdits = it.completedEdits + 1) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val message = when {
                    e is ApiException && e.code == "order_revision_conflict" -> "Đơn vừa cập nhật. Xem lại rồi xác nhận."
                    e is ApiException && e.status == 409 -> "Đơn hoặc menu đã thay đổi. Kiểm tra lại hoặc bấm Lên lại."
                    e is ApiException && e.status == 400 -> "Không lưu được lựa chọn. Kiểm tra món, số lượng và tùy chọn."
                    else -> "Chưa lưu được thay đổi. Thử lại nhé."
                }
                mutableState.update { it.copy(orderError = message) }
            } finally {
                mutableState.update { it.copy(editingOrder = false) }
            }
            reload()
        }
    }

    fun loadMerchant(orderId: String) {
        mutableState.update { it.copy(merchantOrder = null, merchantError = null) }
        viewModelScope.launch {
            try {
                val summary = orders.merchant(planId, orderId)
                if (state.value.order?.id == orderId) mutableState.update { it.copy(merchantOrder = summary) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                mutableState.update { it.copy(merchantError = "Chưa tải được đơn cho quầy.") }
            }
        }
    }

    suspend fun readSources(ids: List<String>, known: List<ChatMessage>) {
        val found = known.filter { it.id in ids }.associateBy { it.id }.toMutableMap()
        mutableState.update { it.copy(sourceMessages = ids.mapNotNull(found::get), readingSources = true) }
        try {
            var before: String? = null
            repeat(6) {
                if (ids.all(found::containsKey)) return
                val page = plans.messages(Conversation.Plan(planId), before = before)
                page.messages.filter { it.id in ids }.forEach { found[it.id] = it }
                before = page.olderCursor ?: return
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Show any sources already located.
        } finally {
            mutableState.update { it.copy(sourceMessages = ids.mapNotNull(found::get), readingSources = false) }
        }
    }
}
