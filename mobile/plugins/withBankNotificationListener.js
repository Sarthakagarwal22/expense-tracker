const fs = require('fs');
const path = require('path');
const { withAndroidManifest, withDangerousMod } = require('@expo/config-plugins');

const SERVICE_NAME = '.BankNotificationListenerService';
const SERVICE_FILE = 'BankNotificationListenerService.kt';
const HEADLESS_SERVICE_NAME = '.BankSmsHeadlessTaskService';
const HEADLESS_SERVICE_FILE = 'BankSmsHeadlessTaskService.kt';
const DEFAULT_PACKAGE = 'com.expensetracker.household';

/**
 * Expo Config Plugin to wire BankNotificationListenerService on Android
 * when running `npx expo prebuild` or an EAS Build.
 *
 * Usage in app.json:
 *   "plugins": ["./plugins/withBankNotificationListener"]
 */
function withBankNotificationListenerManifest(config) {
  return withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults;
    const application = manifest.manifest.application?.[0];
    if (!application) {
      return modConfig;
    }

    if (!application.service) {
      application.service = [];
    }

    if (!manifest.manifest['uses-permission']) {
      manifest.manifest['uses-permission'] = [];
    }
    const hasWakeLock = manifest.manifest['uses-permission'].some(
      (p) => p.$?.['android:name'] === 'android.permission.WAKE_LOCK'
    );
    if (!hasWakeLock) {
      manifest.manifest['uses-permission'].push({
        $: { 'android:name': 'android.permission.WAKE_LOCK' },
      });
    }

    const alreadyRegistered = application.service.some(
      (svc) => svc.$?.['android:name'] === SERVICE_NAME
    );

      if (!alreadyRegistered) {
        application.service.push({
          $: {
            'android:name': SERVICE_NAME,
            'android:label': 'Expense Tracker Bank Alert Listener',
            'android:permission': 'android.permission.BIND_NOTIFICATION_LISTENER_SERVICE',
            'android:exported': 'false',
          },
          'intent-filter': [
            {
              action: [
                {
                  $: {
                    'android:name':
                      'android.service.notification.NotificationListenerService',
                  },
                },
              ],
            },
          ],
        });
      }

      const headlessRegistered = application.service.some(
        (svc) => svc.$?.['android:name'] === HEADLESS_SERVICE_NAME
      );
      if (!headlessRegistered) {
        application.service.push({
          $: {
            'android:name': HEADLESS_SERVICE_NAME,
            'android:exported': 'false',
          },
        });
      }

      return modConfig;
  });
}

function withBankNotificationListenerSource(config) {
  return withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const projectRoot = modConfig.modRequest.projectRoot;
      const packageName =
        modConfig.android?.package || DEFAULT_PACKAGE;
      const packageDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'java',
        ...packageName.split('.')
      );
      for (const fileName of [SERVICE_FILE, HEADLESS_SERVICE_FILE]) {
        const sourcePath = path.join(
          projectRoot,
          'android-templates',
          fileName
        );

        if (!fs.existsSync(sourcePath)) {
          continue;
        }

        fs.mkdirSync(packageDir, { recursive: true });
        const rawKotlin = fs.readFileSync(sourcePath, 'utf8');
        const updatedKotlin = rawKotlin.replace(
          /^package\s+.+$/m,
          `package ${packageName}`
        );
        fs.writeFileSync(path.join(packageDir, fileName), updatedKotlin, 'utf8');
      }
      return modConfig;
    },
  ]);
}

function withBankNotificationListener(config) {
  config = withBankNotificationListenerManifest(config);
  config = withBankNotificationListenerSource(config);
  return config;
}

module.exports = withBankNotificationListener;
