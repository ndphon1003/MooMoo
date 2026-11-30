package app.moomoo.shared.feature.bills

import app.moomoo.shared.core.network.ApiClient
import app.moomoo.shared.core.network.ApiJson
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.engine.mock.toByteArray
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class BillRepositoryTest {
    private val json = headersOf(HttpHeaders.ContentType, "application/json")
    private val billJson = """{"id":"b","orderId":"o","status":"DRAFT","processingStatus":"READY",
        "paidByMemberId":"m1","revision":"2026-11-30T01:00:00.000Z","subtotal":"200000","totalDiscount":"20000",
        "totalFee":"0","totalAmount":"180000","splitStatus":"READY","unknownField":1,
        "items":[{"id":"i1","itemName":"Mì cay bò","quantity":2,"unitPrice":"70000","totalAmount":"140000",
          "matches":[{"id":"x","orderItemId":"oi1","memberId":"m1","matchedQuantity":1,"allocatedAmount":"63000"}]}],
        "discrepancies":[{"id":"d1","billItemId":null,"orderItemId":"oi2","type":"QUANTITY","expectedValue":"1","actualValue":"0","status":"OPEN"}],
        "splits":[{"memberId":"m1","finalAmount":"63000"}]}"""

    @Test
    fun manualBillSendsWholeVndAndExplicitNulls() = runTest {
        val engine = MockEngine { request ->
            assertEquals(HttpMethod.Post, request.method)
            assertEquals("/api/plans/p/bills", request.url.encodedPath)
            val body = ApiJson.parseToJsonElement(request.body.toByteArray().decodeToString())
            assertEquals(
                ApiJson.parseToJsonElement(
                    """{"requestId":"r","orderId":"o","receipt":{"merchantName":null,"billNumber":null,"subtotal":70000,
                    "totalDiscount":0,"totalFee":0,"totalAmount":70000,"items":[{"itemName":"Mì","quantity":1,
                    "unitPrice":70000,"totalAmount":70000}]},"matches":[{"billIndex":0,"orderItemId":"oi","memberId":"m","quantity":1}]}""",
                ),
                body,
            )
            respond(billJson, HttpStatusCode.Created, json)
        }
        val repository = BillRepository(ApiClient("http://test", engine) { "t" })
        val bill = repository.createManual(
            "p", "o", "r",
            ReceiptInput(null, null, 70000, 0, 0, 70000, listOf(ReceiptLine("Mì", 1, 70000, 70000))),
            listOf(MatchInput(0, "oi", "m", 1)),
        )
        assertEquals("180000", bill.totalAmount)
        assertTrue(bill.openDiscrepancies.single().missingFromReceipt)
    }

    @Test
    fun confirmationCarriesTheReviewedRevisionAndReasons() = runTest {
        val engine = MockEngine { request ->
            assertEquals("/api/plans/p/bills/b/confirm", request.url.encodedPath)
            val body = request.body.toByteArray().decodeToString()
            assertEquals(
                ApiJson.parseToJsonElement(
                    """{"expectedRevision":"2026-11-30T01:00:00.000Z","reviewed":true,
                    "resolutions":[{"discrepancyId":"d1","reason":"Không mua","notPurchased":true}]}""",
                ),
                ApiJson.parseToJsonElement(body),
            )
            respond(billJson.replace("\"DRAFT\"", "\"CONFIRMED\""), HttpStatusCode.OK, json)
        }
        val repository = BillRepository(ApiClient("http://test", engine) { "t" })
        val draft = ApiJson.decodeFromString<PlanBill>(billJson)
        val confirmed = repository.confirm("p", draft, listOf(Resolution("d1", "Không mua", notPurchased = true)))
        assertTrue(confirmed.isConfirmed)
    }

    @Test
    fun describesDifferencesInVietnamese() {
        val bill = ApiJson.decodeFromString<PlanBill>(billJson)
        val text = BillText.discrepancy(bill.discrepancies.single(), bill, mapOf("oi2" to "Mì cay gà"))
        assertEquals("Mì cay gà", text.title)
        assertEquals("Đơn có 1 phần, hóa đơn này có 0", text.detail)
        assertNull(bill.duplicateCandidates.firstOrNull())
    }

    @Test
    fun confirmedSharesReportWhoHasPaid() {
        val bill = ApiJson.decodeFromString<PlanBill>(
            billJson.replace(
                """"splits":[{"memberId":"m1","finalAmount":"63000"}]""",
                """"splits":[{"id":"s1","memberId":"m1","finalAmount":"63000"},
                {"id":"s2","memberId":"m2","finalAmount":"42000","settledAmount":"42000","outstandingAmount":"0"},
                {"id":"s3","memberId":"m3","finalAmount":"28000","settledAmount":"0","outstandingAmount":"28000"}]""",
            ),
        )
        val (payer, paid, owing) = bill.splits
        assertTrue(!payer.owes && paid.paid && owing.owes && !owing.paid)
    }

    @Test
    fun receivedConfirmationIsLimitedToTheBillShare() = runTest {
        val engine = MockEngine { request ->
            assertEquals("/api/groups/g/received", request.url.encodedPath)
            assertEquals(
                ApiJson.parseToJsonElement("""{"payerMemberId":"m3","idempotencyKey":"k","amount":28000}"""),
                ApiJson.parseToJsonElement(request.body.toByteArray().decodeToString()),
            )
            respond(
                """{"id":"t","groupId":"g","provider":"MANUAL","status":"SUCCESS","amount":"28000","transactionCode":"MM1",
                "payer":{"memberId":"m3","userId":"u3","displayName":"Thảo"},
                "receiver":{"memberId":"m1","userId":"u1","displayName":"Phôn"},"createdAt":"2026-11-30T04:00:00.000Z"}""",
                HttpStatusCode.OK,
                json,
            )
        }
        val payments = app.moomoo.shared.feature.debts.PaymentRepository(ApiClient("http://test", engine) { "t" })
        assertEquals("t", payments.confirmReceived("g", "m3", "k", 28_000).id)
    }

    @Test
    fun voucherChoiceIsReadFromAdjustmentsAndSentWithTheEdit() = runTest {
        val twoLines = billJson.replace(
            """"discrepancies":""",
            """"adjustments":[{"type":"DISCOUNT","amount":"20000","allocationMethod":"EQUAL","items":[{"billItemId":"i1"}]}],
            "discrepancies":""",
        ).replace(
            """"items":[{"id":"i1"""",
            """"items":[{"id":"i0","itemName":"Trà","quantity":1,"unitPrice":"60000","totalAmount":"60000"},{"id":"i1"""",
        )
        val bill = ApiJson.decodeFromString<PlanBill>(twoLines)
        assertEquals(Allocation("EQUAL", listOf(1)), bill.discountAllocation)
        val engine = MockEngine { request ->
            assertEquals(HttpMethod.Patch, request.method)
            val body = ApiJson.parseToJsonElement(request.body.toByteArray().decodeToString())
            assertEquals(
                ApiJson.parseToJsonElement("""{"method":"PROPORTIONAL"}"""),
                (body as kotlinx.serialization.json.JsonObject)["allocation"],
            )
            respond(billJson, HttpStatusCode.OK, json)
        }
        val repository = BillRepository(ApiClient("http://test", engine) { "t" })
        val draft = BillDraft.fromBill(bill)
        repository.edit("p", bill, draft.receipt(), draft.matches(emptyList()), Allocation("PROPORTIONAL"))
    }
    @Test
    fun revisionStartsFromTheConfirmedRevisionAndCarriesReasons() = runTest {
        val revisionJson = """{"id":"b2","orderId":"o","status":"DRAFT","processingStatus":"READY","paidByMemberId":"m1",
            "revision":"2026-11-30T02:00:00.000Z","version":2,"previousBillId":"b","nextBill":null,
            "discrepancies":[{"id":"d2","billItemId":null,"orderItemId":"oi2","type":"QUANTITY","expectedValue":"1",
              "actualValue":"0","status":"OPEN","resolution":{"reason":"Món này ở bill khác","notPurchased":false}}],
            "splits":[{"memberId":"m2","finalAmount":"35000","settledAmount":"45000","outstandingAmount":"-10000"}]}"""
        val engine = MockEngine { request ->
            assertEquals(HttpMethod.Post, request.method)
            assertEquals("/api/plans/p/bills/b/revise", request.url.encodedPath)
            assertEquals(
                ApiJson.parseToJsonElement("""{"expectedRevision":"2026-11-30T01:00:00.000Z","requestId":"r2"}"""),
                ApiJson.parseToJsonElement(request.body.toByteArray().decodeToString()),
            )
            respond(revisionJson, HttpStatusCode.Created, json)
        }
        val repository = BillRepository(ApiClient("http://test", engine) { "t" })
        val confirmed = ApiJson.decodeFromString(PlanBill.serializer(), billJson.replace("\"DRAFT\"", "\"CONFIRMED\""))
        val revision = repository.revise("p", confirmed, "r2")
        assertTrue(revision.isRevision)
        assertEquals("Đang sửa", BillText.status(revision))
        assertEquals(listOf(Resolution("d2", "Món này ở bill khác")), revision.carriedResolutions)
        assertTrue(revision.splits.single().overpaid)
    }
}
