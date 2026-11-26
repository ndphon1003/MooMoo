package app.moomoo.shared.core.session

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class SessionStoreTest {
    private val vu = Session("u-vu", "Vũ", "jwt", expiresAtMillis = 10_000)

    @Test
    fun aNewStoreRestoresTheSavedSession() {
        val storage = InMemorySessionStorage()
        SessionStore(storage) { 1_000 }.signIn(vu)

        val reopened = SessionStore(storage) { 2_000 }

        assertEquals(vu, reopened.current.value)
        assertEquals("jwt", reopened.token)
    }

    @Test
    fun anExpiredSessionIsDroppedOnStart() {
        val storage = InMemorySessionStorage()
        storage.save(vu)

        val reopened = SessionStore(storage) { 10_000 }

        assertNull(reopened.current.value)
        assertNull(storage.load())
    }

    @Test
    fun aSessionWithoutExpiryIsKept() {
        val storage = InMemorySessionStorage()
        storage.save(vu.copy(expiresAtMillis = 0))
        assertEquals("jwt", SessionStore(storage) { Long.MAX_VALUE }.token)
    }

    @Test
    fun signOutClearsTheStorage() {
        val storage = InMemorySessionStorage()
        val store = SessionStore(storage) { 0 }
        store.signIn(vu)
        store.signOut()
        assertNull(storage.load())
        assertNull(SessionStore(storage) { 0 }.current.value)
    }

    @Test
    fun aDamagedValueReadsAsSignedOut() {
        assertNull(decodeSession("not json"))
        assertEquals(vu, decodeSession(vu.encode()))
    }
}
