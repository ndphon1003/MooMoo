package app.moomoo.shared.feature.bills

import app.moomoo.shared.core.network.ApiJson
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class SplitExplanationTest {
    // Two members, a 5.000 ₫ voucher by item price and a 3.000 ₫ fee, as #218 stores them.
    private val bill = ApiJson.decodeFromString<PlanBill>(
        """{"id":"b","orderId":"o","status":"CONFIRMED","processingStatus":"READY","paidByMemberId":"phon",
        "revision":"r","subtotal":"75000","totalDiscount":"5000","totalFee":"3000","totalAmount":"73000",
        "items":[
          {"id":"i1","itemName":"Mì cay bò","quantity":2,"unitPrice":"45000","totalAmount":"90000",
           "matches":[{"id":"m1","memberId":"vu","matchedQuantity":1,"allocatedAmount":"45000"}]},
          {"id":"i2","itemName":"Trà đào","quantity":1,"unitPrice":"30000","totalAmount":"30000",
           "matches":[{"id":"m2","memberId":"thao","matchedQuantity":1,"allocatedAmount":"30000"}]}],
        "adjustments":[
          {"id":"d","type":"DISCOUNT","amount":"5000","allocationMethod":"PROPORTIONAL","items":[]},
          {"id":"f","type":"FEE","amount":"3000","allocationMethod":"PROPORTIONAL","items":[]}],
        "splits":[{"id":"s1","memberId":"vu","itemAmount":"45000","discountAmount":"3000","feeAmount":"1800",
          "finalAmount":"43800","details":[
            {"type":"FEE","amount":"1800","adjustmentId":"f"},
            {"type":"DISCOUNT","amount":"3000","adjustmentId":"d"},
            {"type":"ITEM","amount":"45000","billItemMatchId":"m1","explanation":"Mì cay bò"}]}]}""",
    )

    @Test
    fun linesAddUpToTheShareInItemDiscountFeeOrder() {
        val lines = bill.explain(bill.splits.single())
        assertEquals(listOf("Mì cay bò", "Phần voucher", "Phần phí"), lines.map { it.label })
        assertEquals(listOf(45_000L, -3_000L, 1_800L), lines.map { it.amount })
        assertEquals("1 × 45.000 ₫", lines.first().detail)
        assertTrue(bill.explanationMatches(bill.splits.single()))
    }
}
