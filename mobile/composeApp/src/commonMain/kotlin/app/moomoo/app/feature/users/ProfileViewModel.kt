package app.moomoo.app.feature.users

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.moomoo.shared.core.network.ApiException
import app.moomoo.shared.feature.users.ProfileRepository
import app.moomoo.shared.feature.users.UserProfile
import app.moomoo.shared.feature.users.Wallet
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class ProfileUiState(
    val loading: Boolean = true,
    val profile: UserProfile? = null,
    val wallet: Wallet? = null,
    /** The edit form. [letter] null: the avatar follows the first letter of the name. */
    val name: String = "",
    val letter: String? = null,
    val saving: Boolean = false,
    val saved: Boolean = false,
    val error: String? = null,
) {
    val changed: Boolean
        get() = profile != null && (name.trim() != profile.displayName || letter != profile.chosenLetter)

    val nameValid: Boolean get() = name.isNotBlank() && name.trim().length <= MAX_NAME

    val canSave: Boolean get() = changed && nameValid && !saving

    companion object {
        const val MAX_NAME = 100
    }
}

/** US-02 (#90): shows the member's profile and wallet, and saves a new name or avatar letter. */
class ProfileViewModel(
    private val profiles: ProfileRepository,
) : ViewModel() {
    private val _state = MutableStateFlow(ProfileUiState())
    val state: StateFlow<ProfileUiState> = _state.asStateFlow()

    init {
        load()
    }

    fun load() {
        _state.update { it.copy(loading = true, error = null) }
        viewModelScope.launch {
            val result =
                runCatchingApi {
                    coroutineScope {
                        val wallet = async { profiles.wallet() }
                        profiles.refresh() to wallet.await()
                    }
                }
            _state.update { s ->
                result.fold(
                    onSuccess = { (profile, wallet) ->
                        s.copy(
                            loading = false,
                            profile = profile,
                            wallet = wallet,
                            name = profile.displayName,
                            letter = profile.chosenLetter,
                        )
                    },
                    onFailure = { e -> s.copy(loading = false, error = message(e)) },
                )
            }
        }
    }

    fun onNameChange(value: String) = _state.update { it.copy(name = value, saved = false, error = null) }

    /** null: use the first letter of the name. */
    fun onLetterChange(value: String?) = _state.update { it.copy(letter = value, saved = false, error = null) }

    fun save() {
        val s = _state.value
        if (!s.nameValid) {
            _state.update { it.copy(error = "Tên hiển thị cần từ 1 đến ${ProfileUiState.MAX_NAME} ký tự.") }
            return
        }
        if (!s.canSave) return
        _state.update { it.copy(saving = true, error = null, saved = false) }
        viewModelScope.launch {
            val result = runCatchingApi { profiles.update(s.name, s.letter) }
            _state.update { st ->
                result.fold(
                    onSuccess = { p ->
                        st.copy(saving = false, saved = true, profile = p, name = p.displayName, letter = p.chosenLetter)
                    },
                    onFailure = { e -> st.copy(saving = false, error = message(e)) },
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
            e is ApiException && e.status == 400 -> "Tên không hợp lệ (1–${ProfileUiState.MAX_NAME} ký tự)."
            e is ApiException -> "Máy chủ báo lỗi: ${e.message}"
            else -> "Không kết nối được máy chủ. Kiểm tra API đang chạy rồi thử lại."
        }
}
