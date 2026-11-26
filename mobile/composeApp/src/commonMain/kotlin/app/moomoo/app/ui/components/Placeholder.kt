package app.moomoo.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.moomoo.app.navigation.PocScreen

/** A way out of a placeholder screen: a label and what tapping it does. */
data class PlaceholderLink(val label: String, val onClick: () -> Unit)

/**
 * Body of a screen that is not built yet: which POC screen(s) it shows, the feature folder and tasks,
 * buttons to the next screens so the whole flow can be clicked through, and the bottom sheets it opens
 * ([sheetActions] = the sheet's main button, e.g. 21 Chuyển tiền → 22).
 * Replace with the real UI when you take the task; keep the navigation calls.
 */
@Composable
fun PlaceholderBody(
    screens: List<PocScreen>,
    links: List<PlaceholderLink> = emptyList(),
    sheets: List<PocScreen> = emptyList(),
    sheetActions: Map<PocScreen, PlaceholderLink> = emptyMap(),
    modifier: Modifier = Modifier,
    extra: @Composable ColumnScope.() -> Unit = {},
) {
    var openSheet by rememberSaveable { mutableStateOf<PocScreen?>(null) }

    Column(
        modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .verticalScroll(rememberScrollState())
            .padding(16.dp)
            .navigationBarsPadding(),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        screens.forEach { PocInfoCard(it) }
        extra()
        if (links.isNotEmpty()) {
            SectionHeader("Đi tới")
            links.forEach { link ->
                Button(onClick = link.onClick, modifier = Modifier.fillMaxWidth()) { Text(link.label) }
            }
        }
        if (sheets.isNotEmpty()) {
            SectionHeader("Sheet mở từ màn này")
            sheets.forEach { sheet ->
                FilledTonalButton(onClick = { openSheet = sheet }, modifier = Modifier.fillMaxWidth()) {
                    Text("${sheet.code} · ${sheet.title}")
                }
            }
        }
    }

    openSheet?.let { sheet ->
        val action = sheetActions[sheet]
        PlaceholderSheet(
            sheet,
            onDismiss = { openSheet = null },
            primaryAction = action?.let { PlaceholderLink(it.label) { openSheet = null; it.onClick() } },
        )
    }
}

/** Card that says which POC screen this is and which tasks build it. */
@Composable
fun PocInfoCard(screen: PocScreen) {
    MooCard {
        Text("Màn ${screen.code} · ${screen.title}", style = MaterialTheme.typography.titleMedium)
        Text(
            "Thiết kế: docs/screens/${screen.image}",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Text(
            "Code: feature/${screen.feature} · Task: ${screen.tasks.joinToString()}",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/** Bottom sheet placeholder (06, 07, 10, 14, 17, 19, 21, 23). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PlaceholderSheet(
    screen: PocScreen,
    onDismiss: () -> Unit,
    primaryAction: PlaceholderLink? = null,
) {
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = MaterialTheme.colorScheme.surface) {
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(screen.title, style = MaterialTheme.typography.titleLarge)
            Text(
                "Sheet ${screen.code} · docs/screens/${screen.image}\nCode: feature/${screen.feature} · Task: ${screen.tasks.joinToString()}",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Button(onClick = primaryAction?.onClick ?: onDismiss, modifier = Modifier.fillMaxWidth()) {
                Text(primaryAction?.label ?: "Đóng")
            }
        }
    }
}
