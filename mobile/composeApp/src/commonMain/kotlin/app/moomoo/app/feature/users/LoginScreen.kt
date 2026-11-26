package app.moomoo.app.feature.users

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.moomoo.app.ui.components.MemberAvatar
import app.moomoo.app.ui.components.MooCard
import app.moomoo.shared.feature.users.AuthRepository
import app.moomoo.shared.feature.users.DemoAccount

/**
 * US-01 (#23): sign in. When the API is in demo mode, choose a demo account (from
 * `GET /api/auth/demo-accounts`); otherwise type a phone number and password. Both sign in with
 * `POST /api/auth/login`. No design yet in POC v4 (Thảo to design).
 */
@Composable
fun LoginScreen(
    auth: AuthRepository,
    demoPassword: String,
    onSignedIn: () -> Unit,
    onDevTools: () -> Unit,
    vm: LoginViewModel = viewModel { LoginViewModel(auth, demoPassword) },
) {
    val state by vm.state.collectAsStateWithLifecycle()

    Column(
        Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).safeDrawingPadding().padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text("MooMoo", style = MaterialTheme.typography.headlineMedium, color = MaterialTheme.colorScheme.primary)
        if (state.demoMode == false) {
            Text("Trợ lý AI đặt món theo nhóm và chia bill. Đăng nhập bằng số điện thoại của bạn.")
            PhoneSignInForm(vm, onSignedIn)
        } else {
            Text("Trợ lý AI đặt món theo nhóm và chia bill. Chọn một tài khoản demo để bắt đầu.")
            DemoAccountPicker(vm, currentUserId = null, onSignedIn = onSignedIn)
        }
        TextButton(onClick = onDevTools) { Text("Công cụ cho dev (trạng thái máy chủ, danh sách màn)") }
    }
}

/**
 * The demo accounts, a password field when the build has no demo password, and errors.
 * Used by [LoginScreen] and [SwitchAccountSheet]. [currentUserId]'s row is marked and not tappable.
 */
@Composable
fun DemoAccountPicker(
    vm: LoginViewModel,
    currentUserId: String?,
    onSignedIn: () -> Unit,
) {
    val state by vm.state.collectAsStateWithLifecycle()

    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        if (state.askPassword) {
            OutlinedTextField(
                value = state.password,
                onValueChange = vm::onPasswordChange,
                label = { Text("Mật khẩu demo") },
                singleLine = true,
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                modifier = Modifier.fillMaxWidth(),
            )
        }
        MooCard {
            when {
                state.loading -> CircularProgressIndicator(Modifier.align(Alignment.CenterHorizontally))
                state.accounts.isEmpty() && state.error == null ->
                    Text("Chưa có tài khoản demo nào. Chạy pnpm db:seed:demo trên máy chủ.")
                else ->
                    state.accounts.forEach { account ->
                        val isCurrent = account.id == currentUserId
                        AccountRow(
                            account = account,
                            isCurrent = isCurrent,
                            signingIn = state.signingInId == account.id,
                            enabled = state.signingInId == null && !isCurrent,
                        ) { vm.signIn(account, onSignedIn) }
                    }
            }
        }
        state.error?.let { message ->
            Text(message, color = MaterialTheme.colorScheme.error)
            if (state.accounts.isEmpty()) {
                OutlinedButton(onClick = vm::loadAccounts) { Text("Thử lại") }
            }
        }
    }
}

/**
 * Ordinary sign-in when the API is not in demo mode: the member's own phone number and password.
 * "Đăng ký" turns it into the sign-up form (display name added).
 */
@Composable
private fun PhoneSignInForm(
    vm: LoginViewModel,
    onSignedIn: () -> Unit,
) {
    val state by vm.state.collectAsStateWithLifecycle()

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (state.registering) {
            OutlinedTextField(
                value = state.displayName,
                onValueChange = vm::onDisplayNameChange,
                label = { Text("Tên hiển thị") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
        }
        OutlinedTextField(
            value = state.phoneNumber,
            onValueChange = vm::onPhoneChange,
            label = { Text("Số điện thoại") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = state.memberPassword,
            onValueChange = vm::onMemberPasswordChange,
            label = { Text("Mật khẩu") },
            supportingText = if (state.registering) ({ Text("Từ 12 đến 128 ký tự") }) else null,
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            modifier = Modifier.fillMaxWidth(),
        )
        state.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        Button(
            onClick = { if (state.registering) vm.register(onSignedIn) else vm.signInWithPhone(onSignedIn) },
            enabled = !state.signingIn,
            modifier = Modifier.fillMaxWidth(),
        ) {
            if (state.signingIn) {
                CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
            } else {
                Text(if (state.registering) "Tạo tài khoản" else "Đăng nhập")
            }
        }
        TextButton(onClick = { vm.setRegistering(!state.registering) }, enabled = !state.signingIn) {
            Text(if (state.registering) "Đã có tài khoản? Đăng nhập" else "Chưa có tài khoản? Đăng ký")
        }
    }
}

@Composable
private fun AccountRow(
    account: DemoAccount,
    isCurrent: Boolean,
    signingIn: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    OutlinedButton(onClick = onClick, enabled = enabled, modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            MemberAvatar(account.displayName, avatarKey = account.avatarKey, seed = account.id, size = 28)
            Spacer(Modifier.width(12.dp))
            Text(account.displayName, Modifier.weight(1f))
            when {
                signingIn -> CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                isCurrent -> Text("Đang dùng", style = MaterialTheme.typography.labelMedium)
            }
        }
    }
}
