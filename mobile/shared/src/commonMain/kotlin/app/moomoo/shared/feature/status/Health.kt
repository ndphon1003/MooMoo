package app.moomoo.shared.feature.status

import kotlinx.serialization.Serializable

/** Response of GET /api/health. */
@Serializable
data class Health(
    val ok: Boolean,
    val region: String? = null,
    val database: Boolean = false,
    val storage: String? = null,
    val ai: String? = null,
)
