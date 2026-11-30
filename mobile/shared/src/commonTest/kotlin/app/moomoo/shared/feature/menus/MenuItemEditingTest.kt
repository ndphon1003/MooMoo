package app.moomoo.shared.feature.menus

import app.cash.turbine.test
import app.moomoo.shared.core.network.ApiClient
import app.moomoo.shared.core.network.ApiException
import app.moomoo.shared.core.network.ApiJson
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

class MenuItemEditingTest {
    private val json = headersOf(HttpHeaders.ContentType, "application/json")
    private val milkTea = MenuCatalogItem(
        id = "item-1",
        name = "Trà sữa",
        basePrice = "35000",
        options = listOf(
            MenuOption("o-l", "L", "SIZE", "10000"),
            MenuOption("o-old", "Pudding", "TOPPING", "7000", isAvailable = false),
            MenuOption("o-tc", "Trân châu", "TOPPING", "5000"),
        ),
    )

    private fun catalog(price: String) =
        """{"menus":[{"id":"menu","processingStatus":"READY","items":[
        {"id":"item-1","name":"Trà sữa","basePrice":"$price","isAvailable":true,"options":[]}]}],"images":[]}"""

    @Test
    fun pricesAcceptTheWaysPeopleTypeThem() {
        assertEquals(35_000, parseVnd("35000"))
        assertEquals(35_000, parseVnd("35.000"))
        assertEquals(35_000, parseVnd("35,000 đ"))
        assertEquals(35_000, parseVnd("35 000₫"))
        assertEquals(35_000, parseVnd("35k"))
        assertEquals(0, parseVnd("0"))
        assertNull(parseVnd(""))
        assertNull(parseVnd("-5000"))
        assertNull(parseVnd("ba mươi"))
        assertNull(parseVnd("2000000000"))
    }

    @Test
    fun editingStartsFromActiveOptionsOnly() {
        val draft = MenuItemDraft.from(milkTea)
        assertEquals(listOf("L", "Trân châu"), draft.options.map { it.name })
        assertEquals(MenuOptionType.Topping, draft.options[1].type)
    }

    @Test
    fun changingOnlyThePriceSendsOnlyThePrice() {
        val patch = MenuItemDraft.from(milkTea).copy(price = "40k").patchFrom(milkTea)!!
        assertEquals(MenuItemPatch(basePrice = 40_000), patch)
        assertTrue(MenuItemDraft.from(milkTea).patchFrom(milkTea)!!.isEmpty)
    }

    @Test
    fun changingOptionsSendsTheWholeActiveSet() {
        val draft = MenuItemDraft.from(milkTea)
        val patch = draft.copy(options = draft.options + MenuOptionDraft(MenuOptionType.Size, " XL ", "15.000"))
            .patchFrom(milkTea)!!
        assertNull(patch.basePrice)
        assertEquals(
            listOf(
                MenuOptionInput("SIZE", "L", 10_000),
                MenuOptionInput("TOPPING", "Trân châu", 5_000),
                MenuOptionInput("SIZE", "XL", 15_000),
            ),
            patch.options,
        )
    }

    @Test
    fun invalidDraftsExplainEachField() {
        val errors = MenuItemDraft(
            name = " ",
            price = "abc",
            options = listOf(
                MenuOptionDraft(MenuOptionType.Size, "L", "5000"),
                MenuOptionDraft(MenuOptionType.Size, "l", "6000"),
                MenuOptionDraft(MenuOptionType.Topping, "", "0"),
            ),
        ).validate()
        assertFalse(errors.isValid)
        assertEquals("Nhập tên món", errors.name)
        assertEquals(mapOf(1 to "Tùy chọn bị trùng", 2 to "Nhập tên tùy chọn"), errors.options)
        assertNull(MenuItemDraft(name = "Trà", price = "abc").toInput())
    }

    @Test
    fun editingAPriceUpdatesTheObservedMenu() = runTest {
        var price = "35000"
        val requests = mutableListOf<String>()
        val engine = MockEngine { request ->
            requests += "${request.method.value} ${request.url.encodedPath}"
            when (request.method) {
                HttpMethod.Patch -> {
                    assertEquals(
                        ApiJson.parseToJsonElement("""{"basePrice":40000}"""),
                        ApiJson.parseToJsonElement(request.body.toByteArray().decodeToString()),
                    )
                    price = "40000"
                    respond("""{"id":"item-1","name":"Trà sữa","basePrice":"40000"}""", headers = json)
                }
                else -> respond(catalog(price), headers = json)
            }
        }
        val repo = MenuRepository(ApiClient("http://test", engine) { "jwt" })
        repo.observe("plan").test {
            assertNull(awaitItem())
            repo.refresh("plan")
            assertEquals("35000", awaitItem()!!.menus.single().items.single().basePrice)
            repo.updateItem("plan", "menu", "item-1", MenuItemPatch(basePrice = 40_000))
            assertEquals("40000", awaitItem()!!.menus.single().items.single().basePrice)
        }
        assertEquals(
            listOf(
                "GET /api/plans/plan/menus",
                "PATCH /api/plans/plan/menus/menu/items/item-1",
                "GET /api/plans/plan/menus",
            ),
            requests,
        )
    }

    @Test
    fun addAndRemoveUseTheItemEndpoints() = runTest {
        val requests = mutableListOf<String>()
        val engine = MockEngine { request ->
            requests += "${request.method.value} ${request.url.encodedPath}"
            when (request.method) {
                HttpMethod.Post -> {
                    assertEquals(
                        ApiJson.parseToJsonElement(
                            """{"name":"Bánh flan","basePrice":15000,"options":[{"optionType":"TOPPING","name":"Caramel","additionalPrice":3000}]}""",
                        ),
                        ApiJson.parseToJsonElement(request.body.toByteArray().decodeToString()),
                    )
                    respond("""{"id":"item-2","name":"Bánh flan","basePrice":"15000"}""", HttpStatusCode.Created, json)
                }
                HttpMethod.Delete ->
                    respond("""{"id":"item-1","name":"Trà sữa","basePrice":"35000","isAvailable":false}""", headers = json)
                else -> respond(catalog("35000"), headers = json)
            }
        }
        val repo = MenuRepository(ApiClient("http://test", engine) { "jwt" })
        val input = MenuItemDraft(
            name = "Bánh flan",
            price = "15k",
            options = listOf(MenuOptionDraft(MenuOptionType.Topping, "Caramel", "3000")),
        ).toInput()!!
        assertEquals("item-2", repo.addItem("plan", "menu", input).id)
        assertFalse(repo.removeItem("plan", "menu", "item-1").isAvailable)
        assertEquals(
            listOf(
                "POST /api/plans/plan/menus/menu/items",
                "GET /api/plans/plan/menus",
                "DELETE /api/plans/plan/menus/menu/items/item-1",
                "GET /api/plans/plan/menus",
            ),
            requests,
        )
    }

    @Test
    fun aRejectedEditKeepsTheCachedMenu() = runTest {
        val engine = MockEngine { request ->
            if (request.method == HttpMethod.Patch) {
                respond("""{"error":{"code":"conflict","message":"Plan is not active"}}""", HttpStatusCode.Conflict, json)
            } else {
                respond(catalog("35000"), headers = json)
            }
        }
        val repo = MenuRepository(ApiClient("http://test", engine) { "jwt" })
        repo.refresh("plan")
        val error = assertFailsWith<ApiException> {
            repo.updateItem("plan", "menu", "item-1", MenuItemPatch(basePrice = 1))
        }
        assertEquals(409, error.status)
        repo.observe("plan").test {
            assertEquals("35000", awaitItem()!!.menus.single().items.single().basePrice)
        }
        repo.clear()
        repo.observe("plan").test { assertNull(awaitItem()) }
    }
}
