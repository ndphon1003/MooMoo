package app.moomoo.shared.feature.orders

import app.moomoo.shared.core.network.ApiClient
import app.moomoo.shared.core.network.ApiJson
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.engine.mock.toByteArray
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals

class OrderRepositoryTest {
    private val json = headersOf(HttpHeaders.ContentType, "application/json")

    @Test
    fun confirmationSendsTheExactRevisionShownForReview() = runTest {
        val engine = MockEngine { request ->
            assertEquals(HttpMethod.Post, request.method)
            assertEquals("/api/plans/plan/orders/order/confirm", request.url.encodedPath)
            assertEquals(
                """{"expectedRevision":"viewed"}""",
                request.body.toByteArray().decodeToString(),
            )
            respond("""{"id":"order","status":"CONFIRMED","processingStatus":"READY"}""", headers = json)
        }

        val order = OrderRepository(ApiClient("http://test", engine)).confirm("plan", "order", "viewed")

        assertEquals("CONFIRMED", order.status)
    }

    @Test
    fun manualAddSendsTheIdempotencyKeyAndLine() = runTest {
        val engine = MockEngine { request ->
            assertEquals(HttpMethod.Post, request.method)
            assertEquals("/api/plans/plan/orders/order/items", request.url.encodedPath)
            val body = ApiJson.parseToJsonElement(request.body.toByteArray().decodeToString()).jsonObject
            assertEquals("retry-key", body["clientRequestId"]?.jsonPrimitive?.content)
            assertEquals("menu-item", body["menuItemId"]?.jsonPrimitive?.content)
            respond("""{"id":"order","status":"DRAFT","processingStatus":"READY"}""", headers = json)
        }

        val repository = OrderRepository(ApiClient("http://test", engine))
        val line = EditOrderLine("member", "menu-item", 2, emptyList(), "")

        assertEquals("order", repository.add("plan", "order", line, "retry-key").id)
    }
}
