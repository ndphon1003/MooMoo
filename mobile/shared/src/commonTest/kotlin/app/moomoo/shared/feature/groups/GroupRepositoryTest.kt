package app.moomoo.shared.feature.groups

import app.cash.turbine.test
import app.moomoo.shared.core.network.ApiClient
import app.moomoo.shared.core.network.ApiException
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

class GroupRepositoryTest {
    private val json = headersOf(HttpHeaders.ContentType, "application/json")

    private fun summary(
        id: String,
        name: String,
    ) = """{"id":"$id","name":"$name","avatarKey":null,"createdAt":"2026-11-26T00:00:00.000Z","role":"MEMBER","memberCount":4}"""

    private val created =
        """{"id":"g2","name":"Trà sữa","description":null,"avatarKey":null,"createdAt":"2026-11-26T01:00:00.000Z",
        "role":"OWNER","memberCount":2,"members":[
        {"memberId":"m1","userId":"u-vu","displayName":"Vũ","avatarKey":null,"role":"OWNER"},
        {"memberId":"m2","userId":"u-thao","displayName":"Thảo","avatarKey":"initial:T","role":"MEMBER"}]}"""

    private fun repo(engine: MockEngine) = GroupRepository(ApiClient("http://test", engine) { "jwt" })

    @Test
    fun refreshLoadsTheMembersGroups() =
        runTest {
            val engine =
                MockEngine { request ->
                    assertEquals("/api/groups", request.url.encodedPath)
                    assertEquals("Bearer jwt", request.headers[HttpHeaders.Authorization])
                    respond("""{"groups":[${summary("g1", "Demo Sasin")}]}""", headers = json)
                }
            val repo = repo(engine)
            repo.groups.test {
                assertNull(awaitItem())
                repo.refresh()
                assertEquals(listOf("Demo Sasin"), awaitItem()!!.map { it.name })
            }
        }

    @Test
    fun createSendsNameAndPhonesAndPutsTheGroupFirst() =
        runTest {
            var body = ""
            val engine =
                MockEngine { request ->
                    if (request.method == HttpMethod.Post) {
                        body = request.body.toByteArray().decodeToString()
                        respond(created, HttpStatusCode.Created, json)
                    } else {
                        respond("""{"groups":[${summary("g1", "Demo Sasin")}]}""", headers = json)
                    }
                }
            val repo = repo(engine)
            repo.refresh()
            repo.groups.test {
                awaitItem()
                val group = repo.create("  Trà sữa ", listOf("0922222222"))
                assertEquals(listOf("Vũ", "Thảo"), group.members.map { it.displayName })
                assertEquals(listOf("g2", "g1"), awaitItem()!!.map { it.id })
            }
            assertEquals("""{"name":"Trà sữa","memberPhoneNumbers":["0922222222"]}""", body)
        }

    @Test
    fun unknownPhoneLeavesTheListAsItWas() =
        runTest {
            val engine =
                MockEngine {
                    respond(
                        """{"error":{"code":"member_not_found","message":"No MooMoo account for +84933333333"}}""",
                        HttpStatusCode.NotFound,
                        json,
                    )
                }
            val repo = repo(engine)
            val error = assertFailsWith<ApiException> { repo.create("A", listOf("0933333333")) }
            assertEquals("member_not_found", error.code)
            assertTrue(error.message.contains("+84933333333"))
            assertNull(repo.groups.value)
        }

    @Test
    fun clearForgetsTheList() =
        runTest {
            val repo = repo(MockEngine { respond("""{"groups":[]}""", headers = json) })
            repo.refresh()
            repo.clear()
            assertNull(repo.groups.value)
        }

    @Test
    fun knownPeopleComeFromSharedGroups() =
        runTest {
            val engine =
                MockEngine { request ->
                    assertEquals("/api/groups/people", request.url.encodedPath)
                    respond(
                        """{"people":[{"userId":"u-thao","displayName":"Thảo","avatarKey":null,
                        "phoneNumber":"+84922222222","sharedGroups":2}]}""",
                        headers = json,
                    )
                }
            val people = repo(engine).knownPeople()
            assertEquals(listOf("Thảo"), people.map { it.displayName })
            assertEquals(2, people.single().sharedGroups)
        }
}
