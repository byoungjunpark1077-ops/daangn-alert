package kr.alimgagyebu.app

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kr.alimgagyebu.core.Categories
import kr.alimgagyebu.core.Direction
import kr.alimgagyebu.core.InstType
import kr.alimgagyebu.core.Kind
import kr.alimgagyebu.core.Parser
import kr.alimgagyebu.core.ParsedTx
import kr.alimgagyebu.core.Reconciler
import kr.alimgagyebu.core.Tx
import kr.alimgagyebu.core.defaultKind
import java.io.OutputStream
import java.text.SimpleDateFormat
import java.time.YearMonth
import java.time.ZoneId
import java.util.Date
import java.util.Locale

data class Entry(
    val id: Long,
    val time: Long,
    val amount: Long,
    val direction: Direction,
    val institution: String,
    val instType: InstType,
    val accountHint: String?,
    val counterparty: String?,
    val balance: Long?,
    val isCancel: Boolean,
    val category: String,
    val memo: String,
    val kind: Kind,
    val dupOf: Long?,
    val pairId: Long?,
    val manual: Boolean,
    val rawText: String?,
) {
    val title: String get() = counterparty?.takeIf { it.isNotBlank() } ?: institution

    /** 합계에 더할 값: 지출은 나간 돈 +, 환불 −. 수입은 들어온 돈 +. */
    val signedForKind: Long get() = when (kind) {
        Kind.EXPENSE -> if (direction == Direction.OUT) amount else -amount
        Kind.INCOME -> if (direction == Direction.IN) amount else -amount
        Kind.TRANSFER -> 0
    }

    fun toTx() = Tx(id, time, amount, direction, institution, instType, counterparty, balance,
        accountHint, isCancel, dupOf, pairId, manual)
}

data class RawLog(val id: Long, val time: Long, val pkg: String, val title: String, val text: String, val result: String)

class Repository private constructor(context: Context) {
    private val app = context.applicationContext
    private val db = Helper(app).writableDatabase
    private val prefs = app.getSharedPreferences("settings", Context.MODE_PRIVATE)

    private val _version = MutableStateFlow(0L)
    /** 데이터가 바뀔 때마다 올라간다. 화면은 이걸 보고 다시 읽는다. */
    val version: StateFlow<Long> = _version

    fun bump() { _version.value = _version.value + 1 }

    var myName: String
        get() = prefs.getString("my_name", "") ?: ""
        set(v) { prefs.edit().putString("my_name", v.trim()).apply() }

    // ---------- 알림 받기 ----------

    /** 알림 한 개를 받아서 가계부에 넣는다. 이미 본 알림이면 무시. 결과 설명을 돌려준다. */
    @Synchronized
    fun ingest(pkg: String, title: String, text: String, time: Long, fingerprint: String): String? {
        if (seen(fingerprint)) return null
        if (!Parser.isFinanceSource(pkg, title, text)) return null
        val parsed = Parser.parse(pkg, title, text)
        val result: String
        var txId: Long? = null
        if (parsed == null) {
            result = "인식 안 됨"
        } else {
            val r = addParsed(parsed, time, title + "\n" + text)
            txId = r.first
            result = r.second
        }
        db.insert("raw_log", null, ContentValues().apply {
            put("time", time); put("pkg", pkg); put("title", title); put("text", text)
            put("fingerprint", fingerprint); put("result", result); put("tx_id", txId)
        })
        // 기록은 최근 500개만 보관
        db.execSQL("DELETE FROM raw_log WHERE id NOT IN (SELECT id FROM raw_log ORDER BY id DESC LIMIT 500)")
        bump()
        return result
    }

    private fun seen(fp: String): Boolean =
        db.rawQuery("SELECT 1 FROM raw_log WHERE fingerprint = ? LIMIT 1", arrayOf(fp)).use { it.moveToFirst() }

    private fun addParsed(p: ParsedTx, time: Long, raw: String): Pair<Long, String> {
        val window = Reconciler.TRANSFER_WINDOW_MS
        val nearby = query("time BETWEEN ? AND ?", arrayOf((time - window).toString(), (time + window).toString()))
            .map { it.toTx() }
        val newTx = Tx(0, time, p.amount, p.direction, p.institution, p.instType, p.counterparty,
            p.balance, p.accountHint, p.isCancel)

        val dup = Reconciler.findDuplicate(newTx, nearby)
        if (dup != null) {
            val id = insertEntry(p, time, raw, defaultKind(p.direction, p.isCancel), dupOf = dup.id)
            // 은행 출금 알림보다 카드/페이 알림의 가맹점 이름이 더 정확하다
            val primary = get(dup.id)
            if (primary != null && !primary.manual &&
                (primary.counterparty.isNullOrBlank() ||
                    (primary.instType == InstType.BANK && p.instType != InstType.BANK && !p.counterparty.isNullOrBlank()))
            ) {
                val cp = p.counterparty ?: primary.counterparty
                db.update("entries", ContentValues().apply {
                    put("counterparty", cp)
                    put("category", Categories.guess(cp, primary.kind, primary.institution))
                }, "id = ?", arrayOf(primary.id.toString()))
            }
            return id to "중복 → #${dup.id}에 합침"
        }

        val partner = Reconciler.findTransferPartner(newTx, nearby, myName)
        val self = partner == null && Reconciler.isSelfTransfer(newTx, myName)
        val kind = if (partner != null || self) Kind.TRANSFER else defaultKind(p.direction, p.isCancel)
        val id = insertEntry(p, time, raw, kind, dupOf = null)
        if (partner != null) {
            pair(id, partner.id)
            return id to "이체 (짝: #${partner.id})"
        }
        if (self) return id to "이체 (내 이름)"
        return id to "${kind.label} ${p.amount}원"
    }

    private fun insertEntry(p: ParsedTx, time: Long, raw: String, kind: Kind, dupOf: Long?): Long =
        db.insert("entries", null, ContentValues().apply {
            put("time", time); put("amount", p.amount); put("direction", p.direction.name)
            put("institution", p.institution); put("inst_type", p.instType.name)
            put("account_hint", p.accountHint); put("counterparty", p.counterparty)
            put("balance", p.balance); put("is_cancel", if (p.isCancel) 1 else 0)
            put("category", Categories.guess(p.counterparty, kind, p.institution))
            put("memo", ""); put("kind", kind.name); put("dup_of", dupOf)
            put("manual", 0); put("raw_text", raw)
        })

    /** 두 거래를 이체로 묶는다. 묶인 거래에 잘못 합쳐진 중복은 풀어준다. */
    private fun pair(a: Long, b: Long) {
        for ((x, y) in listOf(a to b, b to a)) {
            db.update("entries", ContentValues().apply {
                put("pair_id", y); put("kind", Kind.TRANSFER.name); put("category", Categories.TRANSFER)
            }, "id = ?", arrayOf(x.toString()))
        }
        val pairInst = listOfNotNull(get(a), get(b)).map { it.institution }.toSet()
        for (d in query("dup_of IN (?, ?)", arrayOf(a.toString(), b.toString()))) {
            val primary = get(d.dupOf!!) ?: continue
            if (d.institution != primary.institution && d.institution in pairInst) {
                db.update("entries", ContentValues().apply { putNull("dup_of") }, "id = ?", arrayOf(d.id.toString()))
            }
        }
    }

    // ---------- 조회 ----------

    fun entriesIn(month: YearMonth): List<Entry> {
        val zone = ZoneId.systemDefault()
        val start = month.atDay(1).atStartOfDay(zone).toInstant().toEpochMilli()
        val end = month.plusMonths(1).atDay(1).atStartOfDay(zone).toInstant().toEpochMilli()
        return query("time >= ? AND time < ?", arrayOf(start.toString(), end.toString()))
    }

    fun get(id: Long): Entry? = query("id = ?", arrayOf(id.toString())).firstOrNull()

    fun duplicatesOf(id: Long): List<Entry> = query("dup_of = ?", arrayOf(id.toString()))

    fun rawLogs(limit: Int = 100): List<RawLog> =
        db.rawQuery("SELECT id, time, pkg, title, text, result FROM raw_log ORDER BY time DESC, id DESC LIMIT $limit", null).use { c ->
            buildList {
                while (c.moveToNext()) add(RawLog(c.getLong(0), c.getLong(1), c.getString(2), c.getString(3), c.getString(4), c.getString(5) ?: ""))
            }
        }

    private fun query(where: String, args: Array<String>): List<Entry> =
        db.rawQuery("SELECT * FROM entries WHERE $where ORDER BY time DESC, id DESC", args).use { c ->
            buildList { while (c.moveToNext()) add(c.toEntry()) }
        }

    // ---------- 수정 ----------

    fun addManual(time: Long, amount: Long, kind: Kind, institution: String, counterparty: String, category: String, memo: String) {
        val dir = if (kind == Kind.INCOME) Direction.IN else Direction.OUT
        db.insert("entries", null, ContentValues().apply {
            put("time", time); put("amount", amount); put("direction", dir.name)
            put("institution", institution.ifBlank { "현금" }); put("inst_type", InstType.UNKNOWN.name)
            put("counterparty", counterparty); put("is_cancel", 0); put("category", category)
            put("memo", memo); put("kind", kind.name); put("manual", 1)
        })
        bump()
    }

    fun update(e: Entry, amount: Long, counterparty: String, category: String, memo: String, kind: Kind) {
        if (e.kind == Kind.TRANSFER && kind != Kind.TRANSFER && e.pairId != null) unpair(e.id)
        db.update("entries", ContentValues().apply {
            put("amount", amount); put("counterparty", counterparty); put("category", category)
            put("memo", memo); put("kind", kind.name)
        }, "id = ?", arrayOf(e.id.toString()))
        bump()
    }

    /** 이체 짝을 풀고 각자 원래 지출/수입으로 돌린다. */
    fun unpair(id: Long) {
        val e = get(id) ?: return
        val ids = listOfNotNull(e.id, e.pairId)
        for (x in ids) {
            val it = get(x) ?: continue
            val k = defaultKind(it.direction, it.isCancel)
            db.update("entries", ContentValues().apply {
                putNull("pair_id"); put("kind", k.name)
                put("category", Categories.guess(it.counterparty, k, it.institution))
            }, "id = ?", arrayOf(x.toString()))
        }
        bump()
    }

    /** 잘못 합쳐진 중복을 따로 떼어 별도 거래로 만든다. */
    fun separate(id: Long) {
        db.update("entries", ContentValues().apply { putNull("dup_of") }, "id = ?", arrayOf(id.toString()))
        bump()
    }

    fun delete(id: Long) {
        val e = get(id) ?: return
        if (e.pairId != null) unpair(id)
        db.delete("entries", "id = ? OR dup_of = ?", arrayOf(id.toString(), id.toString()))
        bump()
    }

    fun exportCsv(out: OutputStream) {
        val fmt = SimpleDateFormat("yyyy-MM-dd,HH:mm", Locale.KOREA)
        val rows = query("dup_of IS NULL", emptyArray()).sortedBy { it.time }
        out.bufferedWriter(Charsets.UTF_8).use { w ->
            w.write("﻿날짜,시간,구분,금액,내용,카테고리,계좌,메모\n")
            for (e in rows) {
                val signed = if (e.direction == Direction.OUT) -e.amount else e.amount
                val cells = listOf(e.kind.label, signed.toString(), e.title, e.category, e.institution, e.memo)
                    .joinToString(",") { "\"" + it.replace("\"", "\"\"") + "\"" }
                w.write(fmt.format(Date(e.time)) + "," + cells + "\n")
            }
        }
    }

    private fun Cursor.str(name: String): String? = getColumnIndexOrThrow(name).let { if (isNull(it)) null else getString(it) }
    private fun Cursor.long(name: String): Long? = getColumnIndexOrThrow(name).let { if (isNull(it)) null else getLong(it) }

    private fun Cursor.toEntry() = Entry(
        id = long("id")!!,
        time = long("time")!!,
        amount = long("amount")!!,
        direction = Direction.valueOf(str("direction")!!),
        institution = str("institution") ?: "",
        instType = runCatching { InstType.valueOf(str("inst_type")!!) }.getOrDefault(InstType.UNKNOWN),
        accountHint = str("account_hint"),
        counterparty = str("counterparty"),
        balance = long("balance"),
        isCancel = long("is_cancel") == 1L,
        category = str("category") ?: "기타",
        memo = str("memo") ?: "",
        kind = runCatching { Kind.valueOf(str("kind")!!) }.getOrDefault(Kind.EXPENSE),
        dupOf = long("dup_of"),
        pairId = long("pair_id"),
        manual = long("manual") == 1L,
        rawText = str("raw_text"),
    )

    private class Helper(ctx: Context) : SQLiteOpenHelper(ctx, "gagyebu.db", null, 1) {
        override fun onCreate(db: SQLiteDatabase) {
            db.execSQL(
                """CREATE TABLE entries (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    time INTEGER NOT NULL,
                    amount INTEGER NOT NULL,
                    direction TEXT NOT NULL,
                    institution TEXT,
                    inst_type TEXT,
                    account_hint TEXT,
                    counterparty TEXT,
                    balance INTEGER,
                    is_cancel INTEGER DEFAULT 0,
                    category TEXT,
                    memo TEXT,
                    kind TEXT NOT NULL,
                    dup_of INTEGER,
                    pair_id INTEGER,
                    manual INTEGER DEFAULT 0,
                    raw_text TEXT
                )"""
            )
            db.execSQL("CREATE INDEX idx_entries_time ON entries(time)")
            db.execSQL(
                """CREATE TABLE raw_log (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    time INTEGER, pkg TEXT, title TEXT, text TEXT,
                    fingerprint TEXT, result TEXT, tx_id INTEGER
                )"""
            )
            db.execSQL("CREATE INDEX idx_raw_fp ON raw_log(fingerprint)")
        }

        override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {}
    }

    companion object {
        @Volatile private var instance: Repository? = null
        fun get(context: Context): Repository =
            instance ?: synchronized(this) { instance ?: Repository(context).also { instance = it } }
    }
}
