package app.moomoo.app.feature.plans

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.moomoo.shared.core.network.ApiException
import app.moomoo.shared.feature.orders.MerchantOrder
import app.moomoo.shared.feature.orders.OrderRepository
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

internal sealed interface MerchantOrderState {
    data object Loading : MerchantOrderState
    data class Ready(val order: MerchantOrder) : MerchantOrderState
    data class Failed(val message: String, val canRetry: Boolean) : MerchantOrderState
}

internal class MerchantOrderViewModel(
    private val orders: OrderRepository,
    private val planId: String,
    private val orderId: String,
) : ViewModel() {
    private val mutableState = MutableStateFlow<MerchantOrderState>(MerchantOrderState.Loading)
    val state = mutableState.asStateFlow()
    private var request: Job? = null

    init {
        load()
    }

    fun load() {
        if (request?.isActive == true) return
        mutableState.value = MerchantOrderState.Loading
        request = viewModelScope.launch {
            mutableState.value = try {
                MerchantOrderState.Ready(orders.merchant(planId, orderId))
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiException) {
                when {
                    e.code == "merchant_unresolved" ->
                        MerchantOrderState.Failed("Chưa xác định được menu của một số món.", canRetry = false)
                    e.status == 404 || e.status == 409 ->
                        MerchantOrderState.Failed("Đơn đã thay đổi. Mở lại đơn đã duyệt trong chat.", canRetry = false)
                    e.status == 403 ->
                        MerchantOrderState.Failed("Bạn không có quyền xem đơn này.", canRetry = false)
                    else -> unavailable()
                }
            } catch (_: Exception) {
                unavailable()
            }
        }
    }

    private fun unavailable() =
        MerchantOrderState.Failed("Chưa tải được đơn cho quầy.", canRetry = true)
}
