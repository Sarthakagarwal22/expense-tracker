const fs = require('fs');
const path = require('path');
const { withAndroidManifest, withDangerousMod } = require('@expo/config-plugins');

const SERVICE_NAME = '.BankNotificationListenerService';
const SERVICE_FILE = 'BankNotificationListenerService.kt';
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
      const sourcePath = path.join(
        projectRoot,
        'android-templates',
        SERVICE_FILE
      );

      if (!fs.existsSync(sourcePath)) {
        return modConfig;
      }

      fs.mkdirSync(packageDir, { recursive: true });
      const rawKotlin = fs.readFileSync(sourcePath, 'utf8');
      const updatedKotlin = rawKotlin.replace(
        /^package\s+.+$/m,
        `package ${packageName}`
      );
      fs.writeFileSync(path.join(packageDir, SERVICE_FILE), updatedKotlin, 'utf8');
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
