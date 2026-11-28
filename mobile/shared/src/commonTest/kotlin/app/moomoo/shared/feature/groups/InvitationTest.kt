package app.moomoo.shared.feature.groups

import app.cash.turbine.test
import app.moomoo.shared.core.network.ApiClient
import app.moomoo.shared.core.network.ApiException
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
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

class InvitationTest {
    private val json = headersOf(HttpHeaders.ContentType, "application/json")

    private fun repo(engine: MockEngine) = GroupRepository(ApiClient("http://test", engine) { "jwt" })

    private val preview =
        """{"code":"K7QM-2XPD","expiresAt":"2026-12-05T00:00:00.000Z",
        "invitedBy":{"memberId":"m1","userId":"u-phon","displayName":"Phôn","avatarKey":null,"role":"OWNER"},
        "group":{"id":"g1","name":"Hội ăn trưa","avatarKey":null,"memberCount":3,"members":[
        {"memberId":"m1","userId":"u-phon","displayName":"Phôn","avatarKey":null,"role":"OWNER"}]},
        "alreadyMember":false}"""

    @Test
    fun findsTheCodeInWhateverIsPasted() {
        assertEquals("K7QM2XPD", InviteCode.find("k7qm-2xpd"))
        assertEquals("K7QM2XPD", InviteCode.find(" K7QM 2XPD "))
        assertEquals("K7QM2XPD", InviteCode.find("http://10.0.2.2:3001/join/K7QM-2XPD"))
        assertEquals("K7QM2XPD", InviteCode.find("moomoo://join/K7QM2XPD"))
        assertEquals(
            "K7QM2XPD",
            InviteCode.find("Vào nhóm \"Hội ăn trưa\" trên MooMoo: https://moomoo.app/join/K7QM-2XPD (mã K7QM-2XPD)"),
        )
        assertNull(InviteCode.find("K7QM-2XP0"))
        assertNull(InviteCode.find("xin chào"))
        assertNull(InviteCode.find(""))
        assertEquals("K7QM-2XPD", InviteCode.format("K7QM2XPD"))
    }

    @Test
    fun createInvitePostsToTheGroup() =
        runTest {
            val engine =
                MockEngine { request ->
                    assertEquals(HttpMethod.Post, request.method)
                    assertEquals("/api/groups/g1/invitations", request.url.encodedPath)
                    respond(
                        """{"code":"K7QM-2XPD","url":"http://test/join/K7QM-2XPD","groupName":"Hội ăn trưa","expiresAt":"2026-12-05T00:00:00.000Z"}""",
                        HttpStatusCode.Created,
                        json,
                    )
                }
            val invite = repo(engine).createInvite("g1")
            assertEquals("K7QM-2XPD", invite.code)
            assertEquals("http://test/join/K7QM-2XPD", invite.url)
        }

    @Test
    fun previewNormalizesTheCode() =
        runTest {
            val engine =
                MockEngine { request ->
                    assertEquals("/api/invitations/K7QM2XPD", request.url.encodedPath)
                    respond(preview, headers = json)
                }
            val result = repo(engine).invitation("k7qm-2xpd")
            assertEquals("Hội ăn trưa", result.group.name)
            assertEquals("Phôn", result.invitedBy.displayName)
            assertFalse(result.alreadyMember)
        }

    @Test
    fun expiredInviteIsAnApiError() =
        runTest {
            val engine =
                MockEngine {
                    respond("""{"error":{"code":"invitation_expired","message":"expired"}}""", HttpStatusCode.Gone, json)
                }
            val error = assertFailsWith<ApiException> { repo(engine).invitation("K7QM2XPD") }
            assertEquals("invitation_expired", error.code)
            assertEquals(410, error.status)
        }

    @Test
    fun joinAcceptsThenReloadsTheGroupList() =
        runTest {
            val paths = mutableListOf<String>()
            val engine =
                MockEngine { request ->
                    paths += "${request.method.value} ${request.url.encodedPath}"
                    if (request.method == HttpMethod.Post) {
                        respond("""{"groupId":"g1","groupName":"Hội ăn trưa","joined":true,"alreadyMember":false}""", headers = json)
                    } else {
                        respond(
                            """{"groups":[{"id":"g1","name":"Hội ăn trưa","createdAt":"2026-11-26T00:00:00.000Z","role":"MEMBER","memberCount":4}]}""",
                            headers = json,
                        )
                    }
                }
            val repo = repo(engine)
            repo.groups.test {
                assertNull(awaitItem())
                val result = repo.join("K7QM-2XPD")
                assertTrue(result.joined)
                assertEquals(listOf("Hội ăn trưa"), awaitItem()!!.map { it.name })
            }
            assertEquals(listOf("POST /api/invitations/K7QM2XPD/accept", "GET /api/groups"), paths)
        }
}
