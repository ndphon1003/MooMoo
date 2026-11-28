package app.moomoo.app.feature.plans

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.moomoo.shared.feature.plans.CreatePlanRequest
import app.moomoo.shared.feature.plans.PlanRepository
import kotlin.uuid.Uuid
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CreatePlanSheet(
    groupId: String,
    plans: PlanRepository,
    onDismiss: () -> Unit,
    onCreated: (String) -> Unit,
) {
    var title by rememberSaveable { mutableStateOf("") }
    var openingMessage by rememberSaveable { mutableStateOf("") }
    var requestId by rememberSaveable { mutableStateOf(Uuid.random().toString()) }
    var submitting by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    ModalBottomSheet(onDismissRequest = { if (!submitting) onDismiss() }) {
        Column(
            Modifier.fillMaxWidth().imePadding().padding(start = 20.dp, end = 20.dp, bottom = 20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("Tạo plan", style = MaterialTheme.typography.titleLarge)
            OutlinedTextField(
                value = title,
                onValueChange = {
                    if (it.length <= 100) {
                        title = it
                        requestId = Uuid.random().toString()
                        error = false
                    }
                },
                label = { Text("Tên plan") },
                placeholder = { Text("Ví dụ: Ăn trưa thứ Sáu") },
                enabled = !submitting,
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = openingMessage,
                onValueChange = {
                    if (it.length <= 2000) {
                        openingMessage = it
                        requestId = Uuid.random().toString()
                        error = false
                    }
                },
                label = { Text("Tin nhắn mở đầu (tùy chọn)") },
                enabled = !submitting,
                maxLines = 4,
                modifier = Modifier.fillMaxWidth(),
            )
            if (error) Text("Chưa tạo được plan. Thử lại nhé.", color = MaterialTheme.colorScheme.error)
            Button(
                onClick = {
                    if (!submitting) {
                        submitting = true
                        error = false
                        scope.launch {
                            try {
                                val request = CreatePlanRequest(title.trim(), openingMessage.trim().ifEmpty { null }, requestId)
                                onCreated(plans.create(groupId, request).id)
                            } catch (e: CancellationException) {
                                throw e
                            } catch (_: Exception) {
                                error = true
                            } finally {
                                submitting = false
                            }
                        }
                    }
                },
                enabled = title.isNotBlank() && !submitting,
                modifier = Modifier.fillMaxWidth(),
            ) { Text(if (submitting) "Đang tạo…" else "Tạo plan") }
        }
    }
}
