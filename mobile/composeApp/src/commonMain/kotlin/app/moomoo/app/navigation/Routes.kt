package app.moomoo.app.navigation

import kotlinx.serialization.Serializable

/**
 * Every full screen the app can navigate to (type-safe Navigation Compose).
 * Bottom sheets are not routes: a screen opens them itself (see PocScreen.isSheet).
 * IDs are the API's ids (strings) so a route can be opened from a deep link or a notification later.
 */
sealed interface Route {
    /** US-01: pick a demo account. */
    @Serializable data object Login : Route

    /** 01 Trang chủ. */
    @Serializable data object Home : Route

    /** US-02: the member's profile and wallet; change name and avatar. */
    @Serializable data object Profile : Route

    /** 02 Trang nhóm. */
    @Serializable data class Group(val groupId: String) : Route

    /** 03 Chat nhóm. */
    @Serializable data class GroupChat(val groupId: String) : Route

    /** 04 Thông tin nhóm. */
    @Serializable data class GroupInfo(val groupId: String) : Route

    /**
     * GR-03: join a group by invite code. From an invite link (`moomoo://join/K7QM2XPD`) [code] is
     * filled in; from Home ("Nhập mã mời") it is empty and the member types it.
     */
    @Serializable data class JoinGroup(val code: String = "") : Route

    /** 05–18 Plan with its two tabs, Chat and Hóa đơn. */
    @Serializable data class Plan(val planId: String, val tab: PlanTab = PlanTab.Chat) : Route

    /** 12 Cho quầy xem. */
    @Serializable data class MerchantOrder(val planId: String, val orderId: String, val planTitle: String) : Route

    /** 20 Công nợ of one group. */
    @Serializable data class Debts(val groupId: String) : Route

    /** A confirmed source bill opened from group debt. */
    @Serializable data class SourceBill(val groupId: String, val billId: String) : Route

    /** 22 Chuyển tiền thành công. */
    @Serializable data class TransferDone(val groupId: String, val paymentId: String) : Route

    /** For developers: the API status check and the list of all POC screens. */
    @Serializable data object DevTools : Route
}

@Serializable
enum class PlanTab { Chat, Bills }
