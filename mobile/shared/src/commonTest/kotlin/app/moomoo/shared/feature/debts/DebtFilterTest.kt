package app.moomoo.shared.feature.debts

import app.moomoo.shared.core.network.ApiClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals

class DebtFilterTest {
    private val json = headersOf(HttpHeaders.ContentType, "application/json")

    @Test
    fun planAndMemberFiltersGoInTheQuery() = runTest {
        val queries = mutableListOf<String>()
        val engine = MockEngine { request ->
            queries += request.url.encodedPathAndQuery
            respond("""{"myMemberId":"m-vu","debts":[]}""", headers = json)
        }
        val debts = DebtRepository(ApiClient("http://test", engine) { "jwt" })
        debts.details("g")
        debts.details("g", memberId = "m-thao")
        debts.details("g", planId = "p", memberId = "m-thao")
        assertEquals(
            listOf(
                "/api/groups/g/debt-details",
                "/api/groups/g/debt-details?memberId=m-thao",
                "/api/groups/g/debt-details?planId=p&memberId=m-thao",
            ),
            queries,
        )
    }

    @Test
    fun walletLabelSaysSimulated() {
        assertEquals("Ví MoMo ••• 0001 · mô phỏng", ReceiverWallet("simulated", "••• 0001").label)
    }
}
