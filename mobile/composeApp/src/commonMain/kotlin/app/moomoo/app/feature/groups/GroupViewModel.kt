package app.moomoo.app.feature.groups

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.moomoo.shared.core.network.ApiException
import app.moomoo.shared.feature.groups.GroupDetail
import app.moomoo.shared.feature.groups.GroupRepository
import app.moomoo.shared.feature.groups.LeaveGroupResult
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class GroupUiState(
    val loading: Boolean = true,
    val group: GroupDetail? = null,
    val error: String? = null,
    /** The group is gone or the member left it: the screen offers only "back". */
    val notFound: Boolean = false,
    val savingAiConsent: Boolean = false,
    val consentError: String? = null,
    val leaving: Boolean = false,
    val left: Boolean = false,
    val leaveBalance: LeaveGroupResult? = null,
    val leaveError: String? = null,
)

/** GR-02 (#96): loads 02 Trang nhóm from `GET /api/groups/{id}`; [load] again to refresh. */
class GroupViewModel(
    private val groups: GroupRepository,
    private val groupId: String,
) : ViewModel() {
    private val _state = MutableStateFlow(GroupUiState())
    val state: StateFlow<GroupUiState> = _state.asStateFlow()

    init {
        load()
    }

    fun load() {
        // Keep the old page on screen while refreshing; only the first load shows a spinner.
        _state.update { it.copy(loading = true, error = null) }
        viewModelScope.launch {
            try {
                val group = groups.group(groupId)
                _state.update { GroupUiState(loading = false, group = group) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.update {
                    when {
                        e is ApiException && e.status == 404 ->
                            it.copy(loading = false, notFound = true, error = "Không tìm thấy nhóm, hoặc bạn không còn trong nhóm này.")
                        e is ApiException -> it.copy(loading = false, error = "Máy chủ báo lỗi: ${e.message}")
                        else -> it.copy(loading = false, error = "Không tải được nhóm. Kiểm tra kết nối rồi thử lại.")
                    }
                }
            }
        }
    }

    fun leave() {
        if (state.value.leaving || state.value.left) return
        _state.update { it.copy(leaving = true, leaveError = null, leaveBalance = null) }
        viewModelScope.launch {
            try {
                val result = groups.leave(groupId)
                _state.update {
                    if (result.left) it.copy(left = true)
                    else it.copy(leaveBalance = result)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                _state.update { it.copy(leaveError = "Chưa rời được nhóm. Hãy thử lại.") }
            } finally {
                _state.update { it.copy(leaving = false) }
            }
        }
    }

    fun dismissLeaveError() {
        _state.update { it.copy(leaveBalance = null, leaveError = null) }
    }

    fun setAiConsent(enabled: Boolean) {
        val snapshot = state.value
        if (snapshot.loading || snapshot.savingAiConsent || snapshot.group?.role != "OWNER") return
        _state.update { it.copy(savingAiConsent = true, consentError = null) }
        viewModelScope.launch {
            try {
                val saved = groups.setAiConsent(groupId, enabled)
                _state.update { it.copy(group = it.group?.copy(aiConsent = saved)) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                _state.update { it.copy(consentError = "Chưa lưu được quyền đọc chat. Thử lại nhé.") }
            } finally {
                _state.update { it.copy(savingAiConsent = false) }
            }
        }
    }
}
