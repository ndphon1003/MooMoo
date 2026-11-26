package app.moomoo.app.feature.users

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import app.moomoo.shared.feature.users.AuthRepository

/**
 * US-01 (#88): switch between Phôn, Vũ, Thảo and Giám khảo without leaving the screen, so a judge can
 * play every member of the group. Tapping an account signs in as it right away.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SwitchAccountSheet(
    auth: AuthRepository,
    demoPassword: String,
    currentUserId: String?,
    onSwitched: () -> Unit,
    onSignOut: () -> Unit,
    onDismiss: () -> Unit,
) {
    // Its own key: the login screen's ViewModel may have been cleared already.
    val vm = viewModel(key = "switch-account") { LoginViewModel(auth, demoPassword) }

    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = MaterialTheme.colorScheme.surface) {
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("Đổi tài khoản", style = MaterialTheme.typography.titleLarge)
            DemoAccountPicker(vm, currentUserId = currentUserId, onSignedIn = onSwitched)
            TextButton(onClick = onSignOut) { Text("Đăng xuất") }
        }
    }
}
