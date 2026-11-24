package app.moomoo.shared

import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.engine.HttpClientEngine
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.client.plugins.defaultRequest
import io.ktor.client.request.get
import io.ktor.serialization.kotlinx.json.json
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Talks to the MooMoo API (apps/web). One instance per app. */
class ApiClient(
    baseUrl: String,
    engine: HttpClientEngine = platformHttpEngine(),
) {
    private val http =
        HttpClient(engine) {
            expectSuccess = true
            install(ContentNegotiation) {
                json(Json { ignoreUnknownKeys = true })
            }
            install(HttpTimeout) {
                requestTimeoutMillis = 15_000
            }
            defaultRequest { url(baseUrl.trimEnd('/') + "/") }
        }

    suspend fun health(): Health = http.get("api/health").body()
}

@Serializable
data class Health(
    val ok: Boolean,
    val region: String? = null,
    val database: Boolean = false,
    val storage: String? = null,
    val ai: String? = null,
)

/** OkHttp on Android, NSURLSession on iOS. */
expect fun platformHttpEngine(): HttpClientEngine
