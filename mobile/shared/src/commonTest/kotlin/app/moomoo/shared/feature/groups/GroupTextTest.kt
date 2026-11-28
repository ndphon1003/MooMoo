package app.moomoo.shared.feature.groups

import kotlinx.datetime.TimeZone
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.time.Instant

class GroupTextTest {
    private val hcm = TimeZone.of("Asia/Ho_Chi_Minh")

    // Thursday 26/11/2026, 23:00 in Hồ Chí Minh.
    private val now = Instant.parse("2026-11-26T16:00:00Z")

    @Test
    fun shortTimeIsClockTodayThenYesterdayThenWeekdayThenDate() {
        assertEquals("11:25", GroupText.shortTime("2026-11-26T04:25:00.000Z", now, hcm))
        // The day is the local one: 17:05 UTC on the 25th is already the 26th in UTC+7.
        assertEquals("00:05", GroupText.shortTime("2026-11-25T17:05:00Z", now, hcm))
        assertEquals("Hôm qua", GroupText.shortTime("2026-11-25T16:59:00Z", now, hcm))
        assertEquals("T3", GroupText.shortTime("2026-11-24T03:00:00Z", now, hcm))
        assertEquals("CN", GroupText.shortTime("2026-11-22T03:00:00Z", now, hcm))
        assertEquals("19/11", GroupText.shortTime("2026-11-19T03:00:00Z", now, hcm))
        assertEquals("", GroupText.shortTime("not a time", now, hcm))
    }

    @Test
    fun stageLabelsMatchTheDesign() {
        fun plan(
            stage: String,
            paidOff: Boolean = false,
        ) = GroupPlan("p", "Bánh mì", "ACTIVE", stage, paidOff, progress = 0, messageCount = 0, createdAt = "2026-11-25T00:00:00Z")
        assertEquals("Chưa có menu", GroupText.stageLabel(plan("NO_MENU")))
        assertEquals("Chờ chốt hóa đơn", GroupText.stageLabel(plan("BILL_ADDED")))
        assertEquals("Chờ thu tiền", GroupText.stageLabel(plan("BILL_CONFIRMED")))
        assertEquals("Đã xong", GroupText.stageLabel(plan("BILL_CONFIRMED", paidOff = true)))
    }

    private fun person(
        id: String,
        name: String,
    ) = ActivityPerson(memberId = id, userId = "u-$id", displayName = name)

    @Test
    fun activityNamesTheMemberAsBan() {
        val thao = person("m3", "Thảo")
        val phon = person("m1", "Phôn")
        fun item(
            type: String,
            actor: ActivityPerson?,
            counterpart: ActivityPerson? = null,
            amount: String? = null,
            plan: String? = null,
        ) = GroupActivity("x", type, "2026-11-25T00:00:00Z", actor, counterpart, amount, plan)

        assertEquals("Thảo đã trả Phôn 30.000 ₫ · Bánh mì", GroupText.activity(item("PAYMENT", thao, phon, "30000", "Bánh mì"), "m2"))
        assertEquals("Bạn đã nhắc Phôn trả tiền", GroupText.activity(item("REMINDER", thao, phon), "m3"))
        assertEquals("Phôn đã chốt hóa đơn 90.000 ₫ · Bánh mì", GroupText.activity(item("BILL_CONFIRMED", phon, amount = "90000", plan = "Bánh mì"), "m2"))
        assertEquals("Phôn đã tạo plan Mì cay", GroupText.activity(item("PLAN_CREATED", phon, plan = "Mì cay"), "m2"))
        assertEquals("Một thành viên đã tạo nhóm", GroupText.activity(item("GROUP_CREATED", null), "m2"))
        assertEquals("Phôn đã tham gia nhóm", GroupText.activity(item("MEMBER_JOINED", phon), "m3"))
    }
}
