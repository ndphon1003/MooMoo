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
    /**
     * true: the API is in demo mode, show the demo account picker. false: the API has no demo accounts
     * (`/api/auth/demo-accounts` answered 404), show the phone + password form. null: not known yet.
     */
    val demoMode: Boolean? = null,
    val accounts: List<DemoAccount> = emptyList(),
    /** Demo mode: shown when the build has no demo password (see composeApp/build.gradle.kts). */
    val askPassword: Boolean = false,
    val password: String = "",
    /** Phone + password form (not demo mode). [registering] switches it to the sign-up form. */
    val registering: Boolean = false,
    val displayName: String = "",
    val phoneNumber: String = "",
    val memberPassword: String = "",
    /** The account being signed in, so its row shows progress and the others are disabled. */
    val signingInId: String? = null,
    val error: String? = null,
) {
    val signingIn: Boolean get() = signingInId != null
}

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
                    onSuccess = { accounts -> it.copy(loading = false, demoMode = true, accounts = accounts) },
                    onFailure = { e ->
                        if (e is ApiException && e.code == "not_found") {
                            it.copy(loading = false, demoMode = false)
                        } else {
                            it.copy(loading = false, error = connectionError(e))
                        }
                    },
                )
            }
        }
    }

    fun onPasswordChange(value: String) = _state.update { it.copy(password = value, error = null) }

    fun onPhoneChange(value: String) = _state.update { it.copy(phoneNumber = value, error = null) }

    fun onMemberPasswordChange(value: String) = _state.update { it.copy(memberPassword = value, error = null) }

    fun onDisplayNameChange(value: String) = _state.update { it.copy(displayName = value, error = null) }

    /** Switch between the sign-in and sign-up forms, keeping the phone number typed so far. */
    fun setRegistering(value: Boolean) = _state.update { it.copy(registering = value, memberPassword = "", error = null) }

    /** Not demo mode: create an account (the API gives it a wallet) and sign in as it. */
    fun register(onSignedIn: () -> Unit) {
        val s = _state.value
        val error =
            when {
                s.displayName.isBlank() -> "Nhập tên hiển thị."
                s.phoneNumber.isBlank() -> "Nhập số điện thoại."
                s.memberPassword.length !in 12..128 -> "Mật khẩu cần từ 12 đến 128 ký tự."
                else -> null
            }
        if (error != null) {
            _state.update { it.copy(error = error) }
            return
        }
        run(PHONE_FORM, onSignedIn, wrongPassword = "Không đăng ký được.") {
            auth.register(s.displayName, s.phoneNumber, s.memberPassword)
        }
    }

    /** Demo mode: sign in as [account] with the shared demo password. */
    fun signIn(
        account: DemoAccount,
        onSignedIn: () -> Unit,
    ) {
        val password = _state.value.password
        if (password.isEmpty()) {
            _state.update { it.copy(error = "Nhập mật khẩu demo trước.") }
            return
        }
        run(account.id, onSignedIn, wrongPassword = "Sai mật khẩu demo, hoặc tài khoản demo chưa được tạo (pnpm db:seed:demo).") {
            auth.signIn(account, password)
        }
    }

    /** Not demo mode: sign in with the member's own phone number and password. */
    fun signInWithPhone(onSignedIn: () -> Unit) {
        val s = _state.value
        if (s.phoneNumber.isBlank() || s.memberPassword.isEmpty()) {
            _state.update { it.copy(error = "Nhập số điện thoại và mật khẩu.") }
            return
        }
        run(PHONE_FORM, onSignedIn, wrongPassword = "Sai số điện thoại hoặc mật khẩu.") {
            auth.signIn(s.phoneNumber, s.memberPassword)
        }
    }

    private fun run(
        id: String,
        onSignedIn: () -> Unit,
        wrongPassword: String,
        block: suspend () -> Unit,
    ) {
        if (_state.value.signingIn) return
        _state.update { it.copy(signingInId = id, error = null) }
        viewModelScope.launch {
            val result = runCatchingApi { block() }
            val error =
                result.exceptionOrNull()?.let { e ->
                    when {
                        e is ApiException && e.isUnauthorized -> wrongPassword
                        e is ApiException && e.status == 409 -> "Số điện thoại này đã được đăng ký. Hãy đăng nhập."
                        e is ApiException && e.status == 400 -> "Số điện thoại không hợp lệ."
                        e is ApiException -> "Không đăng nhập được: ${e.message}"
                        else -> connectionError(e)
                    }
                }
            _state.update { it.copy(signingInId = null, error = error, memberPassword = if (error == null) "" else it.memberPassword) }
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

    private fun connectionError(e: Throwable): String =
        if (e is ApiException) {
            "Máy chủ báo lỗi: ${e.message}"
        } else {
            "Không kết nối được máy chủ. Kiểm tra API đang chạy rồi thử lại."
        }

    companion object {
        /** [LoginUiState.signingInId] while the phone + password form is being sent. */
        const val PHONE_FORM = "phone-form"
    }
}
