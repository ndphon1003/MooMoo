package app.moomoo.app.feature.menus

import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.moomoo.shared.core.money.formatVnd
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.moomoo.shared.feature.menus.MenuCatalogItem
import app.moomoo.shared.feature.menus.MenuRepository
import app.moomoo.shared.feature.menus.PlanMenu
import app.moomoo.app.ui.components.MooGlyph
import app.moomoo.app.ui.components.MooIcon
import kotlinx.coroutines.CancellationException

internal expect fun decodeMenuImage(bytes: ByteArray): ImageBitmap?

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ViewMenuSheet(
    planId: String,
    menus: MenuRepository,
    canEdit: Boolean,
    showUpdated: Boolean,
    onDismiss: () -> Unit,
    onEdit: (PlanMenu) -> Unit,
) {
    // Item edits refresh the repository, so the list below updates as soon as a dish is saved.
    val catalog by menus.observe(planId).collectAsStateWithLifecycle(null)
    var error by remember { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    var editing by remember { mutableStateOf<Pair<PlanMenu, MenuCatalogItem?>?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    var editCount by remember { mutableIntStateOf(0) }
    LaunchedEffect(planId, attempt) {
        error = false
        try {
            menus.refresh(planId)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            error = true
        }
    }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = MaterialTheme.colorScheme.surface,
    ) {
        Column(Modifier.fillMaxWidth().fillMaxHeight(0.9f)) {
            Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Menu của plan", Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
                IconButton(onClick = onDismiss, modifier = Modifier.semantics { contentDescription = "Đóng menu" }) {
                    MooIcon(MooGlyph.Close, MaterialTheme.colorScheme.onSurface, 21.dp)
                }
            }
            (notice ?: if (showUpdated) "Đã cập nhật menu" else null)?.let {
                Text(it, Modifier.padding(horizontal = 20.dp).semantics { liveRegion = LiveRegionMode.Polite }, color = MaterialTheme.colorScheme.primary)
            }
            when {
                error && catalog == null -> Column(Modifier.padding(20.dp)) {
                    Text("Chưa tải được menu. Kiểm tra kết nối rồi thử lại.")
                    TextButton(onClick = { attempt++ }) { Text("Thử lại") }
                }
                catalog == null -> CircularProgressIndicator(Modifier.padding(20.dp))
                else -> {
                    val ready = catalog!!.menus.filter { it.processingStatus == "READY" }
                    val linked = ready.flatMap { it.sourceImageIds }.toSet()
                    val legacy = catalog!!.images.filter { it.id !in linked }
                    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                        if (ready.isEmpty()) item { Text("Plan chưa có menu.") }
                        items(ready, key = { it.id }) { menu ->
                            Surface(shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.surfaceVariant) {
                                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                        Text(menu.merchantName ?: "Menu", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                                        if (canEdit) TextButton(onClick = { onEdit(menu) }) { Text("Thay menu") }
                                    }
                                    menu.rawText?.let {
                                        Text("Nội dung gốc", fontWeight = FontWeight.SemiBold)
                                        Text(it, style = MaterialTheme.typography.bodyMedium)
                                    }
                                    if (menu.sourceImageIds.isNotEmpty()) {
                                        Text("Ảnh gốc", fontWeight = FontWeight.SemiBold)
                                        menu.sourceImageIds.forEach { imageId -> MenuPhoto(planId, imageId, menus) }
                                    } else if (menu.sourceType == "IMAGE") {
                                        Text("Ảnh cũ chưa được liên kết với menu này. Xem ảnh đã tải ở bên dưới.", style = MaterialTheme.typography.bodySmall)
                                    }
                                    HorizontalDivider()
                                    Text("Danh sách món", fontWeight = FontWeight.SemiBold)
                                    if (canEdit) {
                                        Text(
                                            "Chạm vào món để sửa tên, giá, size hoặc topping.",
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        )
                                    }
                                    menu.items.filter { it.isAvailable }.forEach { item ->
                                        MenuItemRow(item, canEdit) { notice = null; editCount++; editing = menu to item }
                                    }
                                    if (canEdit) {
                                        OutlinedButton(
                                            onClick = { notice = null; editCount++; editing = menu to null },
                                            modifier = Modifier.fillMaxWidth(),
                                            shape = RoundedCornerShape(12.dp),
                                        ) {
                                            MooIcon(MooGlyph.Plus, MaterialTheme.colorScheme.primary, 16.dp)
                                            Text("Thêm món", Modifier.padding(start = 6.dp), color = MaterialTheme.colorScheme.onSurface)
                                        }
                                    }
                                }
                            }
                        }
                        if (legacy.isNotEmpty()) {
                            item { Text("Ảnh đã tải trong plan", style = MaterialTheme.typography.titleMedium) }
                            items(legacy, key = { "legacy-${it.id}" }) { MenuPhoto(planId, it.id, menus) }
                        }
                    }
                }
            }
        }
    }
    editing?.takeIf { canEdit }?.let { (menu, item) ->
        EditMenuItemSheet(
            planId = planId,
            menuId = menu.id,
            item = item,
            menus = menus,
            session = editCount,
            onDismiss = { editing = null },
            onDone = { outcome ->
                editing = null
                notice = when (outcome) {
                    MenuItemOutcome.Saved -> if (item == null) "Đã thêm món vào menu" else "Đã lưu “${item.name}”"
                    MenuItemOutcome.Removed -> "Đã xóa “${item?.name.orEmpty()}” khỏi menu"
                    MenuItemOutcome.Unchanged -> null
                }
            },
        )
    }
}

@Composable
private fun MenuItemRow(item: MenuCatalogItem, canEdit: Boolean, onEdit: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val rowModifier = if (canEdit) {
        Modifier.clickable(onClickLabel = "Sửa ${item.name}", role = Role.Button, onClick = onEdit)
    } else Modifier
    Row(
        rowModifier.fillMaxWidth().heightIn(min = 44.dp).padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Column(Modifier.weight(1f)) {
            Text(item.name)
            item.options.filter { it.isAvailable }.forEach { option ->
                val amount = option.additionalPrice.toLongOrNull()?.formatVnd() ?: option.additionalPrice
                Text("${option.name} · +$amount", style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
            }
        }
        Text(item.basePrice.toLongOrNull()?.formatVnd() ?: item.basePrice, fontWeight = FontWeight.SemiBold)
        if (canEdit) MooIcon(MooGlyph.Right, colors.onSurfaceVariant, 14.dp)
    }
}

@Composable
private fun MenuPhoto(planId: String, imageId: String, menus: MenuRepository) {
    var image by remember(imageId) { mutableStateOf<ImageBitmap?>(null) }
    var failed by remember(imageId) { mutableStateOf(false) }
    LaunchedEffect(planId, imageId) {
        try {
            image = decodeMenuImage(menus.image(planId, imageId))
            failed = image == null
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            failed = true
        }
    }
    when {
        image != null -> Image(image!!, contentDescription = "Ảnh menu", modifier = Modifier.fillMaxWidth().heightIn(max = 480.dp), contentScale = ContentScale.Fit)
        failed -> Text("Không tải được ảnh menu.", style = MaterialTheme.typography.bodySmall)
        else -> CircularProgressIndicator(Modifier.size(24.dp))
    }
}
