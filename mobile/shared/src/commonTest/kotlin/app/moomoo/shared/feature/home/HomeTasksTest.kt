package app.moomoo.shared.feature.home

import app.cash.turbine.test
import app.moomoo.shared.core.network.ApiClient
import app.moomoo.shared.feature.groups.GroupRepository
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull

class HomeTasksTest {
    private val json = headersOf(HttpHeaders.ContentType, "application/json")

    private fun row(
        id: String,
        name: String,
    ) = """{"id":"$id","name":"$name","createdAt":"2026-11-26T00:00:00.000Z","role":"MEMBER","memberCount":3}"""

    // The home list puts Hội ăn trưa (a) before Team đồ án (b); the API sends b first.
    private val groupsJson = """{"groups":[${row("a", "Hội ăn trưa")},${row("b", "Team đồ án")}]}"""

    private val tasksJson =
        """{"tasks":[
        {"type":"PAY","groupId":"b","groupName":"Team đồ án","amount":"45000",
         "counterpart":{"memberId":"m-thao","userId":"u-thao","displayName":"Thảo","avatarKey":null},
         "billCount":1,"planTitles":["Cafe làm đồ án"]},
        {"type":"COLLECT","groupId":"a","groupName":"Hội ăn trưa","amount":"30000",
         "counterpart":{"memberId":"m-phon","userId":"u-phon","displayName":"Phôn","avatarKey":null},
         "billCount":1,"planTitles":["Bánh mì"]},
        {"type":"PLAN","groupId":"a","groupName":"Hội ăn trưa","planId":"p1","title":"Mì cay Sasin","stage":"NO_MENU"},
        {"type":"SOMETHING_NEW","groupId":"a","groupName":"Hội ăn trưa"}]}"""

    private val phon = TaskPerson("m-phon", "u-phon", "Phôn")
    private val thao = TaskPerson("m-thao", "u-thao", "Thảo")

    private fun repos(tasksFail: Boolean = false): Pair<GroupRepository, HomeTaskRepository> {
        val engine =
            MockEngine { request ->
                when (request.url.encodedPath) {
                    "/api/groups" -> respond(groupsJson, headers = json)
                    "/api/home/tasks" ->
                        if (tasksFail) {
                            respond("""{"error":"boom"}""", HttpStatusCode.InternalServerError, json)
                        } else {
                            respond(tasksJson, headers = json)
                        }
                    else -> error("unexpected ${request.url}")
                }
            }
        val api = ApiClient("http://test", engine) { "jwt" }
        val groups = GroupRepository(api)
        return groups to HomeTaskRepository(api, groups)
    }

    @Test
    fun tasksNameThePeopleAndFollowTheHomeGroupOrder() =
        runTest {
            val (groups, repo) = repos()
            repo.tasks.test {
                assertNull(awaitItem())
                groups.refresh()
                repo.refresh()
                val tasks = awaitItem()!!
                assertEquals(
                    listOf(
                        HomeTask.Collect("a", "Hội ăn trưa", 30_000, phon, 1, listOf("Bánh mì")),
                        HomeTask.OpenPlan("a", "Hội ăn trưa", "p1", "Mì cay Sasin", "NO_MENU"),
                        HomeTask.Pay("b", "Team đồ án", 45_000, thao, 1, listOf("Cafe làm đồ án")),
                    ),
                    tasks,
                )
                assertEquals(
                    listOf("Nhắc Phôn trả 30.000 ₫", "Mì cay Sasin", "Trả Thảo 45.000 ₫"),
                    tasks.map(HomeTaskText::title),
                )
                assertEquals(
                    listOf("Hội ăn trưa · 1 hóa đơn", "Hội ăn trưa · Chưa có menu", "Team đồ án · Cafe làm đồ án"),
                    tasks.map(HomeTaskText::subtitle),
                )
                assertEquals(listOf("Nhắc", "Mở", "Trả ngay"), tasks.map(HomeTaskText::action))
            }
        }

    @Test
    fun aFailedLoadLeavesTheBlockHidden() =
        runTest {
            val (groups, repo) = repos(tasksFail = true)
            groups.refresh()
            assertFailsWith<Exception> { repo.refresh() }
            repo.tasks.test { assertNull(awaitItem()) }
        }

    @Test
    fun payingForSeveralPlansCountsTheBills() {
        val task = HomeTask.Pay("b", "Team đồ án", 70_000, thao, 2, listOf("Cafe", "Lẩu"))
        assertEquals("Team đồ án · 2 hóa đơn", HomeTaskText.subtitle(task))
    }
}
