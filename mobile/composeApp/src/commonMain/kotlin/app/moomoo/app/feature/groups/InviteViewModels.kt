package app.moomoo.app.feature.groups

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.moomoo.shared.core.network.ApiException
import app.moomoo.shared.feature.groups.GroupInvite
import app.moomoo.shared.feature.groups.GroupRepository
import app.moomoo.shared.feature.groups.InvitationPreview
import app.moomoo.shared.feature.groups.InviteCode
import app.moomoo.shared.feature.groups.JoinResult
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class InviteUiState(
    val creating: Boolean = false,
    val invite: GroupInvite? = null,
    val error: String? = null,
)

/**
 * GR-03 (#98): "Sao chép link mời" on 04 Thông tin nhóm. Makes a new invite; the screen copies
 * [shareText] and shows the code. Each tap makes a new code (the server keeps only its hash).
 */
class InviteViewModel(
    private val groups: GroupRepository,
    private val groupId: String,
) : ViewModel() {
    private val _state = MutableStateFlow(InviteUiState())
    val state: StateFlow<InviteUiState> = _state.asStateFlow()

    fun create() {
        if (_state.value.creating) return
        _state.update { it.copy(creating = true, error = null) }
        viewModelScope.launch {
            try {
                val invite = groups.createInvite(groupId)
                _state.update { InviteUiState(invite = invite) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.update { it.copy(creating = false, error = inviteError(e)) }
            }
        }
    }

    fun dismiss() = _state.update { InviteUiState() }

    companion object {
        /** What gets copied: works pasted into Zalo/Messenger (the link) or typed by hand (the code). */
        fun shareText(invite: GroupInvite) =
            "Vào nhóm \"${invite.groupName}\" trên MooMoo: ${invite.url}\nHoặc mở app, chọn \"Nhập mã mời\" và nhập mã ${invite.code}"
    }
}

data class JoinUiState(
    val input: String = "",
    val loading: Boolean = false,
    val preview: InvitationPreview? = null,
    val joining: Boolean = false,
    val joined: JoinResult? = null,
    val error: String? = null,
) {
    val code: String? get() = InviteCode.find(input)
    val canLookUp: Boolean get() = code != null && !loading && !joining
}

/**
 * GR-03 (#98): the join screen. Opened from a link ([initialCode]) it looks the code up at once;
 * from Home the member types or pastes a code first. "Tham gia nhóm" joins and the screen moves
 * on to the group.
 */
class JoinGroupViewModel(
    private val groups: GroupRepository,
    initialCode: String,
) : ViewModel() {
    private val _state = MutableStateFlow(JoinUiState(input = InviteCode.find(initialCode)?.let(InviteCode::format) ?: initialCode))
    val state: StateFlow<JoinUiState> = _state.asStateFlow()

    init {
        if (_state.value.code != null) lookUp()
    }

    fun onInput(text: String) = _state.update { it.copy(input = text, error = null, preview = null) }

    fun lookUp() {
        val code = _state.value.code
        if (code == null) {
            _state.update { it.copy(error = "Mã mời gồm 8 ký tự, ví dụ K7QM-2XPD.") }
            return
        }
        _state.update { it.copy(input = InviteCode.format(code), loading = true, error = null, preview = null) }
        viewModelScope.launch {
            try {
                val preview = groups.invitation(code)
                _state.update { it.copy(loading = false, preview = preview) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.update { it.copy(loading = false, error = inviteError(e)) }
            }
        }
    }

    fun join() {
        val preview = _state.value.preview ?: return
        if (_state.value.joining) return
        _state.update { it.copy(joining = true, error = null) }
        viewModelScope.launch {
            try {
                val result = groups.join(preview.code)
                _state.update { it.copy(joining = false, joined = result) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.update { it.copy(joining = false, error = inviteError(e)) }
            }
        }
    }
}

internal fun inviteError(e: Exception): String =
    when {
        e is ApiException && e.code == "invitation_not_found" -> "Không tìm thấy mã mời này. Kiểm tra lại mã hoặc xin link mới."
        e is ApiException && e.code == "invitation_expired" -> "Link mời đã hết hạn. Hãy xin người mời gửi link mới."
        e is ApiException && e.code == "group_full" -> "Nhóm đã đủ 50 thành viên."
        e is ApiException && e.code == "group_not_found" -> "Không tìm thấy nhóm, hoặc bạn không còn trong nhóm này."
        e is ApiException -> "Máy chủ báo lỗi: ${e.message}"
        else -> "Không kết nối được máy chủ. Kiểm tra kết nối rồi thử lại."
    }
