package app.moomoo.app.feature.dashboard

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import app.moomoo.app.feature.groups.GroupsSection
import app.moomoo.app.navigation.PocScreen
import app.moomoo.app.ui.components.MemberAvatar
import app.moomoo.app.ui.components.MooTopBar
import app.moomoo.app.ui.components.PlaceholderBody
import app.moomoo.app.ui.components.PlaceholderLink
import app.moomoo.shared.feature.groups.GroupSummary

/** 01 Trang chủ (DS-01, DS-02): totals to receive/pay, to-do list, the member's groups (GR-01: + Tạo nhóm). */
@Composable
fun HomeScreen(
    memberName: String,
    /** The signed-in member's id and chosen avatar (US-02); tapping the avatar opens the profile. */
    memberId: String,
    memberAvatarKey: String?,
    onOpenProfile: () -> Unit,
    /** The member's groups (null while loading) and why they could not load. */
    groups: List<GroupSummary>?,
    groupsError: String?,
    onCreateGroup: () -> Unit,
    onJoinGroup: () -> Unit,
    onOpenGroup: (groupId: String) -> Unit,
    onDevTools: () -> Unit,
    /** Demo sessions get "Đổi tài khoản" (opens the switch sheet); real members only "Đăng xuất". */
    canSwitchAccount: Boolean,
    onSwitchAccount: () -> Unit,
    onSignOut: () -> Unit,
) {
    Column(Modifier.fillMaxSize()) {
        MooTopBar("Chia bill nhóm", subtitle = "Xin chào, $memberName") {
            MemberAvatar(
                memberName,
                avatarKey = memberAvatarKey,
                seed = memberId,
                size = 40,
                modifier = Modifier.border(2.dp, Color.White, CircleShape).clickable(onClick = onOpenProfile),
            )
            if (canSwitchAccount) {
                TextButton(onClick = onSwitchAccount) { Text("Đổi tài khoản", color = Color.White) }
            } else {
                TextButton(onClick = onSignOut) { Text("Đăng xuất", color = Color.White) }
            }
        }
        PlaceholderBody(
            screens = listOf(PocScreen.Home),
            links = listOf(PlaceholderLink("Công cụ cho dev") { onDevTools() }),
        ) {
            GroupsSection(groups, groupsError, onCreate = onCreateGroup, onJoin = onJoinGroup, onOpen = onOpenGroup)
        }
    }
}
