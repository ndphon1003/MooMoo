package app.moomoo.app.feature.plans

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.moomoo.shared.core.network.ApiException
import app.moomoo.shared.feature.plans.OrderAction
import app.moomoo.shared.feature.plans.OrderObservation
import app.moomoo.shared.feature.plans.PlanDetail
import app.moomoo.shared.feature.plans.PlanRepository
import app.moomoo.shared.feature.plans.orderAction
import app.moomoo.shared.feature.plans.orderObservationAfter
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

data class PlanScreenState(
    val plan: PlanDetail? = null,
    val loadError: String? = null,
    val orderError: String? = null,
    val askingConsent: Boolean = false,
    val requestingOrder: Boolean = false,
    val observingAfterVersion: Int? = null,
)

class PlanViewModel(
    private val plans: PlanRepository,
    private val planId: String,
    private val setAiConsent: suspend (String, Boolean) -> Boolean,
) : ViewModel() {
    private val mutableState = MutableStateFlow(PlanScreenState())
    val state = mutableState.asStateFlow()
    private val requests = Mutex()

    suspend fun follow() {
        while (currentCoroutineContext().isActive) {
            reload()
            delay(6_000)
        }
    }

    fun refresh() {
        viewModelScope.launch { reload() }
    }

    private suspend fun reload() = requests.withLock {
        try {
            val plan = plans.plan(planId)
            mutableState.update { current ->
                val updated = current.copy(plan = plan, loadError = null)
                val baseline = current.observingAfterVersion ?: (current.plan?.orderVersion ?: 0)
                // Another buyer session may have successfully retried after our failed attempt.
                // Clear obsolete generation errors on newer server versions, but not consent errors.
                if (current.askingConsent) return@update updated
                when (plan.orderObservationAfter(baseline)) {
                    OrderObservation.PROCESSING -> updated.copy(orderError = null)
                    OrderObservation.READY -> updated.copy(orderError = null, observingAfterVersion = null)
                    OrderObservation.NEEDS_REGENERATION -> updated.copy(
                        orderError = "Menu đã thay đổi. Cần lên đơn lại.",
                        observingAfterVersion = null,
                    )
                    OrderObservation.FAILED -> updated.copy(
                        orderError = "Lên đơn chưa thành công. Thử lại nhé.",
                        observingAfterVersion = null,
                    )
                    else -> updated
                }
            }
            plan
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
            null
        }
    }

    fun requestOrder() {
        val plan = state.value.plan ?: return
        if (plan.orderAction(state.value.requestingOrder) !in listOf(OrderAction.GENERATE, OrderAction.RETRY)) return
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
        if (state.value.plan?.canChangeAiConsent == true) generate(grantConsent = true)
    }

    private fun generate(grantConsent: Boolean) {
        val current = state.value.plan ?: return
        if (current.orderAction(state.value.requestingOrder) !in listOf(OrderAction.GENERATE, OrderAction.RETRY)) return
        mutableState.update { it.copy(requestingOrder = true, orderError = null) }
        viewModelScope.launch {
            var baseline: Int? = null
            try {
                if (grantConsent) {
                    requests.withLock {
                        val plan = state.value.plan ?: return@launch
                        val allowed = setAiConsent(plan.groupId, true)
                        if (!allowed) return@launch
                        mutableState.update { it.copy(plan = plan.copy(aiConsent = true), askingConsent = false) }
                    }
                }
                // Refresh immediately before POST: another buyer session may have already started.
                val latest = reload() ?: return@launch
                if (latest.orderAction() !in listOf(OrderAction.GENERATE, OrderAction.RETRY)) {
                    mutableState.update { it.copy(askingConsent = false, orderError = null) }
                    return@launch
                }
                val previousVersion = latest.orderVersion ?: 0
                baseline = previousVersion
                mutableState.update { it.copy(observingAfterVersion = previousVersion) }
                plans.generateOrder(planId)
                val observed = reload()?.orderObservationAfter(previousVersion)
                if (observed == null || observed == OrderObservation.NOT_OBSERVED || observed == OrderObservation.UNKNOWN) {
                    mutableState.update {
                        it.copy(orderError = "Chưa xác nhận được kết quả lên đơn. App sẽ tiếp tục kiểm tra.")
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (e is ApiException && e.code == "ai_consent_required") {
                    mutableState.update {
                        it.copy(plan = it.plan?.copy(aiConsent = false), askingConsent = true, observingAfterVersion = null)
                    }
                } else {
                    // A timeout/disconnect does not tell us whether the POST committed.
                    // Read the latest version and keep the existing six-second polling active.
                    val previousVersion = baseline
                    val observed = if (previousVersion != null) reload()?.orderObservationAfter(previousVersion) else null
                    val message = when {
                        observed == OrderObservation.READY || observed == OrderObservation.PROCESSING -> null
                        observed == OrderObservation.NEEDS_REGENERATION -> "Menu đã thay đổi. Cần lên đơn lại."
                        observed == OrderObservation.FAILED -> "Lên đơn chưa thành công. Thử lại nhé."
                        grantConsent && state.value.askingConsent -> "Chưa lưu được quyền đọc chat. Thử lại nhé."
                        e is ApiException && e.status == 404 -> "Tính năng lên đơn chưa sẵn sàng trên máy chủ này."
                        e is ApiException && e.code == "order_ai_timeout" -> "Trợ lý xử lý quá lâu. Thử lại nhé."
                        e is ApiException && e.status in 400..499 && e.status !in listOf(408, 409) -> "Chưa lên được đơn. Thử lại nhé."
                        previousVersion != null -> "Chưa xác nhận được kết quả lên đơn. App sẽ tiếp tục kiểm tra."
                        else -> "Chưa lên được đơn. Thử lại nhé."
                    }
                    mutableState.update {
                        it.copy(
                            orderError = message,
                            observingAfterVersion = if (
                                previousVersion != null &&
                                observed != OrderObservation.READY &&
                                observed != OrderObservation.FAILED &&
                                observed != OrderObservation.NEEDS_REGENERATION
                            ) previousVersion else null,
                        )
                    }
                }
            } finally {
                mutableState.update { it.copy(requestingOrder = false) }
            }
        }
    }
}
