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

    @Test
    fun listRowsCarryBalanceAndLastMessage() =
        runTest {
            val engine =
                MockEngine {
                    respond(
                        """{"groups":[{"id":"g1","name":"Hội ăn trưa","createdAt":"2026-11-20T00:00:00.000Z","role":"MEMBER",
                        "memberCount":3,"members":[{"memberId":"m1","userId":"u1","displayName":"Phôn","avatarKey":null,"role":"OWNER"}],
                        "receivable":"30000","payable":"45000","settled":false,"unreadCount":2,
                        "lastMessage":{"type":"USER","content":"Ok","senderName":"Phôn","createdAt":"2026-11-26T04:25:00.000Z"},
                        "lastActivityAt":"2026-11-26T04:25:00.000Z"}]}""",
                        headers = json,
                    )
                }
            val row = repo(engine).refresh().single()
            assertEquals(30000L, row.receivableVnd)
            assertEquals(-15000L, row.netVnd)
            assertEquals(2, row.unreadCount)
            assertEquals("Phôn: Ok", GroupText.lastMessage(row.lastMessage!!))
            assertEquals("2026-11-26T04:25:00.000Z", row.lastActivityAt)
        }

    @Test
    fun groupDetailLoadsThePageAndRefreshesItsListRow() =
        runTest {
            val detail =
                """{"id":"g1","name":"Hội ăn trưa","createdAt":"2026-11-20T00:00:00.000Z","role":"MEMBER","myMemberId":"m2",
                "memberCount":3,"members":[{"memberId":"m1","userId":"u1","displayName":"Phôn","role":"OWNER"},
                {"memberId":"m2","userId":"u2","displayName":"Vũ","role":"MEMBER"},
                {"memberId":"m3","userId":"u3","displayName":"Thảo","role":"MEMBER"}],
                "receivable":"30000","payable":"0","settled":false,"unreadCount":2,"lastMessage":null,
                "plans":[{"id":"p1","title":"Bánh mì","status":"ACTIVE","stage":"BILL_CONFIRMED","paidOff":false,"progress":4,"messageCount":1,
                "createdAt":"2026-11-24T00:00:00.000Z","lastMessageAt":null,"lastActivityAt":"2026-11-24T00:00:00.000Z"}],
                "activity":[{"id":"payment:t1","type":"PAYMENT","at":"2026-11-25T00:00:00.000Z",
                "actor":{"memberId":"m3","userId":"u3","displayName":"Thảo","avatarKey":null},
                "counterpart":{"memberId":"m2","userId":"u2","displayName":"Vũ","avatarKey":null},
                "amount":"30000","planTitle":"Bánh mì"}]}"""
            val engine =
                MockEngine { request ->
                    if (request.url.encodedPath == "/api/groups/g1") {
                        respond(detail, headers = json)
                    } else {
                        respond("""{"groups":[${summary("g1", "Hội ăn trưa")},${summary("g2", "Khác")}]}""", headers = json)
                    }
                }
            val repo = repo(engine)
            repo.refresh()
            repo.groups.test {
                assertEquals("0", awaitItem()!!.first().receivable)
                val group = repo.group("g1")
                assertEquals("Chờ thu tiền", GroupText.stageLabel(group.plans.single()))
                assertEquals("Thảo đã trả bạn 30.000 ₫ · Bánh mì", GroupText.activity(group.activity.single(), group.myMemberId))
                val rows = awaitItem()!!
                assertEquals("30000", rows.first().receivable)
                assertEquals(2, rows.first().unreadCount)
                assertEquals(listOf("Phôn", "Vũ", "Thảo"), rows.first().members.map { it.displayName })
                assertEquals("0", rows.last().receivable)
            }
        }

    @Test
    fun groupNotFoundIsAnApiError() =
        runTest {
            val engine =
                MockEngine {
                    respond("""{"error":{"code":"group_not_found","message":"Group not found"}}""", HttpStatusCode.NotFound, json)
                }
            assertEquals("group_not_found", assertFailsWith<ApiException> { repo(engine).group("g9") }.code)
        }

    @Test
    fun leavePreservesCachedGroupWhenBalanceExistsAndRemovesItOnSuccess() = runTest {
        var blocked = true
        val engine = MockEngine { request ->
            if (request.method == HttpMethod.Get) {
                respond("""{"groups":[${summary("g1", "Nhóm")}]}""", headers = json)
            } else {
                assertEquals("/api/groups/g1/leave", request.url.encodedPath)
                if (blocked) respond("""{"left":false,"receivable":"45000","payable":"30000"}""", headers = json)
                else respond("""{"left":true}""", headers = json)
            }
        }
        val repository = repo(engine)
        repository.refresh()
        repository.groups.test {
            assertEquals("g1", awaitItem()!!.single().id)
            val result = repository.leave("g1")
            assertEquals(false, result.left)
            assertEquals("45000", result.receivable)
            assertEquals("30000", result.payable)
            expectNoEvents()
            blocked = false
            assertEquals(true, repository.leave("g1").left)
            assertEquals(emptyList(), awaitItem())
        }
    }
}
