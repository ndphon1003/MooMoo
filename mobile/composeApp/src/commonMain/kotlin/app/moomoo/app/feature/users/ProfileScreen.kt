package app.moomoo.app.feature.users

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.moomoo.app.ui.components.MemberAvatar
import app.moomoo.app.ui.components.MooCard
import app.moomoo.app.ui.components.MooTopBar
import app.moomoo.app.ui.components.SectionHeader
import app.moomoo.app.ui.theme.MooMooTheme
import app.moomoo.shared.core.money.formatVnd
import app.moomoo.shared.feature.users.Avatar
import app.moomoo.shared.feature.users.ProfileRepository

/**
 * US-02 (#90): the member's profile and MoMo wallet, and a simple form to change the display name
 * and the avatar letter. No design yet in POC v4; it follows the look of 04 Thông tin nhóm.
 */
@Composable
fun ProfileScreen(
    profiles: ProfileRepository,
    onBack: () -> Unit,
    onSignOut: () -> Unit,
    vm: ProfileViewModel = viewModel { ProfileViewModel(profiles) },
) {
    val state by vm.state.collectAsStateWithLifecycle()

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        MooTopBar("Hồ sơ của bạn", onBack = onBack)
        val profile = state.profile
        if (profile == null) {
            Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
                if (state.loading) {
                    CircularProgressIndicator()
                } else {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Text(state.error ?: "Không tải được hồ sơ.")
                        Button(onClick = vm::load) { Text("Thử lại") }
                    }
                }
            }
            return@Column
        }
        val previewName = state.name.ifBlank { profile.displayName }

        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
            // Header: the avatar as it will look after saving, then the saved name and phone number.
            Column(
                Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.primary).padding(bottom = 24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                MemberAvatar(
                    previewName,
                    avatarKey = state.letter?.let(Avatar::keyFor),
                    seed = profile.id,
                    size = 88,
                    modifier = Modifier.border(3.dp, Color.White, CircleShape),
                )
                Spacer(Modifier.height(4.dp))
                Text(profile.displayName, color = Color.White, style = MaterialTheme.typography.titleLarge)
                Text(profile.phoneNumber.asLocalPhone(), color = Color.White.copy(alpha = 0.85f))
            }

            Column(
                Modifier.padding(16.dp).navigationBarsPadding(),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                SectionHeader("Ví MoMo")
                WalletCard(state)

                SectionHeader("Sửa hồ sơ")
                MooCard {
                    OutlinedTextField(
                        value = state.name,
                        onValueChange = vm::onNameChange,
                        label = { Text("Tên hiển thị") },
                        supportingText = { Text("${state.name.trim().length}/${ProfileUiState.MAX_NAME}") },
                        singleLine = true,
                        isError = !state.nameValid,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Text("Ảnh đại diện", style = MaterialTheme.typography.labelLarge)
                    Text(
                        "Chọn một chữ cái, hoặc để theo chữ đầu của tên.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    LetterPicker(previewName, seed = profile.id, selected = state.letter, onSelect = vm::onLetterChange)
                    state.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                    if (state.saved) Text("Đã lưu tên và ảnh đại diện mới.", color = MooMooTheme.money.receive)
                    Button(onClick = vm::save, enabled = state.canSave, modifier = Modifier.fillMaxWidth()) {
                        Text(if (state.saving) "Đang lưu…" else "Lưu thay đổi")
                    }
                }

                OutlinedButton(onClick = onSignOut, modifier = Modifier.fillMaxWidth()) {
                    Text("Đăng xuất", color = MaterialTheme.colorScheme.error)
                }
            }
        }
    }
}

@Composable
private fun WalletCard(state: ProfileUiState) {
    val wallet = state.wallet ?: return
    MooCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Số dư", color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
            if (wallet.isSimulated) {
                Text(
                    "Ví mô phỏng",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.primary,
                    modifier =
                        Modifier
                            .clip(RoundedCornerShape(50))
                            .background(MaterialTheme.colorScheme.primaryContainer)
                            .padding(horizontal = 10.dp, vertical = 4.dp),
                )
            }
        }
        Text(
            wallet.balanceVnd.formatVnd(),
            style = MaterialTheme.typography.headlineMedium,
            fontWeight = FontWeight.Bold,
        )
        val note = if (wallet.isSimulated) " · tiền demo, không phải tiền thật" else ""
        Text(
            "Số ví ${wallet.phoneNumber.asLocalPhone()}$note",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/** "Theo tên" first, then A–Z. Each choice shows the avatar it gives, in the member's own color. */
@Composable
private fun LetterPicker(
    name: String,
    seed: String,
    selected: String?,
    onSelect: (String?) -> Unit,
) {
    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp), contentPadding = PaddingValues(vertical = 4.dp)) {
        item {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Choice(selected == null, onClick = { onSelect(null) }) { MemberAvatar(name, seed = seed, size = 40) }
                Text("Theo tên", style = MaterialTheme.typography.labelSmall)
            }
        }
        items(Avatar.choices) { letter ->
            Choice(selected == letter, onClick = { onSelect(letter) }) {
                MemberAvatar(name, avatarKey = Avatar.keyFor(letter), seed = seed, size = 40)
            }
        }
    }
}

@Composable
private fun Choice(
    selected: Boolean,
    onClick: () -> Unit,
    content: @Composable () -> Unit,
) {
    val ring = if (selected) MaterialTheme.colorScheme.primary else Color.Transparent
    Box(
        Modifier.size(50.dp).clip(CircleShape).border(3.dp, ring, CircleShape).clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { content() }
}

/** "+84901234567" -> "0901234567", the way people in Vietnam read their number. */
private fun String.asLocalPhone(): String = if (startsWith("+84")) "0" + removePrefix("+84") else this
