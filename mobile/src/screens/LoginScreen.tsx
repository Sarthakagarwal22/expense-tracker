import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as WebBrowser from 'expo-web-browser';
import { getGoogleLoginUrl, pollMobileAuthSession } from '../services/api';

WebBrowser.maybeCompleteAuthSession();

export interface LoginScreenProps {
  onTokenReceived: (token: string) => Promise<void>;
}

const POLL_INTERVAL_MS = 1500;
const POLL_MAX_ATTEMPTS = 80; // ~2 minutes

function createRandomNonce(): string {
  let result = '';
  for (let i = 0; i < 48; i += 1) {
    result += Math.floor(Math.random() * 16).toString(16);
  }
  return result;
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  return fallback;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onTokenReceived }) => {
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isMountedRef = useRef(true);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const activeNonceRef = useRef<string | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    activeNonceRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      isMountedRef.current = false;
      stopPolling();
    };
  }, [stopPolling]);

  const startPollingForToken = useCallback(
    (nonce: string) => {
      stopPolling();
      activeNonceRef.current = nonce;
      let attempts = 0;

      pollTimerRef.current = setInterval(async () => {
        if (activeNonceRef.current !== nonce) {
          return;
        }
        attempts += 1;
        if (attempts > POLL_MAX_ATTEMPTS) {
          stopPolling();
          if (isMountedRef.current) {
            setLoading(false);
            setStatusMessage(null);
            setError('Sign-in timed out. Please try again.');
          }
          return;
        }

        try {
          const result = await pollMobileAuthSession(nonce);
          if (result.status === 'ready' && result.token) {
            stopPolling();
            try {
              await WebBrowser.dismissBrowser();
            } catch {
              // Browser may already be closed
            }
            if (isMountedRef.current) {
              setStatusMessage('Completing sign-in...');
            }
            await onTokenReceived(result.token);
            if (isMountedRef.current) {
              setLoading(false);
              setStatusMessage(null);
            }
          }
        } catch {
          // Ignore transient polling errors while the user is signing in
        }
      }, POLL_INTERVAL_MS);
    },
    [onTokenReceived, stopPolling]
  );

  const handleGoogleLogin = async () => {
    setError(null);
    setStatusMessage('Waiting for Google sign-in...');
    setLoading(true);

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.location.href = getGoogleLoginUrl({
        platform: 'web',
        returnTo: window.location.origin,
      });
      return;
    }

    try {
      const nonce = createRandomNonce();
      const loginUrl = getGoogleLoginUrl({ nonce });
      startPollingForToken(nonce);
      await WebBrowser.openBrowserAsync(loginUrl);
    } catch (err) {
      stopPolling();
      if (isMountedRef.current) {
        setStatusMessage(null);
        setLoading(false);
        setError(
          getErrorMessage(
            err,
            'Could not open Google sign-in. Please try again.'
          )
        );
      }
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        <View style={styles.card}>
          <View style={styles.badge}>
            <Text style={styles.badgeEmoji}>💰</Text>
          </View>

          <Text style={styles.title}>Household Expense Tracker</Text>
          <Text style={styles.subtitle}>
            Track shared household expenses, split contributions fairly, and
            keep everyone on the same budget together.
          </Text>

          {error ? (
            <View style={styles.errorContainer} accessibilityRole="alert">
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          {statusMessage ? (
            <Text style={styles.statusText}>{statusMessage}</Text>
          ) : null}

          <TouchableOpacity
            style={[styles.button, loading && styles.buttonDisabled]}
            onPress={() => void handleGoogleLogin()}
            disabled={loading}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Continue with Google"
          >
            {loading ? (
              <View style={styles.loadingRow}>
                <ActivityIndicator size="small" color="#ffffff" />
                <Text style={styles.buttonText}>Signing in...</Text>
              </View>
            ) : (
              <Text style={styles.buttonText}>Continue with Google</Text>
            )}
          </TouchableOpacity>

          {loading ? (
            <TouchableOpacity
              style={styles.cancelLink}
              onPress={() => {
                stopPolling();
                setLoading(false);
                setStatusMessage(null);
              }}
            >
              <Text style={styles.cancelLinkText}>Cancel</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#0b1120',
  },
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: '#111827',
    borderRadius: 20,
    paddingVertical: 36,
    paddingHorizontal: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#1e293b',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.06,
    shadowRadius: 16,
    elevation: 3,
  },
  badge: {
    width: 76,
    height: 76,
    borderRadius: 24,
    backgroundColor: '#064e3b',
    borderWidth: 1,
    borderColor: '#047857',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  badgeEmoji: {
    fontSize: 36,
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    color: '#f8fafc',
    textAlign: 'center',
    marginBottom: 10,
  },
  subtitle: {
    fontSize: 15,
    lineHeight: 22,
    color: '#94a3b8',
    textAlign: 'center',
    marginBottom: 28,
  },
  errorContainer: {
    width: '100%',
    backgroundColor: '#450a0a',
    borderWidth: 1,
    borderColor: '#7f1d1d',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    marginBottom: 16,
  },
  errorText: {
    fontSize: 13,
    lineHeight: 18,
    color: '#f87171',
    textAlign: 'center',
    fontWeight: '500',
  },
  statusText: {
    fontSize: 13,
    color: '#818cf8',
    marginBottom: 14,
    fontWeight: '500',
  },
  button: {
    width: '100%',
    backgroundColor: '#818cf8',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 50,
  },
  buttonDisabled: {
    opacity: 0.7,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  buttonText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '600',
  },
  cancelLink: {
    marginTop: 14,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  cancelLinkText: {
    fontSize: 14,
    color: '#94a3b8',
    fontWeight: '600',
  },
});
