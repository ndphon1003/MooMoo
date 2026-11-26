package app.moomoo.shared.feature.users

import app.moomoo.shared.core.network.ApiClient
import app.moomoo.shared.core.network.ApiException
import app.moomoo.shared.core.session.SessionStore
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
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class AuthRepositoryTest {
    private val json = headersOf(HttpHeaders.ContentType, "application/json")
    private val phon = DemoAccount("00000000-0000-4000-8000-000000000a01", "Phôn", "+10000000001")

    private fun repo(
        sessions: SessionStore,
        engine: MockEngine,
    ) = AuthRepository(ApiClient("http://test", engine) { sessions.token }, sessions)

    @Test
    fun listsTheDemoAccountsFromTheApi() =
        runTest {
            val engine =
                MockEngine { request ->
                    assertEquals("/api/auth/demo-accounts", request.url.encodedPath)
                    respond(
                        """[{"id":"${phon.id}","displayName":"Phôn","phoneNumber":"+10000000001"}]""",
                        headers = json,
                    )
                }
            assertEquals(listOf(phon), repo(SessionStore(), engine).demoAccounts())
        }

    @Test
    fun signInPostsThePhoneAndKeepsTheServerToken() =
        runTest {
            val sessions = SessionStore()
            val bodies = mutableListOf<String>()
            val auths = mutableListOf<String?>()
            val engine =
                MockEngine { request ->
                    auths += request.headers[HttpHeaders.Authorization]
                    when (request.url.encodedPath) {
                        "/api/auth/login" -> {
                            assertEquals(HttpMethod.Post, request.method)
                            bodies += request.body.toByteArray().decodeToString()
                            respond(
                                """{"user":{"id":"${phon.id}","displayName":"Phôn","phoneNumber":"+10000000001",
                                "avatarKey":null},"accessToken":"jwt-123","tokenType":"Bearer","expiresIn":3600}""",
                                headers = json,
                            )
                        }
                        else -> respond("""[]""", headers = json)
                    }
                }
            val auth = repo(sessions, engine)

            val session = auth.signIn(phon, "demo-password-123")
            auth.demoAccounts() // any later call carries the token

            assertEquals("""{"phoneNumber":"+10000000001","password":"demo-password-123"}""", bodies.single())
            assertEquals(phon.id, session.userId)
            assertTrue(session.isDemo)
            assertEquals("jwt-123", sessions.token)
            assertNull(auths[0])
            assertEquals("Bearer jwt-123", auths[1])
        }

    @Test
    fun aWrongPasswordLeavesNobodySignedIn() =
        runTest {
            val sessions = SessionStore()
            val engine =
                MockEngine {
                    respond(
                        """{"error":{"code":"unauthorized","message":"Invalid credentials or token"}}""",
                        HttpStatusCode.Unauthorized,
                        json,
                    )
                }
            val e = assertFailsWith<ApiException> { repo(sessions, engine).signIn(phon, "wrong") }
            assertEquals("unauthorized", e.code)
            assertNull(sessions.current.value)
        }

    @Test
    fun signOutForgetsTheToken() =
        runTest {
            val sessions = SessionStore()
            val engine =
                MockEngine {
                    respond("""{"user":{"id":"u","displayName":"Vũ"},"accessToken":"t"}""", headers = json)
                }
            val auth = repo(sessions, engine)
            auth.signIn(phon, "x")
            auth.signOut()
            assertNull(sessions.token)
        }

    @Test
    fun phoneSignInIsNotADemoSession() =
        runTest {
            val sessions = SessionStore()
            var body = ""
            val engine =
                MockEngine { request ->
                    body = request.body.toByteArray().decodeToString()
                    respond("""{"user":{"id":"u-a","displayName":"Test Auth A"},"accessToken":"t","expiresIn":3600}""", headers = json)
                }
            val session = repo(sessions, engine).signIn(" 0999990001 ", "MooMooTest!2026")
            assertEquals("""{"phoneNumber":"0999990001","password":"MooMooTest!2026"}""", body)
            assertFalse(session.isDemo)
            assertEquals("t", sessions.token)
        }

    @Test
    fun registerCreatesTheAccountAndSignsIn() =
        runTest {
            val sessions = SessionStore()
            var path = ""
            var body = ""
            val engine =
                MockEngine { request ->
                    path = request.url.encodedPath
                    body = request.body.toByteArray().decodeToString()
                    respond(
                        """{"user":{"id":"u-b","displayName":"Test Auth B"},"accessToken":"t-b","expiresIn":3600}""",
                        HttpStatusCode.Created,
                        json,
                    )
                }
            val session = repo(sessions, engine).register(" Test Auth B ", "0999990002", "MooMooTest!2026")
            assertEquals("/api/auth/register", path)
            assertEquals("""{"displayName":"Test Auth B","phoneNumber":"0999990002","password":"MooMooTest!2026"}""", body)
            assertFalse(session.isDemo)
            assertEquals("t-b", sessions.token)
        }

    @Test
    fun aTakenPhoneNumberIsAConflict() =
        runTest {
            val sessions = SessionStore()
            val engine =
                MockEngine {
                    respond("""{"error":{"code":"conflict","message":"Phone number or email is already in use"}}""", HttpStatusCode.Conflict, json)
                }
            val e = assertFailsWith<ApiException> { repo(sessions, engine).register("A", "0999990001", "MooMooTest!2026") }
            assertEquals(409, e.status)
            assertNull(sessions.current.value)
        }
}
