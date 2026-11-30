package app.moomoo.app.feature.payments

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.moomoo.shared.core.network.ApiException
import app.moomoo.shared.feature.debts.DebtPair
import app.moomoo.shared.feature.debts.DebtRepository
import app.moomoo.shared.feature.debts.PaymentRepository
import app.moomoo.shared.feature.debts.PaymentResult
import app.moomoo.shared.feature.users.ProfileRepository
import app.moomoo.shared.feature.users.Wallet
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlin.uuid.ExperimentalUuidApi
import kotlin.uuid.Uuid

@OptIn(ExperimentalUuidApi::class)
internal fun newIdempotencyKey() = Uuid.random().toString()

internal fun paymentError(e: Exception) = when {
    e is ApiException && e.code == "insufficient_funds" -> "Ví MoMo không đủ tiền cho khoản này."
    e is ApiException && e.code == "debt_changed" -> "Công nợ vừa thay đổi. Đóng rồi mở lại để xem số mới."
    e is ApiException && e.status == 403 -> "Bạn không còn trong nhóm này."
    else -> "Chưa gửi được. Kiểm tra kết nối rồi thử lại."
}

/** The plans a debt comes from, for "Cho" and the default message. */
internal fun DebtPair.planTitles() = bills.filterNot { it.offset }.map { it.planTitle }.distinct().joinToString(", ")

internal data class TransferState(
    val loading: Boolean = true,
    val myMemberId: String? = null,
    val options: List<DebtPair> = emptyList(),
    val selected: DebtPair? = null,
    val message: String = "",
    val wallet: Wallet? = null,
    val busy: Boolean = false,
    val error: String? = null,
    val done: PaymentResult? = null,
) {
    val amount: Long get() = selected?.amount?.toLongOrNull() ?: 0L
    val notEnough: Boolean get() = wallet != null && wallet.balanceVnd < amount
}

/** Screen 21: pays the full net debt to one member from the simulated MoMo wallet. */
internal class TransferViewModel(
    private val debts: DebtRepository,
    private val payments: PaymentRepository,
    private val profiles: ProfileRepository,
    private val groupId: String,
    private val receiverMemberId: String?,
) : ViewModel() {
    private val mutable = MutableStateFlow(TransferState())
    val state = mutable.asStateFlow()

    /** One key per chosen debt, reused on retry, so a second tap or a retried timeout pays once. */
    private var key = newIdempotencyKey()

    init { load() }

    fun load() {
        mutable.update { it.copy(loading = true, error = null) }
        viewModelScope.launch {
            try {
                val details = debts.details(groupId)
                val mine = details.debts.filter { it.payer.memberId == details.myMemberId }
                val wallet = runCatching { profiles.wallet() }.getOrNull()
                val selected = mine.firstOrNull { it.receiver.memberId == receiverMemberId } ?: mine.singleOrNull()
                mutable.update {
                    it.copy(loading = false, myMemberId = details.myMemberId, options = mine, wallet = wallet)
                }
                selected?.let(::choose)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                mutable.update { it.copy(loading = false, error = "Không tải được công nợ. Thử lại nhé.") }
            }
        }
    }

    fun choose(debt: DebtPair) {
        key = newIdempotencyKey()
        mutable.update { it.copy(selected = debt, message = "Trả tiền ${debt.planTitles()}".trim(), error = null) }
    }

    fun editMessage(text: String) = mutable.update { it.copy(message = text.take(300)) }

    fun confirm() {
        val current = state.value
        val debt = current.selected ?: return
        if (current.busy || current.done != null || current.notEnough) return
        mutable.update { it.copy(busy = true, error = null) }
        viewModelScope.launch {
            try {
                val result = payments.transfer(groupId, debt.receiver.memberId, current.amount, current.message, key)
                mutable.update { it.copy(done = result) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                mutable.update { it.copy(error = paymentError(e)) }
            } finally {
                mutable.update { it.copy(busy = false) }
            }
        }
    }
}

internal data class RequestState(
    val loading: Boolean = true,
    val options: List<DebtPair> = emptyList(),
    val selected: Set<String> = emptySet(),
    val busy: Boolean = false,
    val error: String? = null,
    val sent: Int? = null,
) {
    val chosen: List<DebtPair> get() = options.filter { it.payer.memberId in selected }
    val total: Long get() = chosen.sumOf { it.amount.toLongOrNull() ?: 0L }
}

/** Screen 19: asks the chosen members who owe the caller to pay their net debt. */
internal class RequestPaymentViewModel(
    private val debts: DebtRepository,
    private val payments: PaymentRepository,
    private val groupId: String,
    private val planId: String?,
    private val onlyPayer: String?,
) : ViewModel() {
    private val mutable = MutableStateFlow(RequestState())
    val state = mutable.asStateFlow()

    init { load() }

    fun load() {
        mutable.update { it.copy(loading = true, error = null) }
        viewModelScope.launch {
            try {
                val details = debts.details(groupId)
                val owed = details.debts.filter { it.receiver.memberId == details.myMemberId }
                val preselected = owed.map { it.payer.memberId }.filter { onlyPayer == null || it == onlyPayer }.toSet()
                mutable.update { it.copy(loading = false, options = owed, selected = preselected) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                mutable.update { it.copy(loading = false, error = "Không tải được công nợ. Thử lại nhé.") }
            }
        }
    }

    fun toggle(memberId: String) = mutable.update {
        it.copy(selected = if (memberId in it.selected) it.selected - memberId else it.selected + memberId, error = null)
    }

    fun send() {
        val current = state.value
        if (current.busy || current.selected.isEmpty()) return
        mutable.update { it.copy(busy = true, error = null) }
        viewModelScope.launch {
            try {
                val sent = payments.requestPayment(groupId, current.chosen.map { it.payer.memberId }, planId)
                mutable.update { it.copy(sent = sent.size) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                mutable.update { it.copy(error = paymentError(e)) }
            } finally {
                mutable.update { it.copy(busy = false) }
            }
        }
    }
}
