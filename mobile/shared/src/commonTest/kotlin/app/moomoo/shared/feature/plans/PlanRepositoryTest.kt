package app.moomoo.shared.feature.plans

import app.moomoo.shared.core.network.ApiClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.engine.mock.toByteArray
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
}
