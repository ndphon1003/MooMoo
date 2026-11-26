package app.moomoo.app

import androidx.compose.ui.window.ComposeUIViewController
import app.moomoo.shared.core.session.KeychainSessionStorage

/** Called from the Swift app: `MainViewControllerKt.MainViewController(apiBaseUrl: "...")`. */
fun MainViewController(
    apiBaseUrl: String,
    demoPassword: String = "",
) = ComposeUIViewController { App(apiBaseUrl, demoPassword, KeychainSessionStorage()) }
