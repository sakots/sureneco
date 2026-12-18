package sureneco.sakots.phptrial

import android.app.Activity
import android.app.AlertDialog
import android.os.Build
import android.os.Bundle
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.LinearLayout

internal class RoomSearchPanel(
    private val activity: Activity,
    private val ui: TrialWidgets,
    private val session: SelectionSession,
    openByDefault: Boolean,
    restored: Bundle?,
    private val openPost: (String, Int) -> Unit,
) {
    private val roomIdPattern = Regex("[0-9０-９]{5}")
    private var threads = emptyList<SelectionThread>()
    private var selected = restored?.getString("roomSearch.thread")
    private var displayed: SelectionSession.RoomSearch? = null
    private val thread = ui.button("候補スレッドなし") { chooseThread() }.apply { id = View.generateViewId() }
    private val room = EditText(activity).apply {
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        setSingleLine(true)
        imeOptions = EditorInfo.IME_ACTION_SEARCH
        setTextColor(ui.text)
        textSize = 16f
        id = View.generateViewId()
        isSaveEnabled = false
        minHeight = ui.dp(48)
        setPadding(ui.dp(12), 0, ui.dp(12), 0)
        background = ui.shape(ui.bg, 8, ui.border)
        onFocusChangeListener = View.OnFocusChangeListener { view, focused ->
            view.background = ui.shape(ui.bg, 8, if (focused) ui.focus else ui.border)
        }
        setText(restored?.getString("roomSearch.room").orEmpty())
        setOnEditorActionListener { _, action, _ ->
            if (action != EditorInfo.IME_ACTION_SEARCH || !session.canWrite) false else {
                submit()
                true
            }
        }
    }
    private val search = ui.button("検索", primary = true) { submit() }
    private val results = ui.column()
    private var expanded = restored?.getBoolean("roomSearch.expanded", openByDefault) ?: openByDefault
    private val title = ui.button("部屋番号で元レスを検索") {
        expanded = !expanded
        if (!expanded) dismissKeyboard()
        showExpandedState()
    }.apply {
        gravity = Gravity.START or Gravity.CENTER_VERTICAL
        if (Build.VERSION.SDK_INT >= 28) isAccessibilityHeading = true
    }
    private val content = ui.column().apply {
        ui.add(this, ui.label("現行スレと、最初のレスにリンクがある前スレだけを検索します。", 13f, ui.muted), 4)
        ui.add(this, ui.label("現行スレッド", 13f, bold = true).apply { labelFor = thread.id }, 8)
        ui.add(this, thread, 4)
        ui.add(this, ui.label("ルームID（5桁）", 13f, bold = true).apply { labelFor = room.id }, 8)
        val searchRow = ui.row().apply {
            addView(room, LinearLayout.LayoutParams(0, -2, 1f))
            addView(search, LinearLayout.LayoutParams(-2, -2).apply { marginStart = ui.dp(8) })
        }
        ui.add(this, searchRow, 4)
        ui.add(this, results)
    }
    val view = ui.column().apply {
        background = ui.shape(ui.panel, 12, ui.border)
        setPadding(ui.dp(14), ui.dp(12), ui.dp(14), ui.dp(14))
        ui.add(this, title)
        ui.add(this, content)
    }

    init {
        showExpandedState()
        room.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(text: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(text: CharSequence?, start: Int, before: Int, count: Int) = renderResults()
            override fun afterTextChanged(text: Editable?) = Unit
        })
    }

    private fun showExpandedState() {
        val label = "部屋番号で元レスを検索"
        val state = if (expanded) "開いています" else "閉じています"
        title.text = "$label ${if (expanded) "▼" else "▶"}"
        if (Build.VERSION.SDK_INT >= 30) {
            title.contentDescription = label
            title.stateDescription = state
        } else {
            title.contentDescription = "$label、$state"
        }
        content.visibility = if (expanded) View.VISIBLE else View.GONE
    }

    fun render(snapshot: MonitoringSnapshot?) {
        view.visibility = if (snapshot == null) View.GONE else View.VISIBLE
        threads = snapshot?.threads.orEmpty()
        val candidate = threads.firstOrNull { it.id == selected } ?: threads.firstOrNull()
        if (candidate != null) selected = candidate.id
        thread.text = candidate?.title ?: "候補スレッドなし"
        val canSearch = candidate != null && session.canWrite
        thread.isEnabled = canSearch
        room.isEnabled = canSearch
        search.isEnabled = canSearch
        renderResults()
    }

    private fun chooseThread() {
        val options = threads
        AlertDialog.Builder(activity).setTitle("現行スレッド")
            .setSingleChoiceItems(options.map { it.title }.toTypedArray(), options.indexOfFirst { it.id == selected }) { dialog, choice ->
                selected = options[choice].id
                render(session.snapshot)
                dialog.dismiss()
            }
            .setNegativeButton("キャンセル", null).show()
    }

    private fun submit() {
        val id = selected ?: return
        val query = room.text.toString().trim()
        if (!roomIdPattern.matches(query)) {
            room.error = "ルームIDは5桁の数字にしてください。"
            room.requestFocus()
            return
        }
        dismissKeyboard()
        session.searchRoomPosts(id, query)
    }

    private fun renderResults() {
        val search = session.roomSearch?.takeIf { it.threadId == selected && it.room == room.text.toString().trim() }
        if (search === displayed) return
        displayed = search
        results.removeAllViews()
        fun status(message: String, error: Boolean = false) {
            ui.add(results, ui.label(message, 13f).apply {
                accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
                ui.message(this, error)
            }, 8)
        }
        search ?: return
        search.notice?.let { status(it.text, it.error) }
        val found = search.result ?: return
        when (found.previous) {
            TrialRoomSearchResult.Previous.SEARCHED -> Unit
            TrialRoomSearchResult.Previous.UNLINKED -> status("前スレのリンクが見つからなかったため、現行スレのみ検索しました。")
            TrialRoomSearchResult.Previous.UNAVAILABLE -> status("前スレを取得できなかったため、現行スレのみ検索しました。")
        }
        if (found.matches.isEmpty()) {
            status("該当するレスはありません。")
            return
        }
        for (post in found.matches) {
            ui.add(results, ui.divider(), 8)
            val source = if (post.threadId == search.threadId) "現行スレ" else "前スレ"
            ui.add(results, ui.button("$source・レス ${post.number} ↗", link = true) { openPost(post.threadId, post.number) })
            ui.add(results, ui.label(post.body).apply { setTextIsSelectable(true) })
        }
    }

    fun dismissKeyboard() {
        if (room.hasFocus()) {
            activity.getSystemService(InputMethodManager::class.java)?.hideSoftInputFromWindow(room.windowToken, 0)
            room.clearFocus()
        }
    }

    fun saveState(out: Bundle) {
        out.putBoolean("roomSearch.expanded", expanded)
        out.putString("roomSearch.thread", selected)
        out.putString("roomSearch.room", room.text.toString())
    }
}
