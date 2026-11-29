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
private data class MenuCatalogResponse(val menus: List<PlanMenu>)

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

class MenuRepository(private val api: ApiClient) {
    suspend fun list(planId: String): List<PlanMenu> =
        api.get<MenuCatalogResponse>("api/plans/$planId/menus").menus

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
