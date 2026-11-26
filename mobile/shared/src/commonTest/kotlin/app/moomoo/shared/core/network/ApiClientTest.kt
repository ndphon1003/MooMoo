package app.moomoo.shared.core.network

import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.Serializable
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ApiClientTest {
    private val json = headersOf(HttpHeaders.ContentType, "application/json")

    @Serializable
    data class Pong(val ok: Boolean)

    @Test
    fun sendsTheTokenWhenSignedIn() =
        runTest {
            var token: String? = "abc"
            val seen = mutableListOf<String?>()
            val engine =
                MockEngine { request ->
                    seen += request.headers[HttpHeaders.Authorization]
                    respond("""{"ok":true}""", headers = json)
                }
            val api = ApiClient("http://test", engine) { token }

            api.get<Pong>("api/ping")
            token = null
            api.get<Pong>("api/ping")

            assertEquals("Bearer abc", seen[0])
            assertNull(seen[1])
        }

    @Test
    fun turnsTheApiErrorBodyIntoApiException() =
        runTest {
            val engine =
                MockEngine {
                    respond(
                        """{"error":{"code":"not_found","message":"Không tìm thấy nhóm"}}""",
                        HttpStatusCode.NotFound,
                        json,
                    )
                }
            val e = assertFailsWith<ApiException> { ApiClient("http://test", engine).get<Pong>("api/groups/x") }
            assertEquals(404, e.status)
            assertEquals("not_found", e.code)
            assertEquals("Không tìm thấy nhóm", e.message)
        }

    @Test
    fun keepsTheStatusWhenTheBodyIsNotJson() =
        runTest {
            val engine = MockEngine { respond("Bad gateway", HttpStatusCode.BadGateway) }
            val e = assertFailsWith<ApiException> { ApiClient("http://test", engine).get<Pong>("api/ping") }
            assertEquals(502, e.status)
            assertEquals("http_502", e.code)
            assertTrue(e.message.isNotBlank())
        }

    @Test
    fun a401TellsTheAppToSignOut() =
        runTest {
            var signedOut = 0
            val engine = MockEngine { respond("""{"error":{"code":"unauthorized","message":"x"}}""", HttpStatusCode.Unauthorized, json) }
            val api = ApiClient("http://test", engine, authToken = { "old" }, onUnauthorized = { signedOut++ })
            assertFailsWith<ApiException> { api.get<Pong>("api/users/me") }
            assertEquals(1, signedOut)
        }

    @Test
    fun otherErrorsDoNotSignOut() =
        runTest {
            var signedOut = 0
            val engine = MockEngine { respond("", HttpStatusCode.InternalServerError) }
            val api = ApiClient("http://test", engine, onUnauthorized = { signedOut++ })
            assertFailsWith<ApiException> { api.get<Pong>("api/users/me") }
            assertEquals(0, signedOut)
        }

    @Test
    fun aWrongPasswordDoesNotSignOut() =
        runTest {
            var signedOut = 0
            val engine = MockEngine { respond("""{"error":{"code":"unauthorized","message":"x"}}""", HttpStatusCode.Unauthorized, json) }
            val api = ApiClient("http://test", engine, onUnauthorized = { signedOut++ }) { "current" }
            assertFailsWith<ApiException> { api.post<Map<String, String>, Pong>("api/auth/login", mapOf("password" to "wrong")) }
            assertEquals(0, signedOut)
        }
}
