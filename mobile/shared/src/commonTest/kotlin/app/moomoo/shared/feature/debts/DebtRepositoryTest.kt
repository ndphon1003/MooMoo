package app.moomoo.shared.feature.debts

import app.moomoo.shared.core.network.ApiClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlinx.datetime.TimeZone
import kotlin.test.Test
import kotlin.test.assertEquals

class DebtRepositoryTest {
    @Test
    fun confirmationDateUsesTheViewersTimeZone() {
        assertEquals("29/11", debtBillDate("2026-11-28T18:00:00Z", TimeZone.of("Asia/Ho_Chi_Minh")))
        assertEquals("", debtBillDate("invalid"))
    }

    @Test
    fun loadsSelectedPlanAndSourceBill() = runTest {
        val engine = MockEngine { request ->
            assertEquals("Bearer jwt", request.headers[HttpHeaders.Authorization])
            val result = when (request.url.encodedPath) {
                "/api/groups/g/debt-details" -> {
                    assertEquals("p", request.url.parameters["planId"])
                    """{"myMemberId":"a","debts":[{"payer":{"memberId":"a","userId":"u","displayName":"An"},"receiver":{"memberId":"b","userId":"v","displayName":"Bình"},"amount":"70000","bills":[{"billId":"b1","planId":"p","planTitle":"Bún","amount":"80000","offset":false}]}]}"""
                }
                "/api/groups/g/bills/b1" -> """{"id":"b1","subtotal":"80000","totalDiscount":"0","totalFee":"0","totalAmount":"80000","plan":{"id":"p","title":"Bún"},"paidBy":"Bình","items":[]}"""
                else -> error("Unexpected endpoint")
            }
            respond(result, headers = headersOf(HttpHeaders.ContentType, "application/json"))
        }
        val repository = DebtRepository(ApiClient("http://test", engine) { "jwt" })
        val details = repository.details("g", "p")
        assertEquals("70000", details.debts.single().amount)
        assertEquals("b1", details.debts.single().bills.single().billId)
        assertEquals("p", repository.bill("g", "b1").plan.id)
    }
}
