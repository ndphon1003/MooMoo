package app.moomoo.app.feature.groups

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.moomoo.app.ui.components.MooCard
import app.moomoo.app.ui.components.MooTopBar
import app.moomoo.shared.feature.groups.GroupRepository
import app.moomoo.shared.feature.groups.InvitationPreview

/**
 * GR-03 (#98): join a group by invite. Opened from an invite link the code is filled in and looked
 * up at once; from Home ("Nhập mã mời") the member types or pastes the code or the whole link.
 * The screen shows the group and who invited them before anything happens.
 */
@Composable
fun JoinGroupScreen(
    code: String,
    groups: GroupRepository,
    onBack: () -> Unit,
    onOpenGroup: (groupId: String) -> Unit,
    vm: JoinGroupViewModel = viewModel(key = "join-$code") { JoinGroupViewModel(groups, code) },
) {
    val state by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(state.joined) { state.joined?.let { onOpenGroup(it.groupId) } }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        MooTopBar("Tham gia nhóm", onBack = onBack)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).imePadding().navigationBarsPadding().padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            MooCard {
                Text("Nhập mã mời", style = MaterialTheme.typography.titleMedium)
                Text(
                    "Mã gồm 8 ký tự trong tin nhắn mời, hoặc dán cả link mời vào đây.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodyMedium,
                )
                OutlinedTextField(
                    value = state.input,
                    onValueChange = vm::onInput,
                    placeholder = { Text("Ví dụ: K7QM-2XPD") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { vm.lookUp() }),
                    modifier = Modifier.fillMaxWidth(),
                )
                if (state.preview == null) {
                    Button(onClick = vm::lookUp, enabled = state.canLookUp, modifier = Modifier.fillMaxWidth()) {
                        if (state.loading) {
                            CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                        } else {
                            Text("Xem nhóm")
                        }
                    }
                }
            }
            state.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            state.preview?.let { preview ->
                PreviewCard(preview, joining = state.joining, onJoin = vm::join, onOpen = { onOpenGroup(preview.group.id) })
            }
        }
    }
}

@Composable
private fun PreviewCard(
    preview: InvitationPreview,
    joining: Boolean,
    onJoin: () -> Unit,
    onOpen: () -> Unit,
) {
    val group = preview.group
    MooCard {
        Column(
            Modifier.fillMaxWidth().padding(vertical = 8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            StackedAvatars(group.members, fallbackName = group.name, fallbackSeed = group.id, size = 44)
            Text(group.name, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
            Text(
                "${group.memberCount} thành viên · ${preview.invitedBy.displayName} mời bạn",
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.bodyMedium,
            )
            if (preview.alreadyMember) {
                Text("Bạn đã ở trong nhóm này.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                OutlinedButton(onClick = onOpen, modifier = Modifier.fillMaxWidth()) { Text("Mở nhóm") }
            } else {
                Button(onClick = onJoin, enabled = !joining, modifier = Modifier.fillMaxWidth()) {
                    if (joining) {
                        CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                    } else {
                        Text("Tham gia nhóm")
                    }
                }
            }
        }
    }
}
