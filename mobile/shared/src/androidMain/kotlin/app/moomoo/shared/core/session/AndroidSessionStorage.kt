package app.moomoo.shared.core.session

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Keeps the session in app-private SharedPreferences, encrypted with AES-GCM under a key that never
 * leaves the Android Keystore. Uninstalling the app removes both.
 */
class AndroidSessionStorage(context: Context) : SessionStorage {
    private val prefs = context.applicationContext.getSharedPreferences("moomoo_session", Context.MODE_PRIVATE)

    override fun load(): Session? {
        val stored = prefs.getString(KEY, null) ?: return null
        val plain = runCatching { decrypt(stored) }.getOrNull()
        return decodeSession(plain)
    }

    override fun save(session: Session) {
        prefs.edit().putString(KEY, encrypt(session.encode())).apply()
    }

    override fun clear() {
        prefs.edit().remove(KEY).apply()
    }

    private fun key(): SecretKey {
        val keyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        (keyStore.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val spec =
            KeyGenParameterSpec
                .Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE).apply { init(spec) }.generateKey()
    }

    // Stored as base64(iv) + ":" + base64(ciphertext).
    private fun encrypt(plain: String): String {
        val cipher = Cipher.getInstance(TRANSFORMATION).apply { init(Cipher.ENCRYPT_MODE, key()) }
        val sealed = cipher.doFinal(plain.encodeToByteArray())
        return b64(cipher.iv) + ":" + b64(sealed)
    }

    private fun decrypt(stored: String): String {
        val (iv, sealed) = stored.split(":", limit = 2).map { Base64.decode(it, Base64.NO_WRAP) }
        val cipher = Cipher.getInstance(TRANSFORMATION).apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv)) }
        return cipher.doFinal(sealed).decodeToString()
    }

    private fun b64(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.NO_WRAP)

    private companion object {
        const val KEY = "session"
        const val KEYSTORE = "AndroidKeyStore"
        const val ALIAS = "moomoo_session_key"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
    }
}

internal actual fun currentTimeMillis(): Long = System.currentTimeMillis()
