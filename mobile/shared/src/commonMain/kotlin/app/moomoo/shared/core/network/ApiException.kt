package app.moomoo.shared.core.network

import kotlinx.serialization.Serializable

/**
 * The API answered with an error. [code] is the API's machine-readable code (`not_found`, `conflict`…),
 * [message] is safe to show the user.
 */
class ApiException(
    val status: Int,
    val code: String,
    override val message: String,
) : Exception(message) {
    val isUnauthorized: Boolean get() = status == 401
}

/** `{ "error": { "code": "...", "message": "..." } }` from route() in apps/api/src/lib/http.ts. */
@Serializable
internal data class ErrorBody(val error: Detail) {
    @Serializable
    data class Detail(val code: String, val message: String)
}
