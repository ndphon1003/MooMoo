package app.moomoo.shared.feature.menus

import app.moomoo.shared.core.network.ApiClient
import app.moomoo.shared.core.network.ApiJson
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.engine.mock.toByteArray
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertNotNull

class MenuRepositoryTest {
    @Test
    fun replacementUsesTheVersionOfTheMenuTheUserViewed() = runTest {
        val json = headersOf(HttpHeaders.ContentType, "application/json")
        val engine = MockEngine { request ->
            assertEquals(HttpMethod.Post, request.method)
            assertEquals("/api/plans/plan/menus/menu/replace-text", request.url.encodedPath)
            assertEquals(
                ApiJson.parseToJsonElement("""{"rawText":"Trà - 20000","expectedUpdatedAt":"2026-11-29T12:00:00.000Z"}"""),
                ApiJson.parseToJsonElement(request.body.toByteArray().decodeToString()),
            )
            respond("""{"menu":{"itemCount":1},"errors":[]}""", HttpStatusCode.OK, json)
        }
        val repository = MenuRepository(ApiClient("http://test", engine) { "session" })
        val menu = PlanMenu(id = "menu", processingStatus = "READY", updatedAt = "2026-11-29T12:00:00.000Z")
        assertEquals(1, repository.replaceText("plan", menu, "Trà - 20000").menu?.itemCount)
    }

    @Test
    fun uploadsAnImageThenPassesItsIdToExtraction() = runTest {
        val basePath = "/api/plans/plan-06"
        val requested = mutableListOf<String>()
        val json = headersOf(HttpHeaders.ContentType, "application/json")
        val engine = MockEngine { request ->
            assertEquals(HttpMethod.Post, request.method)
            assertEquals("Bearer session", request.headers[HttpHeaders.Authorization])
            val path = request.url.encodedPath
            requested += path
            val body = request.body.toByteArray().decodeToString()
            when (path) {
                "$basePath/menu-images" -> {
                    val contentType = assertNotNull(request.body.contentType)
                    assertEquals(ContentType.MultiPart.FormData, contentType.withoutParameters())
                    assertNotNull(contentType.parameter("boundary"))
                    assertContains(body, "name=\"image\"")
                    assertContains(body, "filename=\"menu.jpg\"")
                    assertContains(body.lowercase(), "content-type: image/jpeg")
                    assertContains(body, "sample-jpeg")
                    respond("""{"imageId":"photo-1","contentUrl":"unused"}""", HttpStatusCode.Created, json)
                }
                "$basePath/menus/extract" -> {
                    assertEquals(
                        ApiJson.parseToJsonElement("""{"imageIds":["photo-1"]}"""),
                        ApiJson.parseToJsonElement(body),
                    )
                    respond("""{"menu":{"itemCount":5},"provider":"mock"}""", HttpStatusCode.Created, json)
                }
                else -> error("Unexpected path $path")
            }
        }
        val menus = MenuRepository(ApiClient("http://test", engine) { "session" })
        val photoId = menus.uploadPhoto("plan-06", "sample-jpeg".encodeToByteArray())
        val menu = menus.extractPhoto("plan-06", photoId)
        assertEquals(5, menu.itemCount)
        assertEquals(listOf("$basePath/menu-images", "$basePath/menus/extract"), requested)
    }
}
