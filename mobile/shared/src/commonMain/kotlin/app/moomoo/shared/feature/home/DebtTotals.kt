package app.moomoo.shared.feature.home

import app.moomoo.shared.core.money.Vnd
import app.moomoo.shared.feature.groups.GroupBalance
import app.moomoo.shared.feature.groups.GroupRepository
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

/**
 * The "Bạn cần thu / Bạn cần trả" card on 01 Trang chủ (DS-01 #184): the member's balances added up
 * over every group. Each group's balance from `GET /api/groups` is already netted inside that group
 * and counts confirmed bills only, so the totals need no endpoint of their own.
 */
data class DebtTotals(
    val receivable: Vnd,
    val payable: Vnd,
    /** Groups where the member still has something to collect or to pay: "2 nhóm". */
    val groupsWithDebt: Int,
)

fun List<GroupBalance>.debtTotals(): DebtTotals =
    DebtTotals(
        receivable = sumOf { it.receivableVnd },
        payable = sumOf { it.payableVnd },
        groupsWithDebt = count { it.receivableVnd > 0 || it.payableVnd > 0 },
    )

/** Follows [GroupRepository.groups]: null until the list loads, then new totals on every change. */
val GroupRepository.debtTotals: Flow<DebtTotals?>
    get() = groups.map { it?.debtTotals() }
