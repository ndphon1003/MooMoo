package app.moomoo.app.feature.users

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.moomoo.shared.core.network.ApiException
import app.moomoo.shared.feature.users.AuthRepository
import app.moomoo.shared.feature.users.DemoAccount
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class LoginUiState(
    val loading: Boolean = true,
    val accounts: List<DemoAccount> = emptyList(),
    /** Shown when the build has no demo password (see composeApp/build.gradle.kts). */
    val askPassword: Boolean = false,
    val password: String = "",
    /** The account being signed in, so its row shows progress and the others are disabled. */
    val signingInId: String? = null,
    val error: String? = null,
)

class LoginViewModel(
    private val auth: AuthRepository,
    demoPassword: String,
) : ViewModel() {
    private val _state = MutableStateFlow(LoginUiState(askPassword = demoPassword.isBlank(), password = demoPassword))
    val state: StateFlow<LoginUiState> = _state.asStateFlow()

    init {
        loadAccounts()
    }

    fun loadAccounts() {
        _state.update { it.copy(loading = true, error = null) }
        viewModelScope.launch {
            val result = runCatchingApi { auth.demoAccounts() }
            _state.update {
                result.fold(
                    onSuccess = { accounts -> it.copy(loading = false, accounts = accounts) },
                    onFailure = { e -> it.copy(loading = false, error = loadError(e)) },
                )
            }
        }
    }

    fun onPasswordChange(value: String) = _state.update { it.copy(password = value, error = null) }

    fun signIn(
        account: DemoAccount,
        onSignedIn: () -> Unit,
    ) {
        val password = _state.value.password
        if (_state.value.signingInId != null) return
        if (password.isEmpty()) {
            _state.update { it.copy(error = "Nhập mật khẩu demo trước.") }
            return
        }
        _state.update { it.copy(signingInId = account.id, error = null) }
        viewModelScope.launch {
            val result = runCatchingApi { auth.signIn(account, password) }
            _state.update { it.copy(signingInId = null, error = result.exceptionOrNull()?.let(::signInError)) }
            if (result.isSuccess) onSignedIn()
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

    private fun loadError(e: Throwable): String =
        when {
            e is ApiException && e.code == "not_found" -> "Máy chủ chưa bật chế độ demo (DEMO_MODE=true)."
            e is ApiException -> "Máy chủ báo lỗi: ${e.message}"
            else -> "Không kết nối được máy chủ. Kiểm tra API đang chạy rồi thử lại."
        }

    private fun signInError(e: Throwable): String =
        when {
            e is ApiException && e.isUnauthorized -> "Sai mật khẩu demo, hoặc tài khoản demo chưa được tạo (pnpm db:seed:demo)."
            e is ApiException -> "Không đăng nhập được: ${e.message}"
            else -> "Không kết nối được máy chủ. Kiểm tra API đang chạy rồi thử lại."
        }
}
