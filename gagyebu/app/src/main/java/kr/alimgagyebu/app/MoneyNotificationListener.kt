package kr.alimgagyebu.app

import android.app.Notification
import android.os.Bundle
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import java.util.concurrent.Executors

/**
 * 휴대폰에 뜨는 알림을 받아서, 은행·카드·페이·문자 알림이면 가계부에 넣는다.
 * 알림 내용은 이 휴대폰 안에만 저장되고 어디로도 보내지 않는다.
 */
class MoneyNotificationListener : NotificationListenerService() {

    override fun onListenerConnected() {
        // 권한을 켠 순간 이미 떠 있던 알림도 읽는다 (중복은 지문으로 걸러짐)
        val current = try { activeNotifications } catch (e: Exception) { null } ?: return
        current.forEach { handle(it) }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) = handle(sbn)

    private fun handle(sbn: StatusBarNotification) {
        if (sbn.packageName == packageName) return
        val n = sbn.notification ?: return
        if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
        val ex = n.extras ?: return
        val pkg = sbn.packageName
        val title = ex.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()

        val items = mutableListOf<Triple<String, Long, String>>() // text, time, fingerprint

        // 문자 앱은 같은 발신번호 문자를 한 알림에 묶어서 보여줘서, 메시지를 하나씩 꺼낸다
        @Suppress("DEPRECATION")
        val messages = ex.getParcelableArray(Notification.EXTRA_MESSAGES)
        if (!messages.isNullOrEmpty()) {
            for (m in messages) {
                val b = m as? Bundle ?: continue
                val text = b.getCharSequence("text")?.toString() ?: continue
                val time = b.getLong("time").takeIf { it > 0 } ?: sbn.postTime
                items += Triple(text, time, "$pkg|msg|$time|${text.hashCode()}")
            }
        } else {
            val big = ex.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()
            val text = ex.getCharSequence(Notification.EXTRA_TEXT)?.toString()
            val lines = ex.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)?.joinToString("\n")
            val body = listOf(big, text, lines).firstOrNull { !it.isNullOrBlank() } ?: return
            val whenTime = if (n.`when` > 0) n.`when` else sbn.postTime
            items += Triple(body, sbn.postTime, "$pkg|${sbn.key}|$whenTime|${(title + body).hashCode()}")
        }

        val repo = Repository.get(applicationContext)
        worker.execute {
            for ((text, time, fp) in items) {
                runCatching { repo.ingest(pkg, title, text, time, fp) }
            }
        }
    }

    companion object {
        private val worker = Executors.newSingleThreadExecutor()
    }
}
