package app.moomoo.shared.feature.status

import app.moomoo.shared.core.network.ApiClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow

sealed interface ServerStatus {
    data object Checking : ServerStatus

    data class Online(val health: Health) : ServerStatus

    data class Offline(val reason: String) : ServerStatus
}

/** Example repository: screens observe a Flow and never touch the network directly. */
class ServerStatusRepository(private val api: ApiClient) {
    fun status(): Flow<ServerStatus> =
        flow {
            emit(ServerStatus.Checking)
            emit(
                try {
                    ServerStatus.Online(api.get<Health>("api/health"))
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    ServerStatus.Offline(e.message ?: e::class.simpleName ?: "unknown error")
                },
            )
        }
}
