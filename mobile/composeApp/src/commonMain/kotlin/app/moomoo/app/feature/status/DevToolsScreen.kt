package app.moomoo.app.feature.status

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.moomoo.app.ui.components.MooTopBar
import app.moomoo.shared.feature.status.ServerStatusRepository

/** For developers and testers: is the API reachable. */
@Composable
fun DevToolsScreen(
    repository: ServerStatusRepository,
    apiBaseUrl: String,
    onBack: (() -> Unit)?,
) {
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        MooTopBar("Công cụ cho dev", onBack = onBack)
        LazyColumn(Modifier.padding(horizontal = 16.dp)) {
            item { StatusScreen(repository, apiBaseUrl) }
        }
    }
}
