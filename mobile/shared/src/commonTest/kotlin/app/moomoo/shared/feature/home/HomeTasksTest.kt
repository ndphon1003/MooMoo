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
import kotlin.test.assertNull

class HomeTasksTest {
    private val json = headersOf(HttpHeaders.ContentType, "application/json")

    private fun row(
        id: String,
        name: String,
        receivable: String,
        payable: String,
    ) = """{"id":"$id","name":"$name","createdAt":"2026-11-26T00:00:00.000Z","role":"MEMBER","memberCount":3,
        "receivable":"$receivable","payable":"$payable","settled":false}"""

    private fun plan(
        id: String,
        title: String,
        stage: String,
        status: String = "ACTIVE",
    ) = """{"id":"$id","groupId":"x","title":"$title","status":"$status","stage":"$stage",
        "createdAt":"2026-11-26T00:00:00.000Z","lastActivityAt":"2026-11-26T00:00:00.000Z"}"""

    private val groupsJson =
        """{"groups":[${row("a", "Hội ăn trưa", "30000", "0")},${row("b", "Team đồ án", "0", "45000.00")},
        ${row("c", "Trà sữa", "0", "0")}]}"""

    private fun engine(failPlansOf: String? = null) =
        MockEngine { request ->
            when (request.url.encodedPath) {
                "/api/groups" -> respond(groupsJson, headers = json)
                "/api/groups/a/plans" ->
                    respond(
                        """{"plans":[${plan("p1", "Mì cay Sasin", "NO_MENU")},${plan("p2", "Lẩu", "BILL_CONFIRMED")},
                        ${plan("p3", "Pizza", "ORDERING", status = "CANCELLED")}]}""",
                        headers = json,
                    )
                "/api/groups/${failPlansOf ?: "-"}/plans" -> respond("""{"error":"boom"}""", HttpStatusCode.InternalServerError, json)
                "/api/groups/b/plans" -> respond("""{"plans":[${plan("p4", "Cafe làm đồ án", "BILL_ADDED")}]}""", headers = json)
                else -> respond("""{"plans":[]}""", headers = json)
            }
        }

    @Test
    fun eachKindOfTaskShowsGroupByGroup() =
        runTest {
            val api = ApiClient("http://test", engine()) { "jwt" }
            val groups = GroupRepository(api)
            val repo = HomeTaskRepository(api, groups)
            repo.tasks.test {
                assertNull(awaitItem())
                groups.refresh()
                // Debts show as soon as the groups load; plans follow.
                assertEquals(
                    listOf(HomeTask.Collect("a", "Hội ăn trưa", 30_000), HomeTask.Pay("b", "Team đồ án", 45_000)),
                    awaitItem(),
                )
                repo.refreshPlans()
                val tasks = awaitItem()!!
                assertEquals(
                    listOf(
                        HomeTask.Collect("a", "Hội ăn trưa", 30_000),
                        // Confirmed and cancelled plans are left out.
                        HomeTask.OpenPlan("a", "Hội ăn trưa", "p1", "Mì cay Sasin", "NO_MENU"),
                        HomeTask.OpenPlan("b", "Team đồ án", "p4", "Cafe làm đồ án", "BILL_ADDED"),
                        HomeTask.Pay("b", "Team đồ án", 45_000),
                    ),
                    tasks,
                )
                assertEquals(
                    listOf("Nhắc thu 30.000 ₫", "Mì cay Sasin", "Cafe làm đồ án", "Trả 45.000 ₫"),
                    tasks.map(HomeTaskText::title),
                )
                assertEquals("Hội ăn trưa · Chưa có menu", HomeTaskText.subtitle(tasks[1]))
                assertEquals(listOf("Nhắc", "Mở", "Mở", "Trả ngay"), tasks.map(HomeTaskText::action))
            }
        }

    @Test
    fun aGroupWhosePlansFailStillShowsTheOthers() =
        runTest {
            val api = ApiClient("http://test", engine(failPlansOf = "b")) { "jwt" }
            val groups = GroupRepository(api)
            val repo = HomeTaskRepository(api, groups)
            groups.refresh()
            repo.refreshPlans()
            repo.tasks.test {
                assertEquals(
                    listOf(
                        HomeTask.Collect("a", "Hội ăn trưa", 30_000),
                        HomeTask.OpenPlan("a", "Hội ăn trưa", "p1", "Mì cay Sasin", "NO_MENU"),
                        HomeTask.Pay("b", "Team đồ án", 45_000),
                    ),
                    awaitItem(),
                )
            }
        }

    @Test
    fun nothingToDoGivesAnEmptyList() {
        assertEquals(emptyList(), homeTasks(emptyList(), emptyMap()))
    }
}
