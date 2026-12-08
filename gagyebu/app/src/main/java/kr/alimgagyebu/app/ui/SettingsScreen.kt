package kr.alimgagyebu.app.ui

import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kr.alimgagyebu.app.RawLog
import kr.alimgagyebu.app.Repository
import kr.alimgagyebu.core.Direction
import kr.alimgagyebu.core.Parser
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private const val PASTE_PKG = "com.samsung.android.messaging"

@Composable
fun SettingsScreen(repo: Repository, version: Long, modifier: Modifier) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val enabled = remember(version) { isListenerEnabled(ctx) }
    var name by remember { mutableStateOf(repo.myName) }
    var sample by remember { mutableStateOf("") }
    var pasteResult by remember { mutableStateOf<String?>(null) }
    val logs by produceState(initialValue = emptyList<RawLog>(), version) {
        value = withContext(Dispatchers.IO) { repo.rawLogs(100) }
    }
    val export = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/csv")) { uri ->
        if (uri != null) scope.launch(Dispatchers.IO) {
            ctx.contentResolver.openOutputStream(uri)?.let { repo.exportCsv(it) }
        }
    }

    LazyColumn(modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("알림 읽기 권한", fontWeight = FontWeight.Bold)
                    Text(if (enabled) "✅ 켜짐 — 은행·카드·페이·문자 알림이 자동으로 들어옵니다." else "❌ 꺼짐",
                        fontSize = 14.sp)
                    if (!enabled) {
                        Button(onClick = { openListenerSettings(ctx) }) { Text("알림 읽기 권한 켜기") }
                        if (Build.VERSION.SDK_INT >= 33) {
                            Text(
                                "목록에서 눌러도 '제한된 설정'이라며 안 켜지면:\n" +
                                    "아래 버튼 → 오른쪽 위 ⋮ → '제한된 설정 허용' 후 다시 시도하세요. " +
                                    "(플레이스토어 밖에서 받은 앱이라 한 번 필요해요)",
                                fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            OutlinedButton(onClick = { openAppDetails(ctx) }) { Text("앱 정보 열기") }
                        }
                    }
                    Text("알림 내용은 이 휴대폰 안에만 저장되고 인터넷으로 보내지 않아요.",
                        fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }

        item {
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("내 이름", fontWeight = FontWeight.Bold)
                    Text("내 계좌끼리 옮긴 돈(예: 카카오페이 → 내 은행)을 이체로 묶을 때, 보낸/받은 사람이 나인지 확인하는 데 써요.",
                        fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    OutlinedTextField(name, { name = it; repo.myName = it }, singleLine = true,
                        placeholder = { Text("예: 홍길동") }, modifier = Modifier.fillMaxWidth())
                }
            }
        }

        item {
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("문자 붙여넣기 / 인식 시험", fontWeight = FontWeight.Bold)
                    Text("은행·카드 문자를 복사해 붙여넣으면 어떻게 읽히는지 보여주고, 가계부에 넣을 수도 있어요.",
                        fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    OutlinedTextField(sample, { sample = it; pasteResult = null }, minLines = 3,
                        modifier = Modifier.fillMaxWidth(), placeholder = { Text("[Web발신]\n신한카드(1234)승인 …") })
                    if (sample.isNotBlank()) {
                        val p = Parser.parse(PASTE_PKG, "", sample)
                        Text(
                            if (p == null) "인식 못 했어요 (금액·입금/출금/승인 같은 말이 필요해요)"
                            else "${p.institution} · ${if (p.direction == Direction.IN) "들어옴 +" else "나감 -"}${money(p.amount)}" +
                                (p.counterparty?.let { " · $it" } ?: "") + (if (p.isCancel) " · 취소" else ""),
                            fontSize = 14.sp,
                        )
                        if (p != null) {
                            Button(onClick = {
                                val text = sample
                                scope.launch(Dispatchers.IO) {
                                    val now = System.currentTimeMillis()
                                    val r = repo.ingest(PASTE_PKG, "", text, now, "paste|$now|${text.hashCode()}")
                                    withContext(Dispatchers.Main) { pasteResult = r ?: "이미 들어간 내용이에요"; sample = "" }
                                }
                            }) { Text("가계부에 넣기") }
                        }
                    }
                    pasteResult?.let { Text("→ $it", fontSize = 13.sp) }
                }
            }
        }

        item {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = {
                    val stamp = SimpleDateFormat("yyyyMMdd", Locale.KOREA).format(Date())
                    export.launch("가계부_$stamp.csv")
                }) { Text("엑셀(CSV)로 내보내기") }
            }
        }

        item {
            Text("최근 받은 금융 알림", fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 8.dp))
            Text("'인식 안 됨'이 있으면 그 알림 형식을 알려주세요. 고쳐 넣을게요.",
                fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (logs.isEmpty()) item { Text("아직 없어요.", color = MaterialTheme.colorScheme.onSurfaceVariant) }
        items(logs, key = { it.id }) { LogRow(it) }
    }
}

private val logFmt = SimpleDateFormat("M/d HH:mm", Locale.KOREA)

@Composable
private fun LogRow(l: RawLog) {
    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text("${logFmt.format(Date(l.time))} · ${l.title.ifBlank { l.pkg.substringAfterLast('.') }}",
                fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
            Text(l.result, fontSize = 12.sp, fontWeight = FontWeight.Medium,
                color = if (l.result == "인식 안 됨") MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
        }
        Text(l.text, fontSize = 13.sp, maxLines = 4)
        HorizontalDivider(Modifier.padding(top = 6.dp))
    }
}
