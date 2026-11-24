package app.moomoo.app

import androidx.compose.ui.window.ComposeUIViewController

/** Called from the Swift app: `MainViewControllerKt.MainViewController(apiBaseUrl: "...")`. */
fun MainViewController(apiBaseUrl: String) = ComposeUIViewController { App(apiBaseUrl) }
