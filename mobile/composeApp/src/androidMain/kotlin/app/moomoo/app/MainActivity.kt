package app.moomoo.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import app.moomoo.shared.core.session.AndroidSessionStorage

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContent {
            App(
                apiBaseUrl = BuildConfig.API_BASE_URL,
                demoPassword = BuildConfig.DEMO_PASSWORD,
                sessionStorage = AndroidSessionStorage(applicationContext),
            )
        }
    }
}
