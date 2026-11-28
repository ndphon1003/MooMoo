package app.moomoo.app

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import app.moomoo.shared.core.session.AndroidSessionStorage
import kotlinx.coroutines.flow.MutableStateFlow

class MainActivity : ComponentActivity() {
    /** GR-03: `moomoo://join/K7QM2XPD` from the invite page; the app opens the join screen. */
    private val inviteLink = MutableStateFlow<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        // Not again after a rotation: the join screen is already open then.
        if (savedInstanceState == null) takeInvite(intent)
        setContent {
            App(
                apiBaseUrl = BuildConfig.API_BASE_URL,
                demoPassword = BuildConfig.DEMO_PASSWORD,
                sessionStorage = AndroidSessionStorage(applicationContext),
                inviteLink = inviteLink,
            )
        }
    }

    // launchMode singleTask: a link opened while the app runs comes here instead of a second copy.
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        takeInvite(intent)
    }

    private fun takeInvite(intent: Intent?) {
        val uri = intent?.data ?: return
        if (intent.action == Intent.ACTION_VIEW && uri.scheme == "moomoo" && uri.host == "join") {
            inviteLink.value = uri.toString()
        }
    }
}
