package app.moomoo.app.feature.payments

import androidx.compose.runtime.Composable
import app.moomoo.shared.feature.debts.DebtRepository
import app.moomoo.shared.feature.debts.PaymentRepository
import app.moomoo.shared.feature.users.ProfileRepository

/** Screens 19 and 21 bound to one group, so group, plan and debt screens can open them. */
class PaymentSheets(
    val request: @Composable (groupName: String, planId: String?, onlyPayer: String?, onDismiss: () -> Unit, onSent: () -> Unit) -> Unit,
    val transfer: @Composable (groupName: String, receiverMemberId: String?, onDismiss: () -> Unit, onDone: (paymentId: String) -> Unit) -> Unit,
)

fun paymentSheets(groupId: String, debts: DebtRepository, payments: PaymentRepository, profiles: ProfileRepository) = PaymentSheets(
    request = { groupName, planId, onlyPayer, onDismiss, onSent ->
        RequestPaymentSheet(groupId, groupName, planId, onlyPayer, debts, payments, onDismiss, onSent = { onSent() })
    },
    transfer = { groupName, receiverMemberId, onDismiss, onDone ->
        TransferSheet(groupId, groupName, receiverMemberId, debts, payments, profiles, onDismiss, onDone = { onDone(it.id) })
    },
)
