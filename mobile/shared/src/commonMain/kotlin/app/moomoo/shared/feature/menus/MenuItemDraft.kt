package app.moomoo.shared.feature.menus

import app.moomoo.shared.core.money.Vnd
import kotlinx.serialization.Serializable

private const val MaxPrice: Vnd = 1_000_000_000

/** Body of POST /menus/{menuId}/items. Money is whole đồng. */
@Serializable
data class MenuItemInput(
    val name: String,
    val basePrice: Long,
    val options: List<MenuOptionInput> = emptyList(),
)

@Serializable
data class MenuOptionInput(
    val optionType: String,
    val name: String,
    val additionalPrice: Long,
)

/** Body of PATCH /menus/{menuId}/items/{itemId}: null fields are left out and stay unchanged. */
@Serializable
data class MenuItemPatch(
    val name: String? = null,
    val basePrice: Long? = null,
    val options: List<MenuOptionInput>? = null,
) {
    val isEmpty: Boolean get() = name == null && basePrice == null && options == null
}

/** The kinds of option a dish can have, with the label the app shows. */
enum class MenuOptionType(val apiValue: String, val label: String) {
    Size("SIZE", "Size"),
    Topping("TOPPING", "Topping"),
    Customization("CUSTOMIZATION", "Tùy chọn"),
    ;

    companion object {
        fun from(apiValue: String): MenuOptionType = entries.firstOrNull { it.apiValue == apiValue } ?: Customization
    }
}

data class MenuOptionDraft(
    val type: MenuOptionType = MenuOptionType.Size,
    val name: String = "",
    val price: String = "",
)

/** Field problems shown under the inputs; all null/empty means the draft can be saved. */
data class MenuItemDraftErrors(
    val name: String? = null,
    val price: String? = null,
    val options: Map<Int, String> = emptyMap(),
) {
    val isValid: Boolean get() = name == null && price == null && options.isEmpty()
}

/**
 * What the user is typing in the dish editor. Prices are kept as text so "35k" or "35.000" can be
 * typed freely; [parseVnd] turns them into whole đồng.
 */
data class MenuItemDraft(
    val name: String = "",
    val price: String = "",
    val options: List<MenuOptionDraft> = emptyList(),
) {
    fun validate(): MenuItemDraftErrors {
        val optionErrors = mutableMapOf<Int, String>()
        val seen = mutableSetOf<Pair<MenuOptionType, String>>()
        options.forEachIndexed { index, option ->
            val key = option.type to cleanText(option.name).lowercase()
            when {
                cleanText(option.name).isEmpty() -> "Nhập tên tùy chọn"
                parseVnd(option.price) == null -> "Giá thêm chưa hợp lệ"
                !seen.add(key) -> "Tùy chọn bị trùng"
                else -> null
            }?.let { optionErrors[index] = it }
        }
        return MenuItemDraftErrors(
            name = if (cleanText(name).isEmpty()) "Nhập tên món" else null,
            price = if (parseVnd(price) == null) "Nhập giá, ví dụ 35000 hoặc 35k" else null,
            options = optionErrors,
        )
    }

    /** The new dish to send, or null while the draft is invalid. */
    fun toInput(): MenuItemInput? {
        if (!validate().isValid) return null
        return MenuItemInput(cleanText(name), checkNotNull(parseVnd(price)), optionInputs())
    }

    /** Only what changed compared with [original]; null while the draft is invalid. */
    fun patchFrom(original: MenuCatalogItem): MenuItemPatch? {
        val input = toInput() ?: return null
        val before = from(original)
        val oldOptions = before.optionInputs()
        return MenuItemPatch(
            name = input.name.takeIf { it != cleanText(original.name) },
            basePrice = input.basePrice.takeIf { it != original.basePrice.toLongOrNull() },
            options = input.options.takeIf { it != oldOptions },
        )
    }

    private fun optionInputs() = options.map {
        MenuOptionInput(it.type.apiValue, cleanText(it.name), checkNotNull(parseVnd(it.price)))
    }

    companion object {
        /** Starts editing an existing dish with its active options. */
        fun from(item: MenuCatalogItem) = MenuItemDraft(
            name = item.name,
            price = item.basePrice,
            options = item.options.filter { it.isAvailable }.map {
                MenuOptionDraft(MenuOptionType.from(it.optionType), it.name, it.additionalPrice)
            },
        )
    }
}

private fun cleanText(text: String) = text.trim().replace(Regex("\\s+"), " ")

/**
 * "35000", "35.000", "35,000 đ", "35 000₫" and "35k" are all 35 000 đồng.
 * Returns null for anything else, negative amounts, or more than one billion.
 */
fun parseVnd(text: String): Vnd? {
    var value = text.trim().lowercase().removeSuffix("₫").removeSuffix("đ").removeSuffix("vnd").trim()
    val thousands = value.endsWith("k")
    if (thousands) value = value.removeSuffix("k").trim()
    value = value.replace(".", "").replace(",", "").replace(" ", "")
    if (value.isEmpty() || value.length > 10 || !value.all { it.isDigit() }) return null
    val amount = value.toLong() * if (thousands) 1000 else 1
    return amount.takeIf { it <= MaxPrice }
}
