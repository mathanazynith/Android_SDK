import { Feather } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../contexts/ThemeContext';
import { getBackendErrorMessage } from '../service/api';
import { garminAPI } from '../src/services/garminApi';

type ValidationState = 'checking' | 'connected' | 'failed';

const callbackErrorMessage = (code?: string) => {
  switch (code) {
    case 'GARMIN_IDENTITY_LOOKUP_FAILED':
      return 'Garmin authorization completed, but the Garmin account could not be linked to this ZyRun account.';
    case 'GARMIN_NOT_CONFIGURED':
      return 'Garmin Connect is not fully configured on the server.';
    case 'OAUTH_DENIED':
      return 'Garmin authorization was declined or canceled.';
    case 'OAUTH_TOKEN_EXCHANGE_FAILED':
      return 'Garmin approved the request, but ZyRun could not complete the secure connection.';
    case 'OAUTH_STATE_INVALID':
      return 'This Garmin sign-in request expired or was already used. Start a new connection.';
    case 'TOKEN_ENCRYPTION_ERROR':
      return 'The server could not securely save the Garmin connection.';
    default:
      return code ? `Garmin connection failed (${code}).` : 'The Garmin connection could not be confirmed.';
  }
};

/** Validates Garmin's callback and returns to Garmin settings. */
export default function GarminOAuthRedirectScreen() {
  const params = useLocalSearchParams<{ garmin?: string | string[]; code?: string | string[] }>();
  const callbackResult = Array.isArray(params.garmin) ? params.garmin[0] : params.garmin;
  const callbackCode = Array.isArray(params.code) ? params.code[0] : params.code;
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<ValidationState>('checking');
  const [message, setMessage] = useState('Checking the Garmin connection with ZyRun…');

  const validateConnection = useCallback(async () => {
    setState('checking');
    setMessage('Checking the Garmin connection with ZyRun…');
    if (callbackResult === 'error') {
      setState('failed');
      setMessage(callbackErrorMessage(callbackCode));
      return;
    }

    try {
      const response = await garminAPI.getStatus();
      if (response.data.data.connected) {
        setState('connected');
        setMessage('Your Garmin account is connected to ZyRun.');
      } else {
        setState('failed');
        setMessage(callbackResult === 'connected'
          ? 'Garmin returned to ZyRun, but the server has not confirmed the connection.'
          : 'The Garmin callback did not confirm a completed connection. Start again from Settings.');
      }
    } catch (error) {
      setState('failed');
      setMessage(getBackendErrorMessage(error, 'ZyRun could not verify the Garmin connection. Check your internet connection and try again.'));
    }
  }, [callbackCode, callbackResult]);

  useEffect(() => {
    void validateConnection();
  }, [validateConnection]);

  useEffect(() => {
    if (state === 'checking') return;
    const returnTimer = setTimeout(() => {
      router.replace({
        pathname: '/(app)/dashboard',
        params: { openGarminSettings: '1' },
      } as any);
    }, 1400);
    return () => clearTimeout(returnTimer);
  }, [state]);

  const isConnected = state === 'connected';
  const isChecking = state === 'checking';

  return (
    <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}>
      <View style={[styles.iconCircle, { backgroundColor: isConnected ? '#22C55E22' : isChecking ? colors.surfaceRaised : '#EF444422' }]}>
        {isChecking
          ? <ActivityIndicator size="large" color={colors.primary} />
          : <Feather name={isConnected ? 'check' : 'x'} size={34} color={isConnected ? '#22C55E' : '#EF4444'} />}
      </View>
      <Text style={[styles.title, { color: colors.text }]}>
        {isChecking ? 'Verifying Garmin' : isConnected ? 'Garmin connected' : 'Connection not completed'}
      </Text>
      <Text accessibilityRole="alert" style={[styles.message, { color: colors.textSecondary }]}>{message}</Text>
      {!isChecking ? <Text style={[styles.returnHint, { color: colors.textTertiary }]}>Returning to Garmin settings…</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28 },
  iconCircle: { width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center', marginBottom: 22 },
  title: { fontSize: 23, lineHeight: 30, fontWeight: '800', textAlign: 'center' },
  message: { maxWidth: 340, marginTop: 10, fontSize: 15, lineHeight: 22, textAlign: 'center' },
  returnHint: { marginTop: 20, fontSize: 13 },
});
