package app.moomoo.app.feature.groups

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.moomoo.app.ui.components.MemberAvatar
import app.moomoo.shared.feature.groups.CreatedGroup
import app.moomoo.shared.feature.groups.GroupRepository
import app.moomoo.shared.feature.users.AuthRepository

/**
 * GR-01 (#94): sheet opened from "+ Tạo nhóm" on 01 Trang chủ. POC v4 has no design for it yet,
 * so it follows the other sheets: a title, the form, one main button at the bottom.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun CreateGroupSheet(
    groups: GroupRepository,
    auth: AuthRepository,
    myUserId: String?,
    myPhone: String?,
    myName: String,
    demo: Boolean,
    /** Changes every time the sheet opens, so each open starts with an empty form. */
    formId: Int,
    onCreated: (CreatedGroup) -> Unit,
    onDismiss: () -> Unit,
) {
    val vm = viewModel(key = "create-group-$myUserId-$formId") { CreateGroupViewModel(groups, auth, myUserId, myPhone, demo) }
    val state by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(state.created) { state.created?.let(onCreated) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = MaterialTheme.colorScheme.surface,
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp)
                .padding(bottom = 32.dp)
                .imePadding(),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("Tạo nhóm", style = MaterialTheme.typography.titleLarge)
            OutlinedTextField(
                value = state.name,
                onValueChange = vm::onNameChange,
                label = { Text("Tên nhóm") },
                placeholder = { Text("Ví dụ: Hội ăn trưa") },
                supportingText = { Text("${state.name.trim().length}/${CreateGroupUiState.MAX_NAME}") },
                singleLine = true,
                isError = state.name.trim().length > CreateGroupUiState.MAX_NAME,
                modifier = Modifier.fillMaxWidth(),
            )

            Text("Thành viên · ${state.members.size + 1}", style = MaterialTheme.typography.labelLarge)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                MemberChip(myName, label = "$myName (bạn)", avatarKey = null, seed = myUserId ?: myName)
                state.members.forEach { m ->
                    val shown = m.name ?: m.phoneNumber.asLocalPhone()
                    MemberChip(m.name ?: "#", label = shown, avatarKey = m.avatarKey, seed = m.userId ?: m.phoneNumber, onRemove = { vm.remove(m) })
                }
            }

            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = state.phoneInput,
                    onValueChange = vm::onPhoneChange,
                    label = { Text("Thêm bằng số điện thoại") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { vm.addPhone() }),
                    modifier = Modifier.weight(1f),
                )
                FilledTonalButton(onClick = vm::addPhone, enabled = state.phoneInput.isNotBlank()) { Text("Thêm") }
            }

            if (state.pickable.isNotEmpty()) {
                Text(
                    "Người quen · từng ở chung nhóm với bạn",
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    state.pickable.forEach { s ->
                        MemberChip(
                            s.name.orEmpty(),
                            label = "+ ${s.name}" + if (s.sharedGroups > 1) " · ${s.sharedGroups} nhóm" else "",
                            avatarKey = s.avatarKey,
                            seed = s.userId ?: s.phoneNumber,
                            onClick = { vm.add(s) },
                        )
                    }
                }
            }

            state.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            Button(onClick = vm::create, enabled = state.canCreate, modifier = Modifier.fillMaxWidth()) {
                Text(if (state.creating) "Đang tạo…" else "Tạo nhóm")
            }
        }
    }
}

/** A member pill: avatar and name; [onRemove] adds an ×, [onClick] makes the whole pill tappable. */
@Composable
private fun MemberChip(
    name: String,
    label: String,
    avatarKey: String?,
    seed: String,
    onRemove: (() -> Unit)? = null,
    onClick: (() -> Unit)? = null,
) {
    Row(
        Modifier
            .clip(RoundedCornerShape(50))
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .let { if (onClick != null) it.clickable(onClick = onClick) else it }
            .padding(start = 4.dp, end = if (onRemove != null) 4.dp else 12.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        MemberAvatar(name, avatarKey = avatarKey, seed = seed, size = 28)
        Text(label, style = MaterialTheme.typography.bodyMedium)
        if (onRemove != null) {
            Text(
                "×",
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.clip(RoundedCornerShape(50)).clickable(onClick = onRemove).padding(horizontal = 8.dp),
            )
        }
    }
}
