package app.moomoo.shared.feature.menus

import app.moomoo.shared.core.network.ApiClient
import io.ktor.client.request.forms.MultiPartFormDataContent
import io.ktor.client.request.forms.formData
import io.ktor.http.Headers
import io.ktor.http.HttpHeaders
import kotlinx.serialization.Serializable

@Serializable
data class PlanMenu(
    val id: String,
    val merchantName: String? = null,
    val processingStatus: String,
    val sourceType: String = "TEXT",
    val rawText: String? = null,
    val updatedAt: String = "",
    val sourceImageIds: List<String> = emptyList(),
    val items: List<MenuCatalogItem> = emptyList(),
)

@Serializable
data class MenuCatalogItem(
    val id: String,
    val name: String,
    val basePrice: String,
    val isAvailable: Boolean = true,
    val options: List<MenuOption> = emptyList(),
)

@Serializable
data class MenuOption(
    val id: String,
    val name: String,
    val optionType: String,
    val additionalPrice: String = "0",
    val isAvailable: Boolean = true,
)

@Serializable
data class MenuCatalogResponse(val menus: List<PlanMenu>, val images: List<PlanMenuImage> = emptyList())

@Serializable
data class PlanMenuImage(val id: String)

@Serializable
data class SavedMenu(val itemCount: Int)

@Serializable
data class MenuLineError(val line: Int)

@Serializable
data class SavedTextMenu(val menu: SavedMenu?, val errors: List<MenuLineError>)

@Serializable
private data class UploadedMenuImage(val imageId: String)

@Serializable
private data class ExtractMenuRequest(val imageIds: List<String>)

@Serializable
private data class ExtractedMenu(val menu: SavedMenu)

@Serializable
private data class TextMenuRequest(val rawText: String, val merchantName: String? = null)

@Serializable
private data class ReplaceTextRequest(val rawText: String, val expectedUpdatedAt: String)

@Serializable
private data class ReplaceImageRequest(val imageIds: List<String>, val expectedUpdatedAt: String)

class MenuRepository(private val api: ApiClient) {
    suspend fun list(planId: String): List<PlanMenu> =
        catalog(planId).menus

    suspend fun catalog(planId: String): MenuCatalogResponse = api.get("api/plans/$planId/menus")

    suspend fun image(planId: String, imageId: String): ByteArray =
        api.get("api/plans/$planId/menu-images/$imageId")

    suspend fun replaceText(planId: String, menu: PlanMenu, text: String): SavedTextMenu =
        api.post("api/plans/$planId/menus/${menu.id}/replace-text", ReplaceTextRequest(text, menu.updatedAt))

    suspend fun replacePhoto(planId: String, menu: PlanMenu, imageId: String): SavedMenu =
        api.post<ReplaceImageRequest, ExtractedMenu>(
            "api/plans/$planId/menus/${menu.id}/replace-image",
            ReplaceImageRequest(listOf(imageId), menu.updatedAt),
            timeoutMillis = 95_000,
        ).menu

    suspend fun uploadPhoto(planId: String, jpeg: ByteArray): String {
        val form = MultiPartFormDataContent(
            formData {
                append("image", jpeg, Headers.build {
                    append(HttpHeaders.ContentType, "image/jpeg")
                    append(HttpHeaders.ContentDisposition, "filename=\"menu.jpg\"")
                })
            },
        )
        return api.postForm<UploadedMenuImage>("api/plans/$planId/menu-images", form).imageId
    }

    suspend fun extractPhoto(planId: String, imageId: String): SavedMenu =
        api.post<ExtractMenuRequest, ExtractedMenu>(
            "api/plans/$planId/menus/extract",
            ExtractMenuRequest(listOf(imageId)),
            timeoutMillis = 95_000,
        ).menu

    suspend fun saveText(planId: String, text: String, merchantName: String? = null): SavedTextMenu =
        api.post("api/plans/$planId/menus/text", TextMenuRequest(text, merchantName))
}
