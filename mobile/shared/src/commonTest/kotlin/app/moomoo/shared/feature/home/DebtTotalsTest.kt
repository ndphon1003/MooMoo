package app.moomoo.shared.feature.home

import app.cash.turbine.test
import app.moomoo.shared.core.network.ApiClient
import app.moomoo.shared.feature.groups.GroupRepository
import app.moomoo.shared.feature.groups.GroupSummary
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class DebtTotalsTest {
    private val json = headersOf(HttpHeaders.ContentType, "application/json")

    private fun row(
        id: String,
        receivable: String,
        payable: String,
        settled: Boolean = false,
    ) = """{"id":"$id","name":"Nhóm $id","createdAt":"2026-11-26T00:00:00.000Z","role":"MEMBER","memberCount":3,
        "receivable":"$receivable","payable":"$payable","settled":$settled}"""

    private fun detail(
        id: String,
        receivable: String,
        payable: String,
    ) = """{"id":"$id","name":"Nhóm $id","createdAt":"2026-11-26T00:00:00.000Z","role":"MEMBER","myMemberId":"m1",
        "memberCount":3,"members":[],"receivable":"$receivable","payable":"$payable","settled":false}"""

    @Test
    fun addsUpEveryGroupAndCountsOnlyGroupsWithDebt() =
        runTest {
            val engine =
                MockEngine {
                    respond(
                        """{"groups":[${row("a", "30000", "0")},${row("b", "0", "45000.00")},
                        ${row("c", "0", "0", settled = true)},${row("d", "0", "0")}]}""",
                        headers = json,
                    )
                }
            val repo = GroupRepository(ApiClient("http://test", engine) { "jwt" })
            repo.debtTotals.test {
                assertNull(awaitItem())
                repo.refresh()
                assertEquals(DebtTotals(receivable = 30_000, payable = 45_000, groupsWithDebt = 2), awaitItem())
            }
        }

    @Test
    fun followsTheGroupPageWhenABalanceChanges() =
        runTest {
            val engine =
                MockEngine { request ->
                    if (request.url.encodedPath == "/api/groups") {
                        respond("""{"groups":[${row("a", "30000", "0")},${row("b", "0", "45000")}]}""", headers = json)
                    } else {
                        // Lan paid back what the member owed in group b.
                        respond(detail("b", "0", "0"), headers = json)
                    }
                }
            val repo = GroupRepository(ApiClient("http://test", engine) { "jwt" })
            repo.refresh()
            repo.debtTotals.test {
                assertEquals(DebtTotals(30_000, 45_000, 2), awaitItem())
                repo.group("b")
                assertEquals(DebtTotals(30_000, 0, 1), awaitItem())
            }
        }

    @Test
    fun noGroupsMeansNothingOwed() {
        assertEquals(DebtTotals(0, 0, 0), emptyList<GroupSummary>().debtTotals())
    }
}
