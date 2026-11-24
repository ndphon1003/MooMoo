package app.moomoo.shared.core.network

import io.ktor.client.engine.HttpClientEngine
import io.ktor.client.engine.android.Android

// The built-in Android engine (HttpURLConnection) avoids pulling in OkHttp 5, which needs compileSdk 37.
actual fun platformHttpEngine(): HttpClientEngine = Android.create()
