package kr.alimgagyebu.app.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kr.alimgagyebu.app.Entry
import kr.alimgagyebu.app.Repository
import kr.alimgagyebu.core.Direction
import kr.alimgagyebu.core.Kind
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale

private val timeFmt = DateTimeFormatter.ofPattern("HH:mm")

@Composable
fun HistoryScreen(repo: Repository, entries: List<Entry>, modifier: Modifier, onOpenSettings: () -> Unit) {
    val ctx = LocalContext.current
    var openId by rememberSaveable { mutableStateOf<Long?>(null) }

    val byId = entries.associateBy { it.id }
    val dupCount = entries.filter { it.dupOf != null }.groupingBy { it.dupOf!! }.eachCount()
    val active = entries.filter { it.dupOf == null }
    // 이체는 나간 쪽 한 줄로만 보여준다
    val visible = active.filter { !(it.pairId != null && it.direction == Direction.IN && byId.containsKey(it.pairId)) }

    val income = active.filter { it.kind == Kind.INCOME }.sumOf { it.signedForKind }
    val expense = active.filter { it.kind == Kind.EXPENSE }.sumOf { it.signedForKind }
    val transfers = visible.count { it.kind == Kind.TRANSFER }

    val zone = ZoneId.systemDefault()
    val days = visible.groupBy { Instant.ofEpochMilli(it.time).atZone(zone).toLocalDate() }
        .toSortedMap(compareByDescending { it })

    LazyColumn(modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 96.dp)) {
        if (!isListenerEnabled(ctx)) {
            item {
                Card(
                    Modifier.fillMaxWidth().padding(12.dp),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer),
                ) {
                    Column(Modifier.padding(16.dp)) {
                        Text("알림 읽기 권한이 꺼져 있어요", fontWeight = FontWeight.Bold)
                        Text("켜야 은행·카드·카카오페이 알림이 자동으로 들어옵니다.", fontSize = 14.sp)
                        Spacer(Modifier.height(8.dp))
                        Button(onClick = onOpenSettings) { Text("설정하러 가기") }
                    }
                }
            }
        }

        item { SummaryCard(income, expense, transfers) }

        if (visible.isEmpty()) {
            item {
                Text(
                    "이 달 내역이 없어요.\n알림이 오면 자동으로 쌓이고, + 로 직접 넣을 수도 있어요.",
                    Modifier.fillMaxWidth().padding(32.dp),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        days.forEach { (day, list) ->
            item(key = "d$day") { DayHeader(day, list) }
            items(list, key = { it.id }) { e ->
                EntryRow(e, e.pairId?.let { byId[it] }, dupCount[e.id] ?: 0) { openId = e.id }
            }
        }
    }

    openId?.let { id ->
        val e = byId[id]
        if (e != null) EditDialog(repo, e, e.pairId?.let { byId[it] ?: repo.get(it) }) { openId = null }
    }
}

@Composable
private fun SummaryCard(income: Long, expense: Long, transfers: Int) {
    Card(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp)) {
        Column(Modifier.padding(16.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Column {
                    Text("수입", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text(money(income), color = IncomeColor, fontWeight = FontWeight.Bold, fontSize = 18.sp)
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text("지출", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text(money(expense), fontWeight = FontWeight.Bold, fontSize = 18.sp)
                }
            }
            Spacer(Modifier.height(8.dp))
            HorizontalDivider()
            Spacer(Modifier.height(8.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text("남은 돈", fontSize = 14.sp)
                val left = income - expense
                Text((if (left >= 0) "+" else "") + money(left), fontWeight = FontWeight.Bold,
                    color = if (left >= 0) IncomeColor else MaterialTheme.colorScheme.error)
            }
            if (transfers > 0) {
                Text("내 계좌끼리 옮긴 이체 ${transfers}건은 합계에서 뺐어요", fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 4.dp))
            }
        }
    }
}

@Composable
private fun DayHeader(day: LocalDate, list: List<Entry>) {
    val spent = list.filter { it.kind == Kind.EXPENSE }.sumOf { it.signedForKind }
    Row(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 4.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(
            "${day.monthValue}월 ${day.dayOfMonth}일 (${day.dayOfWeek.getDisplayName(TextStyle.SHORT, Locale.KOREAN)})",
            fontWeight = FontWeight.Bold, fontSize = 14.sp,
        )
        if (spent != 0L) Text("-" + money(spent), fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun EntryRow(e: Entry, partner: Entry?, dups: Int, onClick: () -> Unit) {
    val time = Instant.ofEpochMilli(e.time).atZone(ZoneId.systemDefault()).format(timeFmt)
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(emojiFor(e), fontSize = 22.sp, modifier = Modifier.width(36.dp))
        Column(Modifier.weight(1f)) {
            val title = when {
                e.kind == Kind.TRANSFER && partner != null -> "${e.institution} → ${partner.institution}"
                else -> e.title
            }
            Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.Medium)
            val sub = buildList {
                if (e.kind != Kind.TRANSFER || partner == null) add(e.institution)
                add(time)
                add(e.category)
                if (dups > 0) add("알림 ${dups + 1}개 합침")
                if (e.memo.isNotBlank()) add(e.memo)
            }.joinToString(" · ")
            Text(sub, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
                color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Spacer(Modifier.width(8.dp))
        val (text, color) = when (e.kind) {
            Kind.TRANSFER -> money(e.amount) to TransferColor
            Kind.INCOME -> "+" + money(e.amount) to IncomeColor
            Kind.EXPENSE -> if (e.direction == Direction.IN) ("+" + money(e.amount) + " 환불") to IncomeColor
                else ("-" + money(e.amount)) to MaterialTheme.colorScheme.onSurface
        }
        Text(text, color = color, fontWeight = FontWeight.Bold)
    }
}

fun emojiFor(e: Entry): String = when {
    e.kind == Kind.TRANSFER -> "🔁"
    e.kind == Kind.INCOME -> "💰"
    else -> when (e.category) {
        "식비" -> "🍚"
        "카페" -> "☕"
        "편의점" -> "🏪"
        "마트·쇼핑" -> "🛒"
        "교통" -> "🚕"
        "주거·통신" -> "🏠"
        "의료" -> "💊"
        "문화·여가" -> "🎬"
        "송금" -> "💸"
        "선물" -> "🎁"
        "리드·악기" -> "🎷"
        else -> "🧾"
    }
}
