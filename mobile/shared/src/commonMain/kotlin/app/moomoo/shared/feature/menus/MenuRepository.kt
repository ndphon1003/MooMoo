package app.moomoo.shared.feature.menus

import app.moomoo.shared.core.network.ApiClient
import io.ktor.client.request.forms.MultiPartFormDataContent
import io.ktor.client.request.forms.formData
import io.ktor.http.Headers
import io.ktor.http.HttpHeaders
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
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
    val description: String? = null,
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
    private val catalogs = MutableStateFlow<Map<String, MenuCatalogResponse>>(emptyMap())

    /** The last loaded menus of [planId]; null until [catalog] or [refresh] has loaded them. */
    fun observe(planId: String): Flow<MenuCatalogResponse?> =
        catalogs.map { it[planId] }.distinctUntilChanged()

    suspend fun list(planId: String): List<PlanMenu> =
        catalog(planId).menus

    suspend fun catalog(planId: String): MenuCatalogResponse =
        api.get<MenuCatalogResponse>("api/plans/$planId/menus").also { loaded ->
            catalogs.update { it + (planId to loaded) }
        }

    suspend fun refresh(planId: String) {
        catalog(planId)
    }

    /** Forget every cached menu, e.g. after switching account. */
    fun clear() {
        catalogs.value = emptyMap()
    }

    /** Adds one dish to a ready menu, then reloads the plan's menus so every screen sees it. */
    suspend fun addItem(planId: String, menuId: String, item: MenuItemInput): MenuCatalogItem =
        api.post<MenuItemInput, MenuCatalogItem>("api/plans/$planId/menus/$menuId/items", item)
            .also { refresh(planId) }

    /**
     * Sends only the changed fields. A new base price reprices the plan's draft order on the server;
     * sending options invalidates drafts that use this dish, so leave them out when they did not change.
     */
    suspend fun updateItem(planId: String, menuId: String, itemId: String, patch: MenuItemPatch): MenuCatalogItem =
        api.patch<MenuItemPatch, MenuCatalogItem>("api/plans/$planId/menus/$menuId/items/$itemId", patch)
            .also { refresh(planId) }

    /** Soft-removes a dish: confirmed orders keep it, new orders no longer offer it. */
    suspend fun removeItem(planId: String, menuId: String, itemId: String): MenuCatalogItem =
        api.delete<MenuCatalogItem>("api/plans/$planId/menus/$menuId/items/$itemId")
            .also { refresh(planId) }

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
