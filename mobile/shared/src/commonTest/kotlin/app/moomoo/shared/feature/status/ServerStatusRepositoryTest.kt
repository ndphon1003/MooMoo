package app.moomoo.shared.feature.status

import app.cash.turbine.test
import app.moomoo.shared.core.network.ApiClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.engine.mock.respondError
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs

class ServerStatusRepositoryTest {
    private val json = headersOf(HttpHeaders.ContentType, "application/json")

    @Test
    fun reportsOnlineWithTheServerSettings() =
        runTest {
            val engine =
                MockEngine { request ->
                    assertEquals("/api/health", request.url.encodedPath)
                    respond("""{"ok":true,"database":true,"storage":"local","ai":"mock","extra":1}""", headers = json)
                }
            ServerStatusRepository(ApiClient("http://test", engine)).status().test {
                assertEquals(ServerStatus.Checking, awaitItem())
                val online = assertIs<ServerStatus.Online>(awaitItem())
                assertEquals("mock", online.health.ai)
                awaitComplete()
            }
        }

    @Test
    fun reportsOfflineWhenTheServerFails() =
        runTest {
            val engine = MockEngine { respondError(HttpStatusCode.ServiceUnavailable) }
            ServerStatusRepository(ApiClient("http://test", engine)).status().test {
                assertEquals(ServerStatus.Checking, awaitItem())
                assertIs<ServerStatus.Offline>(awaitItem())
                awaitComplete()
            }
        }
}
