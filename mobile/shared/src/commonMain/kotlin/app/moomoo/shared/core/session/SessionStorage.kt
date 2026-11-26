package app.moomoo.shared.core.session

import kotlinx.serialization.json.Json

/**
 * Where [SessionStore] keeps the signed-in session between app launches.
 * Android: [AndroidSessionStorage] (encrypted with a Keystore key). iOS: [KeychainSessionStorage].
 */
interface SessionStorage {
    fun load(): Session?

    fun save(session: Session)

    fun clear()
}

/** Forgets everything when the app closes. Used in tests and previews. */
class InMemorySessionStorage : SessionStorage {
    private var saved: Session? = null

    override fun load(): Session? = saved

    override fun save(session: Session) {
        saved = session
    }

    override fun clear() {
        saved = null
    }
}

internal val SessionJson = Json { ignoreUnknownKeys = true }

internal fun Session.encode(): String = SessionJson.encodeToString(Session.serializer(), this)

/** A value from an older app version or a damaged store reads as "not signed in". */
internal fun decodeSession(raw: String?): Session? =
    raw?.let { runCatching { SessionJson.decodeFromString(Session.serializer(), it) }.getOrNull() }

internal expect fun currentTimeMillis(): Long
