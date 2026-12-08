@file:OptIn(ExperimentalMaterial3Api::class)

package kr.alimgagyebu.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kr.alimgagyebu.app.Entry
import kr.alimgagyebu.app.Repository
import java.time.YearMonth

@Composable
fun AppRoot(repo: Repository) {
    var tab by rememberSaveable { mutableIntStateOf(0) }
    var monthStr by rememberSaveable { mutableStateOf(YearMonth.now().toString()) }
    var adding by rememberSaveable { mutableStateOf(false) }
    val month = YearMonth.parse(monthStr)
    val version by repo.version.collectAsState()

    val entries by produceState(initialValue = emptyList<Entry>(), month, version) {
        value = withContext(Dispatchers.IO) { repo.entriesIn(month) }
    }

    Scaffold(
        topBar = {
            TopAppBar(title = {
                if (tab == 2) {
                    Text("설정")
                } else {
                    MonthSwitcher(month) { monthStr = it.toString() }
                }
            })
        },
        bottomBar = {
            NavigationBar {
                NavigationBarItem(selected = tab == 0, onClick = { tab = 0 }, icon = { Text("📒", fontSize = 20.sp) }, label = { Text("내역") })
                NavigationBarItem(selected = tab == 1, onClick = { tab = 1 }, icon = { Text("📊", fontSize = 20.sp) }, label = { Text("통계") })
                NavigationBarItem(selected = tab == 2, onClick = { tab = 2 }, icon = { Text("⚙️", fontSize = 20.sp) }, label = { Text("설정") })
            }
        },
        floatingActionButton = {
            if (tab == 0) {
                FloatingActionButton(onClick = { adding = true }) { Text("+", fontSize = 26.sp) }
            }
        },
    ) { padding ->
        val m = Modifier.padding(padding)
        when (tab) {
            0 -> HistoryScreen(repo, entries, m, onOpenSettings = { tab = 2 })
            1 -> StatsScreen(entries, m)
            else -> SettingsScreen(repo, version, m)
        }
    }

    if (adding) AddDialog(repo) { adding = false }
}

@Composable
private fun MonthSwitcher(month: YearMonth, onChange: (YearMonth) -> Unit) {
    Row(
        Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
    ) {
        TextButton(onClick = { onChange(month.minusMonths(1)) }) { Text("◀", fontSize = 18.sp) }
        Text(
            "${month.year}년 ${month.monthValue}월",
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(horizontal = 12.dp),
        )
        TextButton(onClick = { onChange(month.plusMonths(1)) }) { Text("▶", fontSize = 18.sp) }
    }
}
