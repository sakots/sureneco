package sureneco.sakots.phptrial

import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.security.MessageDigest
import javax.net.ssl.HttpsURLConnection

internal data class SelectionThread(val id: String, val title: String, val enabled: Boolean)
internal data class TrialRecruitment(
    val threadId: String,
    val number: Int,
    val body: String,
    val roomIds: List<String>,
    val postedAt: Long,
    val expiresAt: Long,
)
internal data class TrialRoomPost(val threadId: String, val number: Int, val body: String)
internal data class TrialRoomSearchResult(val matches: List<TrialRoomPost>, val previous: Previous) {
    enum class Previous { SEARCHED, UNLINKED, UNAVAILABLE }
}
internal data class MonitoringSettings(val threadRefreshSec: Int, val filter: String, val deadlineRegex: String) {
    companion object {
        val refreshRange = 60..86_400
        val filters = listOf("regex", "loose")
        const val deadlineRegexMaxLength = 1000
        const val defaultDeadlineRegex = """まで|(?:で|に)?\s*(?:締(?:め)?(?:切(?:り|る)?)?|〆(?:切り?)?|しめきり|爆破|ちんぽ)"""
    }
}
internal data class MonitoringSnapshot(
    val threads: List<SelectionThread>,
    val recruitments: List<TrialRecruitment>,
    val settings: MonitoringSettings,
    val serverEnabled: Boolean? = null,
)

internal class SelectionHttpError(val status: Int) : IOException()

internal object SelectionClient {
    private val endpoint = URI(if (BuildConfig.PUBLIC_SERVICE)
        "https://oekakibbs.moe/sureneco-php-public/service.php"
    else "https://oekakibbs.moe/sureneco-php/selection.php").toURL()
    private val tokenPattern = Regex("[0-9a-f]{64}")
    private val threadIdPattern = Regex("[0-9]{9,11}")
    private val roomIdPattern = Regex("[0-9]{5}")
    private val proofDomain = "sureneco-php-selection-v1:".toByteArray(Charsets.UTF_8)
    private const val HEX = "0123456789abcdef"

    internal fun exchangeBody(registrationToken: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
        digest.update(proofDomain)
        val hash = digest.digest(registrationToken.toByteArray(Charsets.UTF_8))
        return buildString(88) {
            append("{\"registrationProof\":\"")
            for (byte in hash) {
                val value = byte.toInt() and 0xff
                append(HEX[value ushr 4])
                append(HEX[value and 0xf])
            }
            append("\"}")
        }
    }

    internal fun parseBearer(value: Any?): String? = (value as? String)?.takeIf(tokenPattern::matches)

    fun exchange(registrationToken: String): String =
        parseBearer(request(null, exchangeBody(registrationToken)).opt("token")) ?: throw IOException()

    fun load(bearer: String): MonitoringSnapshot = parseSnapshot(request(bearer, null))

    fun save(bearer: String, id: String, enabled: Boolean): MonitoringSnapshot {
        val body = JSONObject().put("id", id).put("enabled", enabled)
        val snapshot = parseSnapshot(request(bearer, body.toString()))
        if (snapshot.threads.none { it.id == id && it.enabled == enabled }) throw IOException()
        return snapshot
    }

    fun saveSettings(bearer: String, settings: MonitoringSettings): MonitoringSnapshot {
        val values = JSONObject()
            .put("thread_refresh_sec", settings.threadRefreshSec)
            .put("recruitment_filter", settings.filter)
            .put("recruitment_deadline_regex", settings.deadlineRegex)
        val body = JSONObject().put("settings", values)
        val snapshot = parseSnapshot(request(bearer, body.toString()))
        if (snapshot.settings != settings) throw IOException()
        return snapshot
    }

    fun searchRoomPosts(bearer: String, id: String, room: String): TrialRoomSearchResult {
        val body = JSONObject().put("action", "search_room_posts").put("id", id).put("room", room)
        val document = request(bearer, body.toString())
        val previous = when (document.get("previous")) {
            "searched" -> TrialRoomSearchResult.Previous.SEARCHED
            "unlinked" -> TrialRoomSearchResult.Previous.UNLINKED
            "unavailable" -> TrialRoomSearchResult.Previous.UNAVAILABLE
            else -> throw IOException()
        }
        val matches = document.getJSONArray("matches")
        val posts = List(matches.length()) { index ->
            val post = matches.getJSONObject(index)
            TrialRoomPost(
                post.getThreadId("threadId"),
                (post.get("number") as? Int)?.takeIf { it > 0 } ?: throw IOException(),
                post.get("body") as? String ?: throw IOException(),
            )
        }
        return TrialRoomSearchResult(posts, previous)
    }

    fun beginRegistration(registrationToken: String, bearer: String): String {
        val body = JSONObject().put("action", "begin").put("registrationToken", registrationToken).put("bearer", bearer)
        val id = request(null, body.toString()).opt("challengeId") as? String ?: throw IOException()
        return id.takeIf(RegistrationChallenge.idPattern::matches) ?: throw IOException()
    }

    fun finishRegistration(bearer: String, challenge: RegistrationChallenge) {
        val body = JSONObject().put("action", "finish").put("challengeId", challenge.id)
            .put("code", challenge.code).put("bearer", bearer)
        if (request(null, body.toString()).opt("registered") != true) throw IOException()
    }

    fun changeRegistration(bearer: String, action: PublicRegistration.Action) {
        val body = JSONObject().put("action", action.wire)
        val response = request(bearer, body.toString())
        val confirmed = when (action) {
            PublicRegistration.Action.DELETE -> response.opt("deleted") == true
            PublicRegistration.Action.PAUSE -> response.opt("enabled") == false
            PublicRegistration.Action.RESUME -> response.opt("enabled") == true
        }
        if (!confirmed) throw IOException()
    }

    private fun request(bearer: String?, body: String?): JSONObject {
        val connection = endpoint.openConnection() as HttpsURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 10_000
            connection.readTimeout = 15_000
            connection.useCaches = false
            connection.requestMethod = if (body == null) "GET" else "POST"
            connection.setRequestProperty("Accept", "application/json")
            connection.setRequestProperty("Cache-Control", "no-store")
            if (bearer != null) connection.setRequestProperty("Authorization", "Bearer $bearer")
            if (body != null) {
                val bytes = body.toByteArray(Charsets.UTF_8)
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(bytes) }
            }
            val status = connection.responseCode
            if (status != HttpURLConnection.HTTP_OK) throw SelectionHttpError(status)
            return connection.inputStream.bufferedReader(Charsets.UTF_8).use { JSONObject(it.readText()) }
        } finally {
            connection.disconnect()
        }
    }

    private fun parseSnapshot(document: JSONObject): MonitoringSnapshot {
        val threads = document.getJSONArray("threads")
        val ids = HashSet<String>()
        val parsedThreads = List(threads.length()) { index ->
            val thread = threads.getJSONObject(index)
            val id = thread.getThreadId("id")
            val title = thread.get("title") as? String ?: throw IOException()
            val enabled = thread.get("enabled") as? Boolean ?: throw IOException()
            if (!ids.add(id)) throw IOException()
            SelectionThread(id, title, enabled)
        }
        val recruitments = document.getJSONArray("recruitments")
        val parsedRecruitments = List(recruitments.length()) { index ->
            val item = recruitments.getJSONObject(index)
            val rooms = item.getJSONArray("roomIds")
            val roomIds = List(rooms.length()) { roomIndex ->
                (rooms.get(roomIndex) as? String)?.takeIf(roomIdPattern::matches) ?: throw IOException()
            }
            TrialRecruitment(
                item.getThreadId("threadId"),
                (item.get("number") as? Int)?.takeIf { it > 0 } ?: throw IOException(),
                item.get("body") as? String ?: throw IOException(),
                roomIds,
                item.getTimestamp("postedAt"),
                item.getTimestamp("expiresAt"),
            )
        }
        val settings = document.getJSONObject("settings")
        val refresh = settings.get("thread_refresh_sec") as? Int ?: throw IOException()
        val filter = settings.get("recruitment_filter") as? String ?: throw IOException()
        val deadlineRegex = if (settings.has("recruitment_deadline_regex")) {
            settings.get("recruitment_deadline_regex") as? String ?: throw IOException()
        } else MonitoringSettings.defaultDeadlineRegex
        if (refresh !in MonitoringSettings.refreshRange || filter !in MonitoringSettings.filters) throw IOException()
        if (deadlineRegex.isBlank() || deadlineRegex.length > MonitoringSettings.deadlineRegexMaxLength) throw IOException()
        val enabled = if (BuildConfig.PUBLIC_SERVICE) document.get("enabled") as? Boolean ?: throw IOException() else null
        return MonitoringSnapshot(parsedThreads, parsedRecruitments, MonitoringSettings(refresh, filter, deadlineRegex), enabled)
    }

    private fun JSONObject.getThreadId(key: String): String =
        (get(key) as? String)?.takeIf(threadIdPattern::matches) ?: throw IOException()

    private fun JSONObject.getTimestamp(key: String): Long = when (val value = get(key)) {
        is Long -> value
        is Int -> value.toLong()
        else -> throw IOException()
    }
}
