package app.moomoo.shared.feature.home

import app.moomoo.shared.core.money.Vnd
import app.moomoo.shared.core.money.formatVnd
import app.moomoo.shared.core.network.ApiClient
import app.moomoo.shared.feature.groups.GroupRepository
import app.moomoo.shared.feature.groups.GroupText
import app.moomoo.shared.feature.groups.toVnd
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.serialization.Serializable

/**
 * One row of "Việc cần làm" on 01 Trang chủ (DS-02 #186), from `GET /api/home/tasks` (#185).
 * Each kind opens its own screen: [Collect] and [Pay] the group's 20 Công nợ, [OpenPlan] the plan.
 */
sealed interface HomeTask {
    val groupId: String
    val groupName: String

    /** [person] owes the member [amount] in the group: "Nhắc Phôn trả 30.000 ₫". */
    data class Collect(
        override val groupId: String,
        override val groupName: String,
        val amount: Vnd,
        val person: TaskPerson,
        val billCount: Int,
        val planTitles: List<String>,
    ) : HomeTask

    /** The member owes [person] [amount] in the group: "Trả Thảo 45.000 ₫". */
    data class Pay(
        override val groupId: String,
        override val groupName: String,
        val amount: Vnd,
        val person: TaskPerson,
        val billCount: Int,
        val planTitles: List<String>,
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

/** The other member of a debt, as the row names them. */
@Serializable
data class TaskPerson(
    val memberId: String,
    val userId: String,
    val displayName: String,
    val avatarKey: String? = null,
)

/** A task as the API sends it: [type] is COLLECT, PAY or PLAN; the other fields depend on it. */
@Serializable
internal data class TaskDto(
    val type: String,
    val groupId: String,
    val groupName: String,
    val amount: String? = null,
    val counterpart: TaskPerson? = null,
    val billCount: Int = 0,
    val planTitles: List<String> = emptyList(),
    val planId: String? = null,
    val title: String? = null,
    val stage: String? = null,
) {
    /** Null for a type this app version does not know, so a newer API never breaks Home. */
    fun toTask(): HomeTask? =
        when {
            type == "COLLECT" && counterpart != null ->
                HomeTask.Collect(groupId, groupName, amount.orEmpty().toVnd(), counterpart, billCount, planTitles)
            type == "PAY" && counterpart != null ->
                HomeTask.Pay(groupId, groupName, amount.orEmpty().toVnd(), counterpart, billCount, planTitles)
            type == "PLAN" && planId != null ->
                HomeTask.OpenPlan(groupId, groupName, planId, title.orEmpty(), stage.orEmpty())
            else -> null
        }
}

@Serializable
internal data class TaskList(val tasks: List<TaskDto>)

/**
 * "Việc cần làm" from `GET /api/home/tasks`. [tasks] is null until both the groups and the tasks
 * have loaded, then follows the home list's group order (latest activity first); the API keeps
 * collect, plans, pay in that order inside each group.
 */
class HomeTaskRepository(
    private val api: ApiClient,
    private val groups: GroupRepository,
) {
    private val loaded = MutableStateFlow<List<HomeTask>?>(null)

    val tasks: Flow<List<HomeTask>?> =
        combine(groups.groups, loaded) { list, tasks ->
            if (list == null || tasks == null) {
                null
            } else {
                val order = list.mapIndexed { i, group -> group.id to i }.toMap()
                tasks.sortedBy { order[it.groupId] ?: Int.MAX_VALUE }
            }
        }.distinctUntilChanged()

    /** Reloads the tasks; on an error the old list stays and the error goes to the caller. */
    suspend fun refresh(): List<HomeTask> =
        api.get<TaskList>("api/home/tasks").tasks.mapNotNull { it.toTask() }.also { loaded.value = it }

    /** Forget the tasks, e.g. when another member signs in on this phone. */
    fun clear() {
        loaded.value = null
    }
}

/** The Vietnamese words of a "Việc cần làm" row. */
object HomeTaskText {
    fun title(task: HomeTask): String =
        when (task) {
            is HomeTask.Collect -> "Nhắc ${task.person.displayName} trả ${task.amount.formatVnd()}"
            is HomeTask.Pay -> "Trả ${task.person.displayName} ${task.amount.formatVnd()}"
            is HomeTask.OpenPlan -> task.title
        }

    /** "Hội ăn trưa · 1 hóa đơn"; paying names the plan when there is only one: "Team đồ án · Cafe làm đồ án". */
    fun subtitle(task: HomeTask): String =
        when (task) {
            is HomeTask.OpenPlan -> "${task.groupName} · ${GroupText.stageLabel(task.stage)}"
            is HomeTask.Collect -> "${task.groupName} · ${bills(task.billCount)}"
            is HomeTask.Pay ->
                "${task.groupName} · ${task.planTitles.singleOrNull() ?: bills(task.billCount)}"
        }

    private fun bills(count: Int) = "${count.coerceAtLeast(1)} hóa đơn"

    fun action(task: HomeTask): String =
        when (task) {
            is HomeTask.Collect -> "Nhắc"
            is HomeTask.Pay -> "Trả ngay"
            is HomeTask.OpenPlan -> "Mở"
        }
}
