package app.moomoo.app.feature.debts

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.moomoo.app.feature.payments.newIdempotencyKey
import app.moomoo.app.feature.payments.paymentError
import app.moomoo.shared.feature.debts.DebtDetails
import app.moomoo.shared.feature.debts.DebtPair
import app.moomoo.shared.feature.debts.DebtRepository
import app.moomoo.shared.feature.debts.PaymentRepository
import app.moomoo.shared.feature.debts.PaymentResult
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class DebtListState(
    val loading: Boolean = true,
    val selectedPlan: String? = null,
    /** DB-03: only pairs where this member pays or receives. */
    val selectedMember: String? = null,
    val details: DebtDetails? = null,
    val error: Boolean = false,
    /** Payer whose "Đã nhận" is being sent, or the confirmation being undone. */
    val acting: String? = null,
    /** The latest "Đã nhận" in this visit, so the receiver can undo it (PM-04). */
    val confirmed: PaymentResult? = null,
    val actionError: String? = null,
)

class DebtViewModel(
    private val repository: DebtRepository,
    private val groupId: String,
    private val payments: PaymentRepository? = null,
) : ViewModel() {
    private val _state = MutableStateFlow(DebtListState())
    val state = _state.asStateFlow()
    private var job: Job? = null
    /** One key per payer until the server answers, so a second tap never settles twice. */
    private val keys = mutableMapOf<String, String>()
    init { load(null) }

    fun load(planId: String? = state.value.selectedPlan, memberId: String? = state.value.selectedMember) {
        job?.cancel()
        _state.update { it.copy(loading = true, selectedPlan = planId, selectedMember = memberId, details = null, error = false) }
        job = viewModelScope.launch {
            try {
                val result = repository.details(groupId, planId, memberId)
                _state.update { it.copy(loading = false, details = result) }
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { _state.update { it.copy(loading = false, error = true) } }
        }
    }

    fun confirmReceived(debt: DebtPair) {
        val payments = payments ?: return
        if (state.value.acting != null) return
        val payer = debt.payer.memberId
        val key = keys.getOrPut(payer) { newIdempotencyKey() }
        act(payer) {
            val result = payments.confirmReceived(groupId, payer, key)
            keys.remove(payer)
            _state.update { it.copy(confirmed = result) }
        }
    }

    fun undo() {
        val payments = payments ?: return
        val confirmed = state.value.confirmed ?: return
        if (state.value.acting != null || confirmed.reversed) return
        act(confirmed.id) {
            val result = payments.undoReceived(groupId, confirmed.id)
            _state.update { it.copy(confirmed = result) }
        }
    }

    private fun act(target: String, action: suspend () -> Unit) {
        _state.update { it.copy(acting = target, actionError = null) }
        viewModelScope.launch {
            try {
                action()
                load()
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { _state.update { it.copy(actionError = paymentError(e)) } }
            finally { _state.update { it.copy(acting = null) } }
        }
    }
}
