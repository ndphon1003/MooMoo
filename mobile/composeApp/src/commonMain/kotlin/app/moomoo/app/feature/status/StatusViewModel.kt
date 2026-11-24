package app.moomoo.app.feature.status

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.moomoo.shared.feature.status.ServerStatus
import app.moomoo.shared.feature.status.ServerStatusRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

class StatusViewModel(private val repository: ServerStatusRepository) : ViewModel() {
    private val _status = MutableStateFlow<ServerStatus>(ServerStatus.Checking)
    val status: StateFlow<ServerStatus> = _status.asStateFlow()

    init {
        refresh()
    }

    fun refresh() {
        viewModelScope.launch {
            repository.status().collect { _status.value = it }
        }
    }
}
