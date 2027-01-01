package com.expensetracker.household

import android.content.Intent
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig

/**
 * Silent background JS task runner invoked by BankNotificationListenerService.
 *
 * Runs the existing shared TypeScript SMS parser (`omoi-sms-parser` + curated
 * merchant rules) completely on-device, then posts ONLY the structured expense
 * JSON to `/api/expenses` (raw SMS text never leaves the device).
 */
class BankSmsHeadlessTaskService : HeadlessJsTaskService() {

    companion object {
        const val TASK_NAME = "BankSmsAutoAddTask"
        // 90s timeout comfortably survives Render free-tier cold starts
        private const val TASK_TIMEOUT_MS = 90_000L
    }

    override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig? {
        val extras = intent?.extras ?: return null
        return HeadlessJsTaskConfig(
            TASK_NAME,
            Arguments.fromBundle(extras),
            TASK_TIMEOUT_MS,
            true // allowedInForeground so it works in every app state
        )
    }
}
