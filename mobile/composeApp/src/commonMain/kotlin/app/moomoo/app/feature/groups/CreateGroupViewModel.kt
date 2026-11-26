package app.moomoo.app.feature.groups

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.moomoo.shared.core.network.ApiException
import app.moomoo.shared.feature.groups.CreatedGroup
import app.moomoo.shared.feature.groups.GroupRepository
import app.moomoo.shared.feature.users.AuthRepository
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** Someone the creator is adding. [name] is known for picked demo accounts; typed numbers show the number. */
data class Invitee(
    val phoneNumber: String,
    val name: String? = null,
    val avatarKey: String? = null,
    val userId: String? = null,
    /** Groups already shared with the creator (0 for a demo account never grouped with them). */
    val sharedGroups: Int = 0,
)

data class CreateGroupUiState(
    val name: String = "",
    val phoneInput: String = "",
    val members: List<Invitee> = emptyList(),
    /** People to add with one tap: those the member shares a group with, then (demo build) demo accounts. */
    val suggestions: List<Invitee> = emptyList(),
    val creating: Boolean = false,
    val error: String? = null,
    val created: CreatedGroup? = null,
) {
    val nameValid: Boolean get() = name.isNotBlank() && name.trim().length <= MAX_NAME
    val canCreate: Boolean get() = nameValid && !creating && created == null
    val pickable: List<Invitee> get() = suggestions.filter { s -> members.none { it.phoneNumber == s.phoneNumber } }

    companion object {
        const val MAX_NAME = 100
        const val MAX_MEMBERS = 49
    }
}

/**
 * GR-01 (#94): the "Tạo nhóm" sheet on 01 Trang chủ. The member types a name and adds people by
 * phone number (or, in the demo build, taps a demo account). The API makes the creator the owner.
 */
class CreateGroupViewModel(
    private val groups: GroupRepository,
    private val auth: AuthRepository,
    private val myUserId: String?,
    private val myPhone: String?,
    demo: Boolean,
) : ViewModel() {
    private val _state = MutableStateFlow(CreateGroupUiState())
    val state: StateFlow<CreateGroupUiState> = _state.asStateFlow()

    init {
        loadSuggestions(demo)
    }

    private fun loadSuggestions(demo: Boolean) {
        viewModelScope.launch {
            // Suggestions are a shortcut: if they fail to load, typing a number still works.
            val known =
                runCatchingApi { groups.knownPeople() }.getOrNull().orEmpty().map {
                    Invitee(it.phoneNumber, it.displayName, it.avatarKey, it.userId, it.sharedGroups)
                }
            val demoAccounts =
                if (demo) {
                    runCatchingApi { auth.demoAccounts() }.getOrNull().orEmpty().map {
                        Invitee(it.phoneNumber, it.displayName, it.avatarKey, it.id)
                    }
                } else {
                    emptyList()
                }
            val suggestions =
                (known + demoAccounts)
                    .filter { it.userId != myUserId }
                    .distinctBy { it.phoneNumber }
            _state.update { it.copy(suggestions = suggestions) }
        }
    }

    fun onNameChange(value: String) = _state.update { it.copy(name = value, error = null) }

    fun onPhoneChange(value: String) = _state.update { it.copy(phoneInput = value, error = null) }

    /** Add the typed number. Same rules as the API: 0912345678 or +84912345678. */
    fun addPhone() {
        val phone = normalizePhone(_state.value.phoneInput)
        if (phone == null) {
            _state.update { it.copy(error = "Số điện thoại chưa đúng. Ví dụ: 0912345678.") }
            return
        }
        val suggestion = _state.value.suggestions.firstOrNull { it.phoneNumber == phone }
        add(suggestion ?: Invitee(phone))
        _state.update { if (it.error == null) it.copy(phoneInput = "") else it }
    }

    fun add(invitee: Invitee) {
        val s = _state.value
        when {
            invitee.phoneNumber == myPhone || invitee.userId == myUserId ->
                _state.update { it.copy(error = "Bạn tự động là thành viên đầu tiên của nhóm.") }
            s.members.any { it.phoneNumber == invitee.phoneNumber } -> Unit
            s.members.size >= CreateGroupUiState.MAX_MEMBERS ->
                _state.update { it.copy(error = "Nhóm mới có tối đa ${CreateGroupUiState.MAX_MEMBERS + 1} người.") }
            else -> _state.update { it.copy(members = it.members + invitee, error = null) }
        }
    }

    fun remove(invitee: Invitee) = _state.update { s -> s.copy(members = s.members.filterNot { it.phoneNumber == invitee.phoneNumber }, error = null) }

    fun create() {
        val s = _state.value
        if (!s.nameValid) {
            _state.update { it.copy(error = "Tên nhóm cần từ 1 đến ${CreateGroupUiState.MAX_NAME} ký tự.") }
            return
        }
        if (!s.canCreate) return
        _state.update { it.copy(creating = true, error = null) }
        viewModelScope.launch {
            val result = runCatchingApi { groups.create(s.name, s.members.map { it.phoneNumber }) }
            _state.update { st ->
                result.fold(
                    onSuccess = { st.copy(creating = false, created = it) },
                    onFailure = { e -> st.copy(creating = false, error = message(e)) },
                )
            }
        }
    }

    private suspend fun <T> runCatchingApi(block: suspend () -> T): Result<T> =
        try {
            Result.success(block())
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Result.failure(e)
        }

    private fun message(e: Throwable): String =
        when {
            e is ApiException && e.code == "member_not_found" -> {
                // "No MooMoo account for +84933333333, +84944444444"
                val phones = e.message.substringAfter(" for ", "").split(", ").filter { it.isNotBlank() }
                "Chưa có tài khoản MooMoo: ${phones.joinToString { it.asLocalPhone() }}. Bỏ số đó rồi thử lại."
            }
            e is ApiException && e.status == 400 -> "Thông tin nhóm chưa hợp lệ: ${e.message}"
            e is ApiException -> "Máy chủ báo lỗi: ${e.message}"
            else -> "Không kết nối được máy chủ. Kiểm tra API đang chạy rồi thử lại."
        }
}

/** "0912345678" -> "+84912345678"; an international number stays; anything else -> null. */
internal fun normalizePhone(value: String): String? {
    val trimmed = value.trim().replace(" ", "").replace(".", "")
    val phone = if (Regex("^0[0-9]{9}$").matches(trimmed)) "+84" + trimmed.drop(1) else trimmed
    return phone.takeIf { Regex("^[+][1-9][0-9]{7,14}$").matches(it) }
}

/** "+84901234567" -> "0901234567", the way people in Vietnam read their number. */
internal fun String.asLocalPhone(): String = if (startsWith("+84")) "0" + removePrefix("+84") else this
