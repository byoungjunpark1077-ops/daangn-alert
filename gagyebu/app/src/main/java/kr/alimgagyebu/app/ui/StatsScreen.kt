package kr.alimgagyebu.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kr.alimgagyebu.app.Entry
import kr.alimgagyebu.core.Kind

@Composable
fun StatsScreen(entries: List<Entry>, modifier: Modifier) {
    val active = entries.filter { it.dupOf == null }
    val expense = active.filter { it.kind == Kind.EXPENSE }
    val byCategory = expense.groupBy { it.category }
        .mapValues { (_, l) -> l.sumOf { it.signedForKind } }
        .filterValues { it > 0 }
        .toList().sortedByDescending { it.second }
    val byInst = expense.groupBy { it.institution }
        .mapValues { (_, l) -> l.sumOf { it.signedForKind } }
        .filterValues { it > 0 }
        .toList().sortedByDescending { it.second }
    val total = byCategory.sumOf { it.second }.coerceAtLeast(1)

    LazyColumn(modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { Text("카테고리별 지출", fontWeight = FontWeight.Bold, fontSize = 17.sp) }
        if (byCategory.isEmpty()) item { Text("이 달 지출이 없어요.", color = MaterialTheme.colorScheme.onSurfaceVariant) }
        items(byCategory) { (cat, sum) -> Bar(cat, sum, sum.toFloat() / total) }

        if (byInst.isNotEmpty()) {
            item { Text("결제 수단별 지출", fontWeight = FontWeight.Bold, fontSize = 17.sp, modifier = Modifier.padding(top = 16.dp)) }
            items(byInst) { (inst, sum) -> Bar(inst, sum, sum.toFloat() / total) }
        }
    }
}

@Composable
private fun Bar(label: String, sum: Long, fraction: Float) {
    Column {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(label)
            Text("${money(sum)} (${(fraction * 100).toInt()}%)", fontWeight = FontWeight.Medium)
        }
        LinearProgressIndicator(
            progress = { fraction.coerceIn(0f, 1f) },
            modifier = Modifier.fillMaxWidth().height(8.dp).padding(top = 4.dp),
        )
    }
}
