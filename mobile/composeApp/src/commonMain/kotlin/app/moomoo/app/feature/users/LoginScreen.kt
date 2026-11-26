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
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.moomoo.app.ui.components.LetterAvatar
import app.moomoo.app.ui.components.MooCard
import app.moomoo.shared.feature.users.AuthRepository
import app.moomoo.shared.feature.users.DemoAccount

/**
 * US-01 (#23): choose a demo account. No design yet in POC v4 (Thảo to design); this is the minimum
 * so the rest of the app has a signed-in member.
 */
@Composable
fun LoginScreen(
    auth: AuthRepository,
    onSignedIn: () -> Unit,
    onDevTools: () -> Unit,
) {
    Column(
        Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).safeDrawingPadding().padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text("MooMoo", style = MaterialTheme.typography.headlineMedium, color = MaterialTheme.colorScheme.primary)
        Text("Trợ lý AI đặt món theo nhóm và chia bill. Chọn một tài khoản demo để bắt đầu.")
        MooCard {
            auth.demoAccounts().forEach { account ->
                AccountRow(account) {
                    auth.signIn(account)
                    onSignedIn()
                }
            }
        }
        TextButton(onClick = onDevTools) { Text("Công cụ cho dev (trạng thái máy chủ, danh sách màn)") }
    }
}

@Composable
private fun AccountRow(
    account: DemoAccount,
    onClick: () -> Unit,
) {
    OutlinedButton(onClick = onClick, modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            LetterAvatar(account.displayName, size = 28)
            Spacer(Modifier.width(12.dp))
            Text(account.displayName)
        }
    }
}
