package app.moomoo.shared.feature.bills

import app.moomoo.shared.core.network.ApiClient
import app.moomoo.shared.core.network.ApiJson
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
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
    // The same share as the API explains it (#161): names, prices, voucher code and method come from the server.
    private val explained = ApiJson.decodeFromString<PlanBill>(
        """{"id":"b","orderId":"o","status":"CONFIRMED","processingStatus":"READY","paidByMemberId":"phon",
        "merchantName":"Mì cay Sasin","billNumber":"HD-0110","revision":"r","totalAmount":"180000",
        "splits":[
          {"id":"s1","memberId":"vu","finalAmount":"56000","details":[],
           "explanation":{"lines":[
             {"type":"ITEM","billItemId":"ga","name":"Mì cay kim chi gà","quantity":1,"unitPrice":"60000","amount":"60000"},
             {"type":"DISCOUNT","adjustmentId":"d","name":"Receipt discount","voucherCode":"GIAM10","adjustmentAmount":"20000",
              "method":"PROPORTIONAL","itemCount":2,"amount":"-6000"},
             {"type":"FEE","adjustmentId":"f","name":"Receipt fee","voucherCode":null,"adjustmentAmount":"6000",
              "method":"EQUAL","itemCount":null,"amount":"2000"}],
            "total":"56000","matchesShare":true}},
          {"id":"s2","memberId":"phon","finalAmount":"70000","details":[],
           "explanation":{"lines":[{"type":"ITEM","name":"Mì cay kim chi bò","quantity":1,"unitPrice":"70000","amount":"70000"}],
            "total":"70000","matchesShare":true}}]}""",
    )

    @Test
    fun usesTheApiExplanationWhenPresent() {
        val lines = explained.explain(explained.splits.first())
        assertEquals(listOf("Mì cay kim chi gà", "Phần voucher GIAM10", "Phần phí"), lines.map { it.label })
        assertEquals(listOf("1 × 60.000 ₫", "20.000 ₫ theo giá món · 2 món được giảm", "Phí 6.000 ₫ chia đều"), lines.map { it.detail })
        assertEquals(listOf(60_000L, -6_000L, 2_000L), lines.map { it.amount })
        assertTrue(explained.splits.all { explained.explanationMatches(it) })
    }

    @Test
    fun aMismatchIsReportedNotHidden() {
        val split = explained.splits.first().copy(finalAmount = "55000")
        assertFalse(explained.explanationMatches(split))
    }

    @Test
    fun shareTextListsEachMemberWithTheLinesBehindTheirShare() {
        val text = explained.shareText(mapOf("vu" to "Vũ", "phon" to "Phôn"))
        assertEquals(
            """Mì cay Sasin #HD-0110 · 180.000 ₫
            |Người trả: Phôn
            |
            |Vũ: 56.000 ₫
            |• Mì cay kim chi gà (1 × 60.000 ₫): 60.000 ₫
            |• Phần voucher GIAM10 (20.000 ₫ theo giá món · 2 món được giảm): −6.000 ₫
            |• Phần phí (Phí 6.000 ₫ chia đều): 2.000 ₫
            |
            |Phôn: 70.000 ₫
            |• Mì cay kim chi bò (1 × 70.000 ₫): 70.000 ₫
            |
            |Gửi từ MooMoo""".trimMargin(),
            text,
        )
        assertTrue(bill.copy(status = "DRAFT").shareText(emptyMap()).contains("Chưa chốt"))
    }

    @Test
    fun repositoryReadsTheExplanationFromTheBillEndpoint() = runTest {
        val engine = MockEngine { request ->
            assertEquals("/api/plans/p/bills/b", request.url.encodedPath)
            respond(
                """{"id":"b","orderId":"o","status":"CONFIRMED","processingStatus":"READY","paidByMemberId":"phon","revision":"r",
                "splits":[{"memberId":"vu","finalAmount":"54000","explanation":{"lines":[
                  {"type":"ITEM","name":"Mì cay kim chi gà","quantity":1,"unitPrice":"60000","amount":"60000"},
                  {"type":"DISCOUNT","name":"Receipt discount","adjustmentAmount":"20000","method":"PROPORTIONAL","amount":"-6000"}],
                  "total":"54000","matchesShare":true}}]}""",
                HttpStatusCode.OK,
                headersOf(HttpHeaders.ContentType, "application/json"),
            )
        }
        val bill = BillRepository(ApiClient("http://test", engine) { "t" }).bill("p", "b")
        val split = bill.splits.single()
        assertEquals("54000", split.explanation?.total)
        assertEquals(54_000L, bill.explain(split).sumOf { it.amount })
    }
}
