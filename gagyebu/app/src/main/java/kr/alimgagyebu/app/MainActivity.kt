package kr.alimgagyebu.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import kr.alimgagyebu.app.ui.AppRoot
import kr.alimgagyebu.app.ui.AppTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val repo = Repository.get(this)
        setContent { AppTheme { AppRoot(repo) } }
    }

    override fun onResume() {
        super.onResume()
        // 설정에서 알림 권한을 켜고 돌아왔을 때 화면을 새로 그리도록
        Repository.get(this).bump()
    }
}
