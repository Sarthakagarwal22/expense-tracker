import { AppRegistry, Platform } from 'react-native';
import { registerRootComponent } from 'expo';
import App from './src/App';
import {
  HEADLESS_SMS_TASK_NAME,
  headlessSmsTask,
} from './src/services/headlessSmsTask';

if (Platform.OS === 'android') {
  AppRegistry.registerHeadlessTask(
    HEADLESS_SMS_TASK_NAME,
    () => headlessSmsTask
  );
}

registerRootComponent(App);
