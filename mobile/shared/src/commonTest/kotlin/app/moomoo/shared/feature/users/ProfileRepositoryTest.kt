package app.moomoo.shared.feature.users

import app.cash.turbine.test
import app.moomoo.shared.core.network.ApiClient
import app.moomoo.shared.core.network.ApiException
import app.moomoo.shared.core.session.Session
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
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ProfileRepositoryTest {
    private val json = headersOf(HttpHeaders.ContentType, "application/json")
    private val vuId = "00000000-0000-4000-8000-000000000a02"

    private fun me(
        name: String = "Vũ",
        avatarKey: String? = null,
    ) = """{"id":"$vuId","displayName":"$name","phoneNumber":"+10000000002",
        "avatarKey":${avatarKey?.let { "\"$it\"" } ?: "null"},"email":null,"dateOfBirth":null,"bio":null,
        "createdAt":"2026-11-26T00:00:00.000Z","updatedAt":"2026-11-26T00:00:00.000Z"}"""

    private fun signedIn() = SessionStore().apply { signIn(Session(vuId, "Vũ", "jwt-vu", isDemo = true)) }

    private fun repo(
        sessions: SessionStore,
        engine: MockEngine,
    ) = ProfileRepository(ApiClient("http://test", engine) { sessions.token }, sessions)

    @Test
    fun refreshLoadsTheProfileWithTheMembersToken() =
        runTest {
            val engine =
                MockEngine { request ->
                    assertEquals("/api/users/me", request.url.encodedPath)
                    assertEquals("Bearer jwt-vu", request.headers[HttpHeaders.Authorization])
                    respond(me(), headers = json)
                }
            val repo = repo(signedIn(), engine)

            repo.profile.test {
                assertNull(awaitItem())
                repo.refresh()
                val profile = awaitItem()!!
                assertEquals("Vũ", profile.displayName)
                assertEquals(Avatar("V"), profile.avatar)
            }
        }

    @Test
    fun walletReadsTheBalanceAsWholeDong() =
        runTest {
            val engine =
                MockEngine { request ->
                    assertEquals("/api/users/me/wallet", request.url.encodedPath)
                    respond(
                        """{"id":"w1","phoneNumber":"+10000000002","balance":"500000","mode":"simulated",
                        "walletMode":"simulated","status":"active","currency":"VND"}""",
                        headers = json,
                    )
                }

            val wallet = repo(signedIn(), engine).wallet()

            assertEquals(500_000L, wallet.balanceVnd)
            assertTrue(wallet.isSimulated)
        }

    @Test
    fun saveSendsNameAndAvatarAndRenamesTheSession() =
        runTest {
            val sessions = signedIn()
            val bodies = mutableListOf<String>()
            val engine =
                MockEngine { request ->
                    assertEquals(HttpMethod.Patch, request.method)
                    bodies += request.body.toByteArray().decodeToString()
                    respond(me(name = "Vũ Đinh", avatarKey = "initial:D"), headers = json)
                }
            val repo = repo(sessions, engine)

            val saved = repo.update("  Vũ Đinh ", "D")

            assertEquals("""{"displayName":"Vũ Đinh","avatarKey":"initial:D"}""", bodies.single())
            assertEquals(Avatar("D"), saved.avatar)
            assertEquals(saved, repo.profile.value)
            assertEquals("Vũ Đinh", sessions.current.value?.displayName)
            assertEquals("jwt-vu", sessions.token)
        }

    @Test
    fun noChosenLetterSendsNullSoTheAvatarFollowsTheName() =
        runTest {
            val bodies = mutableListOf<String>()
            val engine =
                MockEngine { request ->
                    bodies += request.body.toByteArray().decodeToString()
                    respond(me(), headers = json)
                }

            repo(signedIn(), engine).update("Vũ", null)

            assertEquals("""{"displayName":"Vũ","avatarKey":null}""", bodies.single())
        }

    @Test
    fun aRejectedNameKeepsTheOldProfile() =
        runTest {
            val sessions = signedIn()
            val engine =
                MockEngine {
                    respond(
                        """{"error":{"code":"bad_request","message":"Invalid displayName"}}""",
                        HttpStatusCode.BadRequest,
                        json,
                    )
                }
            val repo = repo(sessions, engine)

            val error = assertFailsWith<ApiException> { repo.update("", null) }

            assertEquals(400, error.status)
            assertNull(repo.profile.value)
            assertEquals("Vũ", sessions.current.value?.displayName)
        }

    @Test
    fun avatarUsesTheChosenLetterOrTheFirstLetterOfTheName() {
        assertEquals(Avatar("T"), Avatar.of("thảo"))
        assertEquals(Avatar("K"), Avatar.of("Thảo", "initial:K"))
        assertEquals(Avatar("T"), Avatar.of("Thảo", "s3/avatars/x.png"))
        assertEquals(Avatar("?"), Avatar.of("  "))
        assertEquals(Avatar.colorIndex("u-1", 5), Avatar.colorIndex("u-1", 5))
    }
}
