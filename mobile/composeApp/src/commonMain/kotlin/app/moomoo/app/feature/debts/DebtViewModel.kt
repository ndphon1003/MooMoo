package app.moomoo.app.feature.debts

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.moomoo.shared.feature.debts.DebtDetails
import app.moomoo.shared.feature.debts.DebtRepository
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class DebtListState(val loading: Boolean = true, val selectedPlan: String? = null, val details: DebtDetails? = null, val error: Boolean = false)

class DebtViewModel(private val repository: DebtRepository, private val groupId: String) : ViewModel() {
    private val _state = MutableStateFlow(DebtListState())
    val state = _state.asStateFlow()
    private var job: Job? = null
    init { load(null) }

    fun load(planId: String? = state.value.selectedPlan) {
        job?.cancel()
        _state.update { it.copy(loading = true, selectedPlan = planId, details = null, error = false) }
        job = viewModelScope.launch {
            try {
                val result = repository.details(groupId, planId)
                _state.update { it.copy(loading = false, details = result) }
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { _state.update { it.copy(loading = false, error = true) } }
        }
    }
}
