import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

/**
 * Tracks the active soft-keyboard height in pixels across:
 * - iOS (`keyboardWillShow` / `keyboardWillHide`)
 * - Android including edge-to-edge modals (`keyboardDidShow` / `keyboardDidHide`)
 * - Mobile Web / PWAs (`window.visualViewport` resize)
 */
export function useKeyboardHeight(): number {
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  useEffect(() => {
    if (Platform.OS === 'web') {
      if (typeof window === 'undefined' || !window.visualViewport) {
        return undefined;
      }
      const viewport = window.visualViewport;
      const updateHeight = () => {
        const diff = Math.max(
          0,
          Math.round(window.innerHeight - viewport.height - viewport.offsetTop)
        );
        // Ignore tiny mobile browser chrome shifts (< 80px)
        setKeyboardHeight(diff > 80 ? diff : 0);
      };
      updateHeight();
      viewport.addEventListener('resize', updateHeight);
      viewport.addEventListener('scroll', updateHeight);
      return () => {
        viewport.removeEventListener('resize', updateHeight);
        viewport.removeEventListener('scroll', updateHeight);
      };
    }

    const showEvent =
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent =
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, (event) => {
      setKeyboardHeight(Math.max(0, Math.round(event.endCoordinates.height)));
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  return keyboardHeight;
}
