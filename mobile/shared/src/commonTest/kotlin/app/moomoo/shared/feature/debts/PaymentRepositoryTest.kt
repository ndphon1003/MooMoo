package app.moomoo.shared.feature.debts

import app.cash.turbine.test
import app.moomoo.shared.core.network.ApiClient
import app.moomoo.shared.core.network.ApiException
import app.moomoo.shared.core.network.ApiJson
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.engine.mock.toByteArray
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlinx.datetime.TimeZone
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class PaymentRepositoryTest {
    private val json = headersOf(HttpHeaders.ContentType, "application/json")

    private fun result(id: String = "tx-1", provider: String = "MOCK", reversed: Boolean = false) =
        """{"id":"$id","groupId":"g","provider":"$provider","status":"SUCCESS","amount":"45000",
        "message":"Trả tiền cafe","transactionCode":"5497090083","paidAt":"2026-11-22T05:11:00.000Z",
        "createdAt":"2026-11-22T05:11:00.000Z","reversed":$reversed,
        "payer":{"memberId":"m-vu","userId":"u-vu","displayName":"Vũ"},
        "receiver":{"memberId":"m-lan","userId":"u-lan","displayName":"Lan"}}"""

    private fun repo(engine: MockEngine) = PaymentRepository(ApiClient("http://test", engine) { "jwt" })

    @Test
    fun transferSendsTheKeyAndKeepsTheResultForScreen22() = runTest {
        val bodies = mutableListOf<String>()
        val engine = MockEngine { request ->
            assertEquals(HttpMethod.Post, request.method)
            assertEquals("/api/groups/g/transfers", request.url.encodedPath)
            bodies += request.body.toByteArray().decodeToString()
            respond(result(), HttpStatusCode.Created, json)
        }
        val payments = repo(engine)
        payments.result("tx-1").test {
            assertNull(awaitItem())
            payments.transfer("g", "m-lan", 45_000, "  Trả tiền cafe ", "key-12345678")
            val done = awaitItem()!!
            assertEquals(45_000, done.amountVnd)
            assertTrue(done.succeeded)
            assertEquals("Lan", done.receiver.displayName)
        }
        assertEquals(
            ApiJson.parseToJsonElement(
                """{"receiverMemberId":"m-lan","amount":45000,"message":"Trả tiền cafe","idempotencyKey":"key-12345678"}""",
            ),
            ApiJson.parseToJsonElement(bodies.single()),
        )
    }

    @Test
    fun requestsGoToEveryPayerInOneCall() = runTest {
        val engine = MockEngine { request ->
            assertEquals("/api/groups/g/payment-requests", request.url.encodedPath)
            assertEquals(
                ApiJson.parseToJsonElement("""{"payerMemberIds":["m-vu","m-thao"],"planId":"p"}"""),
                ApiJson.parseToJsonElement(request.body.toByteArray().decodeToString()),
            )
            respond(
                """{"requests":[{"id":"r1","amount":"54000","status":"PENDING","created":true,
                "payer":{"memberId":"m-vu","userId":"u-vu","displayName":"Vũ"},
                "receiver":{"memberId":"m-phon","userId":"u-phon","displayName":"Phôn"}},
                {"id":"r2","amount":"63000","status":"PENDING","created":false,
                "payer":{"memberId":"m-thao","userId":"u-thao","displayName":"Thảo"},
                "receiver":{"memberId":"m-phon","userId":"u-phon","displayName":"Phôn"}}]}""",
                HttpStatusCode.Created,
                json,
            )
        }
        val sent = repo(engine).requestPayment("g", listOf("m-vu", "m-thao"), planId = "p")
        assertEquals(listOf(true, false), sent.map { it.created })
    }

    @Test
    fun confirmAndUndoUpdateTheSameResult() = runTest {
        val engine = MockEngine { request ->
            when (request.url.encodedPath) {
                "/api/groups/g/received" -> respond(result("tx-2", "MANUAL"), HttpStatusCode.Created, json)
                "/api/groups/g/transfers/tx-2/undo" -> respond(result("tx-2", "MANUAL", reversed = true), headers = json)
                else -> error("Unexpected ${request.url.encodedPath}")
            }
        }
        val payments = repo(engine)
        payments.result("tx-2").test {
            assertNull(awaitItem())
            payments.confirmReceived("g", "m-vu", "key-12345678")
            assertTrue(awaitItem()!!.succeeded)
            payments.undoReceived("g", "tx-2")
            assertFalse(awaitItem()!!.succeeded)
        }
    }

    @Test
    fun notEnoughMoneyIsReportedAsAnApiError() = runTest {
        val engine = MockEngine {
            respond(
                """{"error":{"code":"insufficient_funds","message":"Not enough money"}}""",
                HttpStatusCode.UnprocessableEntity,
                json,
            )
        }
        val error = assertFailsWith<ApiException> { repo(engine).transfer("g", "m-lan", 1, null, "key-12345678") }
        assertEquals("insufficient_funds", error.code)
    }

    @Test
    fun messageAndTimeMatchTheDesign() {
        assertEquals(
            "Vũ ơi, bạn chuyển lại 54.000 ₫ cho Phôn nha. Chi tiết trong nhóm Hội ăn trưa.",
            paymentRequestMessage("Vũ", 54_000, "Phôn", "Hội ăn trưa"),
        )
        assertEquals("12:11 · 22/11/2026", paymentTime("2026-11-22T05:11:00.000Z", TimeZone.of("Asia/Ho_Chi_Minh")))
    }
}
