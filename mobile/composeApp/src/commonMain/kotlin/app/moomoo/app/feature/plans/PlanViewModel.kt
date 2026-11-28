package app.moomoo.app.feature.plans

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.moomoo.shared.core.network.ApiException
import app.moomoo.shared.feature.plans.PlanDetail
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

data class PlanScreenState(
    val plan: PlanDetail? = null,
    val loadError: String? = null,
    val orderError: String? = null,
    val askingConsent: Boolean = false,
    val requestingOrder: Boolean = false,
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
            mutableState.update { it.copy(plan = plan, loadError = null) }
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
        }
    }

    fun requestOrder() {
        val plan = state.value.plan ?: return
        if (state.value.requestingOrder || plan.buyerMemberId != plan.myMemberId) return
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
        if (state.value.requestingOrder) return
        mutableState.update { it.copy(requestingOrder = true, orderError = null) }
        viewModelScope.launch {
            try {
                if (grantConsent) {
                    requests.withLock {
                        val plan = state.value.plan ?: return@launch
                        val allowed = setAiConsent(plan.groupId, true)
                        if (!allowed) return@launch
                        mutableState.update { it.copy(plan = plan.copy(aiConsent = true), askingConsent = false) }
                    }
                }
                plans.generateOrder(planId)
                reload()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (e is ApiException && e.code == "ai_consent_required") {
                    mutableState.update { it.copy(plan = it.plan?.copy(aiConsent = false), askingConsent = true) }
                } else {
                    val message = when {
                        grantConsent && state.value.askingConsent -> "Chưa lưu được quyền đọc chat. Thử lại nhé."
                        e is ApiException && e.status == 404 -> "Tính năng lên đơn chưa sẵn sàng trên máy chủ này."
                        else -> "Chưa lên được đơn. Thử lại nhé."
                    }
                    mutableState.update { it.copy(orderError = message) }
                }
            } finally {
                mutableState.update { it.copy(requestingOrder = false) }
            }
        }
    }
}
