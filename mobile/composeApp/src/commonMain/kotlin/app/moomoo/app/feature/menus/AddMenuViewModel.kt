package app.moomoo.app.feature.menus

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.moomoo.shared.core.network.ApiException
import app.moomoo.shared.feature.menus.MenuRepository
import app.moomoo.shared.feature.menus.PlanMenu
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

private const val MaxMenuTextLength = 20_000

internal enum class MenuWork(val label: String) {
    Uploading("Đang tải ảnh…"),
    Extracting("Trợ lý đang đọc menu…"),
    Saving("Đang lưu menu…"),
}

internal data class AddMenuState(
    val text: String = "",
    val work: MenuWork? = null,
    val error: String? = null,
    val canRetryPhoto: Boolean = false,
    val savedItems: Int? = null,
    val rejectedLines: List<Int> = emptyList(),
) {
    val busy: Boolean get() = work != null
    val editable: Boolean get() = !busy && savedItems == null
    val textTooLong: Boolean get() = text.length > MaxMenuTextLength
    val canSaveText: Boolean get() = editable && text.isNotBlank() && !textTooLong
}

internal class AddMenuViewModel(
    private val menus: MenuRepository,
    private val planId: String,
    private val replacing: PlanMenu? = null,
) : ViewModel() {
    private val mutableState = MutableStateFlow(AddMenuState(text = replacing?.rawText.orEmpty()))
    val state = mutableState.asStateFlow()
    private var pendingPhoto: ByteArray? = null
    private var uploadedImageId: String? = null

    fun editText(text: String) {
        mutableState.update {
            it.copy(text = text.take(MaxMenuTextLength + 1), error = null, rejectedLines = emptyList())
        }
    }

    fun photoError(message: String) {
        mutableState.update { it.copy(error = message) }
    }

    fun usePhoto(jpeg: ByteArray) {
        if (!state.value.editable) return
        pendingPhoto = jpeg
        uploadedImageId = null
        retryPhoto()
    }

    fun retryPhoto() {
        val photo = pendingPhoto
        val uploaded = uploadedImageId
        if (photo == null && uploaded == null) return
        start(if (uploaded == null) MenuWork.Uploading else MenuWork.Extracting) {
            val imageId = uploaded ?: menus.uploadPhoto(planId, checkNotNull(photo)).also {
                uploadedImageId = it
                pendingPhoto = null
            }
            mutableState.update { it.copy(work = MenuWork.Extracting) }
            val menu = replacing?.let { menus.replacePhoto(planId, it, imageId) }
                ?: menus.extractPhoto(planId, imageId)
            mutableState.update { it.copy(savedItems = menu.itemCount) }
        }
    }

    fun useSample() {
        saveText(
            """
                Mì cay bò - 45000
                Mì cay hải sản - 59000
                Mì cay gà - 45000
                Mì cay xúc xích - 49000
                Trà đào - 25000
            """.trimIndent(),
            merchantName = "Mì cay Sasin",
        )
    }

    fun usePastedText() {
        val snapshot = state.value
        if (snapshot.canSaveText) saveText(snapshot.text)
    }

    fun consumeSaved() {
        pendingPhoto = null
        uploadedImageId = null
        mutableState.value = AddMenuState()
    }

    private fun saveText(text: String, merchantName: String? = null) = start(MenuWork.Saving) {
        val result = replacing?.let { menus.replaceText(planId, it, text) }
            ?: menus.saveText(planId, text, merchantName)
        mutableState.update {
            it.copy(
                savedItems = result.menu?.itemCount,
                rejectedLines = result.errors.map { error -> error.line },
                error = if (result.menu == null) "Mỗi dòng cần có tên món và giá, ví dụ Trà đào - 60000." else null,
            )
        }
    }

    private fun start(work: MenuWork, action: suspend () -> Unit) {
        if (!state.value.editable) return
        mutableState.update { it.copy(work = work, error = null, canRetryPhoto = false, rejectedLines = emptyList()) }
        viewModelScope.launch {
            try {
                action()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val current = state.value.work
                val message = when {
                    e is ApiException && e.status == 409 -> "Menu đã thay đổi. Đóng và mở lại để sửa nhé."
                    e is ApiException && e.status == 429 -> "Đã đạt giới hạn đọc ảnh menu. Hãy thử lại sau hoặc dán menu."
                    current == MenuWork.Uploading -> "Chưa tải được ảnh menu. Thử lại hoặc chọn ảnh khác."
                    current == MenuWork.Extracting -> "Chưa đọc được menu. Thử lại, chọn ảnh khác hoặc dán menu."
                    else -> "Chưa lưu được menu. Kiểm tra kết nối rồi thử lại."
                }
                mutableState.update { it.copy(error = message, canRetryPhoto = current != MenuWork.Saving) }
            } finally {
                mutableState.update { it.copy(work = null) }
            }
        }
    }
}
