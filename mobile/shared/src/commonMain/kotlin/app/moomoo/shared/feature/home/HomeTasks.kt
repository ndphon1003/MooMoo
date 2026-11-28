package app.moomoo.shared.feature.home

import app.moomoo.shared.core.money.Vnd
import app.moomoo.shared.core.money.formatVnd
import app.moomoo.shared.core.network.ApiClient
import app.moomoo.shared.feature.groups.GroupRepository
import app.moomoo.shared.feature.groups.GroupSummary
import app.moomoo.shared.feature.groups.GroupText
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.serialization.Serializable

/**
 * One row of "Việc cần làm" on 01 Trang chủ (DS-02 #186). Each kind opens its own screen:
 * [Collect] and [Pay] the group's 20 Công nợ, [OpenPlan] the plan.
 */
sealed interface HomeTask {
    val groupId: String
    val groupName: String

    /** Others in the group owe the member [amount]: "Nhắc thu 30.000 ₫". */
    data class Collect(
        override val groupId: String,
        override val groupName: String,
        val amount: Vnd,
    ) : HomeTask

    /** The member owes [amount] in the group: "Trả 45.000 ₫". */
    data class Pay(
        override val groupId: String,
        override val groupName: String,
        val amount: Vnd,
    ) : HomeTask

    /** A plan still on its way to a confirmed bill: "Mì cay Sasin · Chưa có menu". */
    data class OpenPlan(
        override val groupId: String,
        override val groupName: String,
        val planId: String,
        val title: String,
        val stage: String,
    ) : HomeTask
}

/** A plan as `GET /api/groups/{id}/plans` lists it; only what the to-do block needs. */
@Serializable
data class PlanBrief(
    val id: String,
    val title: String,
    /** ACTIVE, COMPLETED or CANCELLED. */
    val status: String,
    /** NO_MENU, ORDERING, ORDER_CONFIRMED, BILL_ADDED or BILL_CONFIRMED. */
    val stage: String,
) {
    /** Still needs someone to act before its bill is confirmed; after that the debts take over. */
    val unfinished: Boolean get() = status == "ACTIVE" && stage != "BILL_CONFIRMED"
}

@Serializable
internal data class PlanList(val plans: List<PlanBrief>)

/**
 * The to-do list, group by group in the home list's order (latest activity first): collect, then
 * the group's unfinished plans (latest first), then pay. Groups whose plans have not loaded yet
 * show their debts only.
 */
fun homeTasks(
    groups: List<GroupSummary>,
    plansByGroup: Map<String, List<PlanBrief>>,
): List<HomeTask> =
    groups.flatMap { group ->
        buildList {
            if (group.receivableVnd > 0) add(HomeTask.Collect(group.id, group.name, group.receivableVnd))
            plansByGroup[group.id].orEmpty().filter { it.unfinished }.forEach {
                add(HomeTask.OpenPlan(group.id, group.name, it.id, it.title, it.stage))
            }
            if (group.payableVnd > 0) add(HomeTask.Pay(group.id, group.name, group.payableVnd))
        }
    }

/**
 * "Việc cần làm" built from the APIs that exist today: the member's balance per group from
 * [GroupRepository.groups] and each group's plans. The DS-02 backend (#185) will add who owes
 * whom; then only this class has to change.
 */
class HomeTaskRepository(
    private val api: ApiClient,
    private val groups: GroupRepository,
) {
    private val plans = MutableStateFlow<Map<String, List<PlanBrief>>>(emptyMap())

    /** Null while the groups load; follows every change to the groups (a balance paid off on the group page). */
    val tasks: Flow<List<HomeTask>?> =
        combine(groups.groups, plans) { list, byGroup -> list?.let { homeTasks(it, byGroup) } }

    /**
     * Loads the plans of every group in [GroupRepository.groups], all at once. A group whose plans
     * fail to load keeps what it had, so one bad request never empties the block.
     */
    suspend fun refreshPlans() {
        val ids = groups.groups.value.orEmpty().map { it.id }
        val loaded =
            coroutineScope {
                ids
                    .map { id ->
                        async {
                            try {
                                id to api.get<PlanList>("api/groups/$id/plans").plans
                            } catch (e: CancellationException) {
                                throw e
                            } catch (_: Exception) {
                                null
                            }
                        }
                    }.awaitAll()
                    .filterNotNull()
                    .toMap()
            }
        plans.update { old -> old.filterKeys { it in ids } + loaded }
    }

    /** Forget the plans, e.g. when another member signs in on this phone. */
    fun clear() {
        plans.value = emptyMap()
    }
}

/** The Vietnamese words of a "Việc cần làm" row. */
object HomeTaskText {
    fun title(task: HomeTask): String =
        when (task) {
            is HomeTask.Collect -> "Nhắc thu ${task.amount.formatVnd()}"
            is HomeTask.Pay -> "Trả ${task.amount.formatVnd()}"
            is HomeTask.OpenPlan -> task.title
        }

    fun subtitle(task: HomeTask): String =
        when (task) {
            is HomeTask.OpenPlan -> "${task.groupName} · ${GroupText.stageLabel(task.stage)}"
            else -> task.groupName
        }

    fun action(task: HomeTask): String =
        when (task) {
            is HomeTask.Collect -> "Nhắc"
            is HomeTask.Pay -> "Trả ngay"
            is HomeTask.OpenPlan -> "Mở"
        }
}
