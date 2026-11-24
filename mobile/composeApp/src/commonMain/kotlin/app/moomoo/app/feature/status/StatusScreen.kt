package app.moomoo.app.feature.status

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.moomoo.shared.core.money.formatVnd
import app.moomoo.shared.feature.status.ServerStatus
import app.moomoo.shared.feature.status.ServerStatusRepository

/** First screen: shows whether the API, database and AI are reachable. */
@Composable
fun StatusScreen(
    repository: ServerStatusRepository,
    apiBaseUrl: String,
) {
    val vm = viewModel { StatusViewModel(repository) }
    val status by vm.status.collectAsStateWithLifecycle()

    Column(Modifier.padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("MooMoo", style = MaterialTheme.typography.headlineLarge)
        Text("Trợ lý AI đặt món theo nhóm và chia bill")
        Text("Ví dụ: ${278_000L.formatVnd()}", style = MaterialTheme.typography.bodySmall)
        when (val s = status) {
            ServerStatus.Checking -> CircularProgressIndicator()
            is ServerStatus.Online ->
                Text(
                    "Máy chủ đang chạy · database: ${if (s.health.database) "có" else "chưa"} · " +
                        "AI: ${s.health.ai ?: "?"}",
                )
            is ServerStatus.Offline -> Text("Không kết nối được máy chủ: ${s.reason}")
        }
        Button(onClick = vm::refresh) { Text("Kiểm tra lại") }
        Text("API: $apiBaseUrl", style = MaterialTheme.typography.bodySmall)
    }
}
