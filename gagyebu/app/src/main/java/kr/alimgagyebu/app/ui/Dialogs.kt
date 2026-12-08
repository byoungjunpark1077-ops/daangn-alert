@file:OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)

package kr.alimgagyebu.app.ui

import android.app.DatePickerDialog
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kr.alimgagyebu.app.Entry
import kr.alimgagyebu.app.Repository
import kr.alimgagyebu.core.Categories
import kr.alimgagyebu.core.Direction
import kr.alimgagyebu.core.Kind
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private val fullFmt = DateTimeFormatter.ofPattern("yyyy년 M월 d일 HH:mm")

private fun categoriesFor(kind: Kind) = when (kind) {
    Kind.EXPENSE -> Categories.expense
    Kind.INCOME -> Categories.income
    Kind.TRANSFER -> listOf(Categories.TRANSFER)
}

@Composable
private fun KindAndCategory(kind: Kind, category: String, allowTransfer: Boolean, onKind: (Kind) -> Unit, onCategory: (String) -> Unit) {
    Text("구분", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Kind.entries.filter { allowTransfer || it != Kind.TRANSFER }.forEach { k ->
            FilterChip(selected = kind == k, onClick = { onKind(k) }, label = { Text(k.label) })
        }
    }
    if (kind != Kind.TRANSFER) {
        Text("카테고리", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            categoriesFor(kind).forEach { c ->
                FilterChip(selected = category == c, onClick = { onCategory(c) }, label = { Text(c) })
            }
        }
    } else {
        Text("이체는 수입·지출 합계에 넣지 않아요 (내 계좌끼리 옮긴 돈, 적금 넣기 등).", fontSize = 12.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
fun EditDialog(repo: Repository, e: Entry, partner: Entry?, onDismiss: () -> Unit) {
    var amount by remember(e.id) { mutableStateOf(e.amount.toString()) }
    var cp by remember(e.id) { mutableStateOf(e.counterparty.orEmpty()) }
    var memo by remember(e.id) { mutableStateOf(e.memo) }
    var kind by remember(e.id) { mutableStateOf(e.kind) }
    var category by remember(e.id) { mutableStateOf(e.category) }
    var confirmDelete by remember(e.id) { mutableStateOf(false) }
    var showRaw by remember(e.id) { mutableStateOf(false) }
    val dups = remember(e.id) { repo.duplicatesOf(e.id) }
    val time = Instant.ofEpochMilli(e.time).atZone(ZoneId.systemDefault()).format(fullFmt)

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (e.manual) "직접 넣은 내역" else "${e.institution} 알림") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(time, fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                OutlinedTextField(amount, { amount = it.filter(Char::isDigit) }, label = { Text("금액") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), singleLine = true,
                    modifier = Modifier.fillMaxWidth())
                OutlinedTextField(cp, { cp = it }, label = { Text("내용 (가맹점·보낸 사람)") }, singleLine = true,
                    modifier = Modifier.fillMaxWidth())
                OutlinedTextField(memo, { memo = it }, label = { Text("메모") }, singleLine = true,
                    modifier = Modifier.fillMaxWidth())
                KindAndCategory(kind, category, allowTransfer = true,
                    onKind = { kind = it; category = Categories.guess(cp, it, e.institution) },
                    onCategory = { category = it })

                if (partner != null && e.kind == Kind.TRANSFER) {
                    HorizontalDivider()
                    val sign = if (partner.direction == Direction.IN) "+" else "-"
                    Text("🔁 이체 짝: ${partner.institution} $sign${money(partner.amount)}", fontSize = 14.sp)
                    OutlinedButton(onClick = { repo.unpair(e.id); onDismiss() }) { Text("이체 아님 (짝 풀기)") }
                }

                if (dups.isNotEmpty()) {
                    HorizontalDivider()
                    Text("같은 거래로 보고 합친 알림", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                    dups.forEach { d ->
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("${d.institution} ${money(d.amount)}", fontSize = 13.sp, modifier = Modifier.weight(1f).padding(top = 12.dp))
                            TextButton(onClick = { repo.separate(d.id); onDismiss() }) { Text("따로 떼기") }
                        }
                    }
                }

                if (!e.rawText.isNullOrBlank()) {
                    TextButton(onClick = { showRaw = !showRaw }) { Text(if (showRaw) "원래 알림 숨기기" else "원래 알림 보기") }
                    if (showRaw) Text(e.rawText, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }

                HorizontalDivider()
                if (!confirmDelete) {
                    TextButton(onClick = { confirmDelete = true }) {
                        Text("삭제", color = MaterialTheme.colorScheme.error)
                    }
                } else {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        TextButton(onClick = { repo.delete(e.id); onDismiss() }) {
                            Text("정말 삭제", color = MaterialTheme.colorScheme.error, fontWeight = FontWeight.Bold)
                        }
                        TextButton(onClick = { confirmDelete = false }) { Text("아니요") }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                val a = amount.toLongOrNull()
                if (a != null && a > 0) {
                    repo.update(e, a, cp.trim(), if (kind == Kind.TRANSFER) Categories.TRANSFER else category, memo.trim(), kind)
                    onDismiss()
                }
            }) { Text("저장") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("닫기") } },
    )
}

@Composable
fun AddDialog(repo: Repository, onDismiss: () -> Unit) {
    val ctx = LocalContext.current
    var amount by remember { mutableStateOf("") }
    var cp by remember { mutableStateOf("") }
    var memo by remember { mutableStateOf("") }
    var inst by remember { mutableStateOf("현금") }
    var kind by remember { mutableStateOf(Kind.EXPENSE) }
    var category by remember { mutableStateOf("기타") }
    var date by remember { mutableLongStateOf(LocalDate.now().toEpochDay()) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("직접 넣기") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                val d = LocalDate.ofEpochDay(date)
                OutlinedButton(onClick = {
                    DatePickerDialog(ctx, { _, y, m, day -> date = LocalDate.of(y, m + 1, day).toEpochDay() },
                        d.year, d.monthValue - 1, d.dayOfMonth).show()
                }) { Text("📅 ${d.year}년 ${d.monthValue}월 ${d.dayOfMonth}일") }
                OutlinedTextField(amount, { amount = it.filter(Char::isDigit) }, label = { Text("금액") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), singleLine = true,
                    modifier = Modifier.fillMaxWidth())
                OutlinedTextField(cp, {
                    cp = it
                    category = Categories.guess(it, kind)
                }, label = { Text("내용") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(inst, { inst = it }, label = { Text("결제 수단 (현금, 카드 이름 등)") }, singleLine = true,
                    modifier = Modifier.fillMaxWidth())
                OutlinedTextField(memo, { memo = it }, label = { Text("메모") }, singleLine = true,
                    modifier = Modifier.fillMaxWidth())
                Spacer(Modifier.height(4.dp))
                KindAndCategory(kind, category, allowTransfer = false,
                    onKind = { kind = it; category = Categories.guess(cp, it) },
                    onCategory = { category = it })
            }
        },
        confirmButton = {
            TextButton(onClick = {
                val a = amount.toLongOrNull()
                if (a != null && a > 0) {
                    val day = LocalDate.ofEpochDay(date)
                    val t = if (day == LocalDate.now()) LocalTime.now() else LocalTime.NOON
                    val millis = day.atTime(t).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()
                    repo.addManual(millis, a, kind, inst.trim(), cp.trim(), category, memo.trim())
                    onDismiss()
                }
            }) { Text("넣기") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("취소") } },
    )
}
