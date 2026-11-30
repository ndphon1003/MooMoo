package app.moomoo.app.feature.menus

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.moomoo.shared.core.network.ApiException
import app.moomoo.shared.feature.menus.MenuCatalogItem
import app.moomoo.shared.feature.menus.MenuItemDraft
import app.moomoo.shared.feature.menus.MenuItemDraftErrors
import app.moomoo.shared.feature.menus.MenuOptionDraft
import app.moomoo.shared.feature.menus.MenuOptionType
import app.moomoo.shared.feature.menus.MenuRepository
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

internal enum class MenuItemOutcome { Saved, Removed, Unchanged }

internal data class MenuItemEditorState(
    val draft: MenuItemDraft,
    /** Field errors appear only after the first save attempt, so an empty form does not shout. */
    val errors: MenuItemDraftErrors = MenuItemDraftErrors(),
    val busy: Boolean = false,
    val error: String? = null,
    val outcome: MenuItemOutcome? = null,
)

/** Add a dish to a ready menu, or edit/remove one dish. Repository changes reach ViewMenuSheet via its Flow. */
internal class MenuItemEditorViewModel(
    private val menus: MenuRepository,
    private val planId: String,
    private val menuId: String,
    private val original: MenuCatalogItem?,
) : ViewModel() {
    private val mutableState = MutableStateFlow(
        MenuItemEditorState(original?.let(MenuItemDraft::from) ?: MenuItemDraft()),
    )
    val state = mutableState.asStateFlow()
    private var triedSaving = false

    val isNew: Boolean get() = original == null
    val hasChanges: Boolean
        get() = state.value.draft != (original?.let(MenuItemDraft::from) ?: MenuItemDraft())

    fun edit(change: (MenuItemDraft) -> MenuItemDraft) {
        mutableState.update {
            val draft = change(it.draft)
            it.copy(draft = draft, errors = if (triedSaving) draft.validate() else it.errors, error = null)
        }
    }

    fun addOption(type: MenuOptionType) = edit { it.copy(options = it.options + MenuOptionDraft(type)) }

    fun updateOption(index: Int, option: MenuOptionDraft) = edit {
        it.copy(options = it.options.mapIndexed { i, old -> if (i == index) option else old })
    }

    fun removeOption(index: Int) = edit { it.copy(options = it.options.filterIndexed { i, _ -> i != index }) }

    fun save() {
        triedSaving = true
        val draft = state.value.draft
        val errors = draft.validate()
        mutableState.update { it.copy(errors = errors) }
        if (!errors.isValid || state.value.busy) return
        val item = original
        if (item == null) {
            val input = checkNotNull(draft.toInput())
            run(MenuItemOutcome.Saved) { menus.addItem(planId, menuId, input) }
        } else {
            val patch = checkNotNull(draft.patchFrom(item))
            if (patch.isEmpty) mutableState.update { it.copy(outcome = MenuItemOutcome.Unchanged) }
            else run(MenuItemOutcome.Saved) { menus.updateItem(planId, menuId, item.id, patch) }
        }
    }

    fun remove() {
        val item = original ?: return
        if (state.value.busy) return
        run(MenuItemOutcome.Removed) { menus.removeItem(planId, menuId, item.id) }
    }

    private fun run(outcome: MenuItemOutcome, action: suspend () -> Unit) {
        mutableState.update { it.copy(busy = true, error = null) }
        viewModelScope.launch {
            try {
                action()
                mutableState.update { it.copy(outcome = outcome) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val message = when {
                    e is ApiException && e.status == 409 && e.message?.contains("100") == true ->
                        "Menu đã đủ 100 món. Xóa bớt món rồi thêm lại nhé."
                    e is ApiException && e.status == 409 ->
                        "Plan hoặc đơn nháp vừa thay đổi. Đóng rồi mở lại menu để sửa tiếp."
                    e is ApiException && e.status == 404 -> "Món này không còn trong menu."
                    e is ApiException && e.status == 400 -> "Thông tin món chưa hợp lệ. Kiểm tra tên, giá và tùy chọn."
                    else -> "Chưa lưu được. Kiểm tra kết nối rồi thử lại."
                }
                mutableState.update { it.copy(error = message) }
            } finally {
                mutableState.update { it.copy(busy = false) }
            }
        }
    }
}
