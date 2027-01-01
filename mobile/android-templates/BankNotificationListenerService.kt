package com.expensetracker.household

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Log
import com.facebook.react.HeadlessJsTaskService

/**
 * Local-only NotificationListenerService for Expense Tracker.
 *
 * PRIVACY & PLAY STORE NOTE:
 * - All notification inspection happens strictly on-device; raw notification
 *   text is never uploaded to any server.
 * - If you publish this app on Google Play, you MUST provide a prominent
 *   in-app disclosure and permission justification explaining that Notification
 *   Access is used solely to detect bank/UPI/card debit alerts locally and
 *   record/pre-fill expenses for user review.
 */
class BankNotificationListenerService : NotificationListenerService() {

    companion object {
        private const val TAG = "BankNotifListener"
        private const val DEEP_LINK_SCHEME = "expensetracker"
        private const val DEEP_LINK_HOST = "add-from-sms"
        private const val CHANNEL_ID = "bank-sms-detected"
        private const val CHANNEL_NAME = "Detected Bank Expenses"

        // Packages commonly delivering bank SMS, UPI alerts, or Gmail receipts
        private val ALLOWED_PACKAGES = setOf(
            "com.google.android.apps.messaging",
            "com.samsung.android.messaging",
            "com.android.mms",
            "com.google.android.gm",
            "com.google.android.apps.nbu.paisa.user", // Google Pay
            "com.phonepe.app",
            "net.one97.paytm",
            "in.org.npci.upiapp", // BHIM
            "in.amazon.mShop.android.shopping",
            "com.csam.icici.bank.imobile",
            "com.snapwork.hdfc",
            "com.sbi.lotusintouch",
            "com.axis.mobile",
            "com.msf.kbank.mobile"
        )

        private val CURRENCY_PATTERN = Regex(
            "(?:rs\\.?|inr|₹)\\s*[0-9][0-9,]*(?:\\.[0-9]{1,2})?",
            RegexOption.IGNORE_CASE
        )

        private val DEBIT_KEYWORDS = listOf(
            "debited",
            "deducted",
            "spent",
            "paid",
            "purchase",
            "sent",
            "withdrawn",
            "charged",
            "upi",
            "pos"
        )

        private val IGNORE_KEYWORDS = listOf(
            "otp",
            "one time password",
            "verification code",
            "refund",
            "cashback",
            "statement generated",
            "due on",
            "pre-approved"
        )
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        val posted = sbn ?: return
        val pkg = posted.packageName ?: return

        // Ignore our own notifications and unrelated apps
        if (pkg == applicationContext.packageName) return
        if (!ALLOWED_PACKAGES.contains(pkg)) return

        val extras = posted.notification?.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        val text = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()
            ?: extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty()

        val combined = listOf(title, text)
            .filter { it.isNotBlank() }
            .joinToString(" - ")
            .trim()

        if (!looksLikeDebitExpense(combined)) return

        Log.d(TAG, "Detected candidate bank debit notification from $pkg")

        // Pass DLT-like sender header when present in notification title
        val dltCandidate = title.trim().uppercase()
        val isDltHeader = Regex("^[A-Z]{2}-[A-Z0-9]{3,9}(?:-[STPG])?$").matches(dltCandidate) ||
            Regex("^[A-Z]{2}[A-Z0-9]{4,7}$").matches(dltCandidate)

        // Route locally into the app's `add-from-sms` deep-link handler so
        // omoi-sms-parser verifies the sender and parses the body on-device.
        val uriBuilder = Uri.Builder()
            .scheme(DEEP_LINK_SCHEME)
            .authority(DEEP_LINK_HOST)
            .appendQueryParameter("text", combined)
            .appendQueryParameter("source", pkg)

        if (isDltHeader) {
            uriBuilder.appendQueryParameter("sender", dltCandidate)
        }

        val deepLinkUri = uriBuilder.build()
        val launchIntent = Intent(Intent.ACTION_VIEW, deepLinkUri).apply {
            setPackage(applicationContext.packageName)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }

        // Try silent on-device Headless JS auto-add first (raw SMS never leaves device).
        // If Android restricts background service start, fall back to the tap-to-add notification.
        val startedHeadless = tryStartHeadlessTask(
            sender = if (isDltHeader) dltCandidate else title.trim(),
            text = combined,
            source = pkg
        )
        if (!startedHeadless) {
            postDetectedNotification(launchIntent, combined)
        }
    }

    private fun tryStartHeadlessTask(sender: String, text: String, source: String): Boolean {
        return try {
            val serviceIntent = Intent(applicationContext, BankSmsHeadlessTaskService::class.java).apply {
                putExtra("sender", sender)
                putExtra("text", text)
                putExtra("source", source)
            }
            applicationContext.startService(serviceIntent)
            HeadlessJsTaskService.acquireWakeLockNow(applicationContext)
            Log.d(TAG, "Started headless SMS auto-add task for $source")
            true
        } catch (err: Exception) {
            Log.w(TAG, "Headless task start blocked, falling back to tap notification: ${err.message}")
            false
        }
    }

    private fun postDetectedNotification(launchIntent: Intent, previewText: String) {
        try {
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    CHANNEL_NAME,
                    NotificationManager.IMPORTANCE_HIGH
                ).apply {
                    description = "Alerts when a bank or UPI debit notification is detected locally"
                    enableVibration(true)
                }
                manager.createNotificationChannel(channel)
            }

            val pendingFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }

            val notificationId = (System.currentTimeMillis() and 0x7FFFFFFF).toInt()
            val pendingIntent = PendingIntent.getActivity(
                this,
                notificationId,
                launchIntent,
                pendingFlags
            )

            val shortPreview = if (previewText.length > 90) {
                previewText.take(87) + "..."
            } else {
                previewText
            }

            val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Notification.Builder(this, CHANNEL_ID)
            } else {
                @Suppress("DEPRECATION")
                Notification.Builder(this)
            }

            val notification = builder
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle("Bank Expense Detected — Tap to Add")
                .setContentText(shortPreview)
                .setStyle(Notification.BigTextStyle().bigText(previewText))
                .setContentIntent(pendingIntent)
                .setAutoCancel(true)
                .build()

            manager.notify(notificationId, notification)
        } catch (err: Exception) {
            Log.w(TAG, "Unable to post detected notification: ${err.message}")
        }
    }

    private fun looksLikeDebitExpense(message: String): Boolean {
        if (message.length < 10) return false
        val lower = message.lowercase()
        if (IGNORE_KEYWORDS.any { lower.contains(it) }) return false
        if (!CURRENCY_PATTERN.containsMatchIn(message)) return false
        return DEBIT_KEYWORDS.any { lower.contains(it) }
    }
}
