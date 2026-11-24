package app.moomoo.shared.core.network

import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.engine.HttpClientEngine
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.client.plugins.defaultRequest
import io.ktor.client.request.get
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.http.ContentType
import io.ktor.http.contentType
import io.ktor.serialization.kotlinx.json.json
import kotlinx.serialization.json.Json

/**
 * The one HTTP client for the MooMoo API (apps/api). One instance per app, created in AppContainer.
 * It knows nothing about features: each feature's repository calls [get] / [post] with its own paths and models.
 */
class ApiClient(
    baseUrl: String,
    engine: HttpClientEngine = platformHttpEngine(),
) {
    @PublishedApi
    internal val http =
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

    /** GET [path] (relative, e.g. "api/health") and decode the JSON body as [T]. */
    suspend inline fun <reified T> get(path: String): T = http.get(path).body()

    /** POST [body] as JSON to [path] and decode the response as [T]. */
    suspend inline fun <reified B, reified T> post(
        path: String,
        body: B,
    ): T =
        http
            .post(path) {
                contentType(ContentType.Application.Json)
                setBody(body)
            }.body()
}

/** The built-in Android engine on Android, NSURLSession on iOS. */
expect fun platformHttpEngine(): HttpClientEngine
