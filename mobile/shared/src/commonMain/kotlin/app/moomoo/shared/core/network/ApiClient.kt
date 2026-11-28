package app.moomoo.shared.core.network

import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.engine.HttpClientEngine
import io.ktor.client.plugins.HttpResponseValidator
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.plugins.ResponseException
import io.ktor.client.plugins.api.createClientPlugin
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.client.plugins.defaultRequest
import io.ktor.client.plugins.timeout
import io.ktor.client.request.delete
import io.ktor.client.request.get
import io.ktor.client.request.patch
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.request.forms.MultiPartFormDataContent
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.contentType
import io.ktor.serialization.kotlinx.json.json
import kotlinx.serialization.json.Json

/**
 * The one HTTP client for the MooMoo API (apps/api). One instance per app, created in AppContainer.
 * It knows nothing about features: each feature's repository calls [get] / [post] / [patch] / [delete]
 * with its own paths and models.
 *
 * - Every request carries `Authorization: Bearer <token>` while [authToken] returns one (see SessionStore).
 * - A 401 calls [onUnauthorized] (the app signs out: the token expired or was rejected), except from
 *   `api/auth/...`: there it means a wrong password, and the current member stays signed in.
 * - A non-2xx answer becomes [ApiException] with the API's `{ error: { code, message } }`
 *   (apps/api/src/lib/http.ts), so screens can show the server's message.
 */
class ApiClient(
    baseUrl: String,
    engine: HttpClientEngine = platformHttpEngine(),
    private val onUnauthorized: () -> Unit = {},
    // Last, so tests can pass it as a trailing lambda.
    private val authToken: () -> String? = { null },
) {
    @PublishedApi
    internal val http =
        HttpClient(engine) {
            expectSuccess = true
            install(ContentNegotiation) { json(ApiJson) }
            install(HttpTimeout) { requestTimeoutMillis = 15_000 }
            install(
                createClientPlugin("MooMooAuth") {
                    onRequest { request, _ ->
                        authToken()?.let { request.headers[HttpHeaders.Authorization] = "Bearer $it" }
                    }
                },
            )
            HttpResponseValidator {
                handleResponseExceptionWithRequest { cause, request ->
                    if (cause is ResponseException) {
                        val error = cause.toApiException()
                        val checksCredentials = request.url.encodedPath.contains("/api/auth/")
                        if (error.isUnauthorized && !checksCredentials) onUnauthorized()
                        throw error
                    }
                }
            }
            defaultRequest { url(baseUrl.trimEnd('/') + "/") }
        }

    /** GET [path] (relative, e.g. "api/health") and decode the JSON body as [T]. */
    suspend inline fun <reified T> get(path: String): T = http.get(path).body()

    /** POST [body] as JSON to [path] and decode the response as [T]. */
    suspend inline fun <reified B, reified T> post(
        path: String,
        body: B,
        timeoutMillis: Long? = null,
    ): T =
        http
            .post(path) {
                contentType(ContentType.Application.Json)
                setBody(body)
                if (timeoutMillis != null) {
                    timeout {
                        requestTimeoutMillis = timeoutMillis
                        socketTimeoutMillis = timeoutMillis
                    }
                }
            }.body()

    /** POST a multipart body with its generated boundary, using the normal API authentication. */
    suspend inline fun <reified T> postForm(path: String, form: MultiPartFormDataContent): T =
        http.post(path) { setBody(form) }.body()

    /** PATCH [body] as JSON to [path] and decode the response as [T]. */
    suspend inline fun <reified B, reified T> patch(
        path: String,
        body: B,
    ): T =
        http
            .patch(path) {
                contentType(ContentType.Application.Json)
                setBody(body)
            }.body()

    /** DELETE [path] and decode the response as [T]. */
    suspend inline fun <reified T> delete(path: String): T = http.delete(path).body()
}

/** JSON settings shared by the client and tests: extra fields from the server are ignored. */
val ApiJson = Json { ignoreUnknownKeys = true }

private suspend fun ResponseException.toApiException(): ApiException {
    val status = response.status.value
    val error = runCatching { ApiJson.decodeFromString<ErrorBody>(response.bodyAsText()).error }.getOrNull()
    return ApiException(
        status = status,
        code = error?.code ?: "http_$status",
        message = error?.message ?: response.status.description,
    )
}

/** The built-in Android engine on Android, NSURLSession on iOS. */
expect fun platformHttpEngine(): HttpClientEngine
