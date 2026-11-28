package app.moomoo.app.feature.plans

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.moomoo.shared.core.network.ApiException
import app.moomoo.shared.feature.plans.ChatMessage
import app.moomoo.shared.feature.plans.Conversation
import app.moomoo.shared.feature.plans.PlanRepository
import kotlin.uuid.Uuid
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

data class ChatState(
    val messages: List<ChatMessage> = emptyList(),
    val myMemberId: String? = null,
    val loading: Boolean = true,
    val olderCursor: String? = null,
    val loadingOlder: Boolean = false,
    val readError: String? = null,
    val closed: Boolean = false,
    val draft: String = "",
    val sending: Boolean = false,
    val sendError: String? = null,
)

class ChatViewModel(
    private val plans: PlanRepository,
    private val conversation: Conversation,
) : ViewModel() {
    private val mutableState = MutableStateFlow(ChatState())
    val state = mutableState.asStateFlow()
    private val polling = Mutex()
    private var after: String? = null
    private var loaded = false
    private var pendingMessageId: String? = null

    suspend fun follow() {
        while (currentCoroutineContext().isActive && !state.value.closed) {
            val waiting = loaded
            val live = refresh(wait = waiting)
            if (!live && (waiting || state.value.readError != null)) delay(2_000)
        }
    }

    fun retry() {
        viewModelScope.launch { refresh() }
    }

    private suspend fun refresh(wait: Boolean = false): Boolean = polling.withLock {
        try {
            var live: Boolean
            do {
                val cursor = after
                val page = plans.messages(conversation, after = cursor, wait = wait)
                after = page.messages.lastOrNull()?.id ?: cursor
                loaded = true
                live = page.live
                mutableState.update {
                    it.copy(
                        messages = merge(it.messages, page.messages),
                        myMemberId = page.myMemberId,
                        loading = false,
                        olderCursor = if (cursor == null) page.olderCursor else it.olderCursor,
                        readError = null,
                    )
                }
            } while (page.hasMoreAfter)
            live
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (e is ApiException && e.code == "invalid_chat_cursor" && after != null) {
                after = null
                mutableState.update { it.copy(messages = emptyList(), olderCursor = null) }
            } else if (e is ApiException && e.status in listOf(403, 404)) {
                mutableState.value = ChatState(loading = false, closed = true, readError = "Bạn không thể mở cuộc trò chuyện này.")
            } else {
                mutableState.update { it.copy(loading = false, readError = "Chưa tải được tin nhắn. Kiểm tra kết nối rồi thử lại.") }
            }
            false
        }
    }

    fun loadOlder() {
        val snapshot = state.value
        val cursor = snapshot.olderCursor ?: return
        if (snapshot.loadingOlder || snapshot.closed) return
        mutableState.update { it.copy(loadingOlder = true, readError = null) }
        viewModelScope.launch {
            try {
                val page = plans.messages(conversation, before = cursor)
                mutableState.update {
                    if (it.closed) it else it.copy(messages = merge(it.messages, page.messages), olderCursor = page.olderCursor)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                mutableState.update { it.copy(readError = "Chưa tải được tin nhắn cũ.") }
            } finally {
                mutableState.update { it.copy(loadingOlder = false) }
            }
        }
    }

    fun editDraft(text: String) {
        if (state.value.sending || text.length > 2000) return
        pendingMessageId = null
        mutableState.update { it.copy(draft = text, sendError = null) }
    }

    fun send() {
        val snapshot = state.value
        if (snapshot.draft.isBlank() || snapshot.sending || snapshot.closed) return
        val id = pendingMessageId ?: Uuid.random().toString().also { pendingMessageId = it }
        mutableState.update { it.copy(sending = true, sendError = null) }
        viewModelScope.launch {
            try {
                val message = plans.send(conversation, snapshot.draft.trim(), id)
                pendingMessageId = null
                mutableState.update {
                    if (it.closed) it else it.copy(messages = merge(it.messages, listOf(message)), draft = "")
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val error = if (e is ApiException && e.code == "plan_closed") "Plan đã kết thúc." else "Chưa gửi được tin nhắn."
                mutableState.update { it.copy(sendError = error) }
            } finally {
                mutableState.update { it.copy(sending = false) }
            }
        }
    }

    private fun merge(current: List<ChatMessage>, received: List<ChatMessage>): List<ChatMessage> =
        if (received.isEmpty()) current else
            (current + received).associateBy { it.id }.values.sortedWith(compareBy({ it.createdAt }, { it.id }))
}
