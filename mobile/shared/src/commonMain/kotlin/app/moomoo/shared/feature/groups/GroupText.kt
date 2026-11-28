package app.moomoo.shared.feature.groups

import app.moomoo.shared.core.money.formatVnd
import kotlinx.datetime.DayOfWeek
import kotlinx.datetime.LocalDate
import kotlinx.datetime.TimeZone
import kotlinx.datetime.minus
import kotlinx.datetime.DatePeriod
import kotlinx.datetime.toLocalDateTime
import kotlin.time.Clock
import kotlin.time.Instant

/** The Vietnamese words the group screens (01 Trang chủ, 02 Trang nhóm) build from API data. */
object GroupText {
    /**
     * "11:25" today, "Hôm qua", "T3" / "CN" within the last week, otherwise "20/11".
     * Returns "" when [iso] cannot be read, so a bad timestamp never breaks a row.
     */
    fun shortTime(
        iso: String,
        now: Instant = Clock.System.now(),
        zone: TimeZone = TimeZone.currentSystemDefault(),
    ): String {
        val at = runCatching { Instant.parse(iso) }.getOrNull() ?: return ""
        val local = at.toLocalDateTime(zone)
        val today = now.toLocalDateTime(zone).date
        val day = local.date
        return when {
            day == today -> "${two(local.hour)}:${two(local.minute)}"
            day == today.minus(DatePeriod(days = 1)) -> "Hôm qua"
            day > today.minus(DatePeriod(days = 7)) && day < today -> weekday(day)
            else -> "${two(day.day)}/${two(day.month.ordinal + 1)}"
        }
    }

    private fun weekday(day: LocalDate) =
        when (day.dayOfWeek) {
            DayOfWeek.SUNDAY -> "CN"
            else -> "T${day.dayOfWeek.ordinal + 2}"
        }

    private fun two(n: Int) = n.toString().padStart(2, '0')

    fun chatTime(iso: String): String {
        val local = runCatching { Instant.parse(iso).toLocalDateTime(TimeZone.currentSystemDefault()) }.getOrNull()
            ?: return ""
        return "${two(local.hour)}:${two(local.minute)}"
    }

    fun chatDay(iso: String): String? {
        val zone = TimeZone.currentSystemDefault()
        val date = runCatching { Instant.parse(iso).toLocalDateTime(zone).date }.getOrNull() ?: return null
        val today = Clock.System.now().toLocalDateTime(zone).date
        return when (date) {
            today -> "Hôm nay"
            today.minus(DatePeriod(days = 1)) -> "Hôm qua"
            else -> "${two(date.day)}/${two(date.month.ordinal + 1)}/${date.year}"
        }
    }

    /** "Phôn: Ok để mình tạo plan"; a system notice has no sender. */
    fun lastMessage(message: LastMessage): String =
        if (message.senderName == null) message.content else "${message.senderName}: ${message.content}"

    /** The chip on a plan row. */
    fun stageLabel(plan: GroupPlan): String = if (plan.paidOff) "Đã xong" else stageLabel(plan.stage)

    /** A plans API stage in words, also used by "Việc cần làm" on 01 Trang chủ. */
    fun stageLabel(stage: String): String =
        when (stage) {
            "NO_MENU" -> "Chưa có menu"
            "ORDERING" -> "Đang gọi món"
            "ORDER_CONFIRMED" -> "Chờ hóa đơn"
            "BILL_ADDED" -> "Chờ chốt hóa đơn"
            "BILL_CONFIRMED" -> "Chờ thu tiền"
            else -> stage
        }

    /** One line of "Hoạt động gần đây". The signed-in member is "Bạn" / "bạn". */
    fun activity(
        item: GroupActivity,
        myMemberId: String,
    ): String {
        fun name(
            person: ActivityPerson?,
            first: Boolean,
        ) = when {
            person == null -> if (first) "Một thành viên" else "một thành viên"
            person.memberId == myMemberId -> if (first) "Bạn" else "bạn"
            else -> person.displayName
        }
        val actor = name(item.actor, first = true)
        val other = name(item.counterpart, first = false)
        val amount = item.amountVnd?.formatVnd()
        val plan = item.planTitle?.let { " · $it" } ?: ""
        return when (item.type) {
            "GROUP_CREATED" -> "$actor đã tạo nhóm"
            "MEMBER_JOINED" -> "$actor đã tham gia nhóm"
            "PLAN_CREATED" -> "$actor đã tạo plan ${item.planTitle ?: ""}".trimEnd()
            "BILL_CONFIRMED" -> "$actor đã chốt hóa đơn${amount?.let { " $it" } ?: ""}$plan"
            "PAYMENT" -> "$actor đã trả $other${amount?.let { " $it" } ?: ""}$plan"
            "REMINDER" -> "$actor đã nhắc $other trả tiền$plan"
            else -> "$actor đã cập nhật nhóm"
        }
    }
}
