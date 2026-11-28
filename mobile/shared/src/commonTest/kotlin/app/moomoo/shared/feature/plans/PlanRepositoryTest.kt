package app.moomoo.shared.feature.plans

import app.moomoo.shared.core.network.ApiClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.engine.mock.toByteArray
import io.ktor.client.plugins.HttpTimeoutCapability
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class PlanRepositoryTest {
    private val json = headersOf(HttpHeaders.ContentType, "application/json")

    @Test
    fun groupLiveRequestsSendTheForwardCursorAndWait() = runTest {
        val engine = MockEngine { request ->
            assertEquals(HttpMethod.Get, request.method)
            assertEquals("/api/groups/g1/messages", request.url.encodedPath)
            assertEquals("m1", request.url.parameters["after"])
            assertEquals("1", request.url.parameters["wait"])
            assertEquals("Bearer jwt", request.headers[HttpHeaders.Authorization])
            respond("""{"myMemberId":"me","messages":[],"live":true}""", headers = json)
        }
        val page = PlanRepository(ApiClient("http://test", engine) { "jwt" })
            .messages(Conversation.Group("g1"), after = "m1", wait = true)
        assertTrue(page.live)
        assertTrue(page.messages.isEmpty())
    }

    @Test
    fun planHistoryUsesBeforeAndReturnsTheServerCursor() = runTest {
        val engine = MockEngine { request ->
            assertEquals("/api/plans/p1/messages", request.url.encodedPath)
            assertEquals("m3", request.url.parameters["before"])
            assertNull(request.url.parameters["wait"])
            respond("""{"myMemberId":"me","messages":[],"olderCursor":"m2"}""", headers = json)
        }
        val page = PlanRepository(ApiClient("http://test", engine))
            .messages(Conversation.Plan("p1"), before = "m3")
        assertEquals("m2", page.olderCursor)
    }

    @Test
    fun planSendUsesTheClientIdForSafeRetry() = runTest {
        val engine = MockEngine { request ->
            assertEquals(HttpMethod.Post, request.method)
            assertEquals("/api/plans/p1/messages", request.url.encodedPath)
            assertEquals("""{"content":"Đặt mì","clientMessageId":"client-id"}""", request.body.toByteArray().decodeToString())
            respond("""{"id":"client-id","type":"USER","content":"Đặt mì","createdAt":"2026-11-28T05:00:00Z"}""", headers = json)
        }
        val message = PlanRepository(ApiClient("http://test", engine))
            .send(Conversation.Plan("p1"), "Đặt mì", "client-id")
        assertEquals("client-id", message.id)
    }

    @Test
    fun planDetailDecodesProcessingStatusAndVersion() = runTest {
        val engine = MockEngine { request ->
            assertEquals("/api/plans/p1", request.url.encodedPath)
            respond(
                """{"id":"p1","groupId":"g1","title":"Lunch","status":"ACTIVE","stage":"ORDERING","buyerMemberId":"me","myMemberId":"me","orderId":"o2","orderVersion":2,"orderStatus":"DRAFT","orderProcessingStatus":"FAILED","confirmedOrderId":"o1","confirmedOrderVersion":1}""",
                headers = json,
            )
        }
        val plan = PlanRepository(ApiClient("http://test", engine)).plan("p1")
        assertEquals("o2", plan.orderId)
        assertEquals(2, plan.orderVersion)
        assertEquals("FAILED", plan.orderProcessingStatus)
        assertEquals("o1", plan.confirmedOrderId)
        assertEquals(1, plan.confirmedOrderVersion)
        assertEquals(OrderAction.RETRY, plan.orderAction())
    }

    @Test
    fun generationUsesItsOwnRequestAndSocketTimeout() = runTest {
        val engine = MockEngine { request ->
            val timeout = request.getCapabilityOrNull(HttpTimeoutCapability)
            if (request.method == HttpMethod.Post) {
                assertEquals("/api/plans/p1/orders/generate", request.url.encodedPath)
                assertEquals(180_000L, timeout?.requestTimeoutMillis)
                assertEquals(180_000L, timeout?.socketTimeoutMillis)
                respond("""{"persisted":true}""", headers = json)
            } else {
                assertEquals(15_000L, timeout?.requestTimeoutMillis)
                respond(
                    """{"id":"p1","groupId":"g1","title":"Lunch","status":"ACTIVE","stage":"ORDERING","buyerMemberId":"me"}""",
                    headers = json,
                )
            }
        }
        val repository = PlanRepository(ApiClient("http://test", engine))
        repository.generateOrder("p1")
        repository.plan("p1")
    }
}
