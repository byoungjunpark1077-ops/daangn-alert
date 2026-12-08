package kr.alimgagyebu.app.ui

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.core.app.NotificationManagerCompat
import java.text.NumberFormat
import java.util.Locale

val IncomeColor = Color(0xFF1E6FD9)
val TransferColor = Color(0xFF8A8F98)

@Composable
fun AppTheme(content: @Composable () -> Unit) {
    val scheme = if (isSystemInDarkTheme()) {
        darkColorScheme(primary = Color(0xFF7FCBA4), secondary = Color(0xFFF2C14E))
    } else {
        lightColorScheme(primary = Color(0xFF2F6B4F), secondary = Color(0xFFB8860B))
    }
    MaterialTheme(colorScheme = scheme, content = content)
}

private val won = NumberFormat.getNumberInstance(Locale.KOREA)
fun money(v: Long): String = won.format(v) + "원"

fun isListenerEnabled(ctx: Context): Boolean =
    NotificationManagerCompat.getEnabledListenerPackages(ctx).contains(ctx.packageName)

fun openListenerSettings(ctx: Context) {
    ctx.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
}

fun openAppDetails(ctx: Context) {
    ctx.startActivity(
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.packageName))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    )
}
