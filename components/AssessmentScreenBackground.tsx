import { Image } from 'expo-image';
import { useTheme } from '../contexts/ThemeContext';
import { StyleSheet, View } from 'react-native';

export default function AssessmentScreenBackground() {
  const { isDark } = useTheme();
  const overlayColor = isDark ? 'rgba(0, 0, 0, 0.46)' : 'rgba(210, 210, 210, 0.64)';

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Image
        source={require('../assets/images/assessment-runner-background.png')}
        contentFit="cover"
        contentPosition={{ left: '35%', top: '50%' }}
        style={StyleSheet.absoluteFill}
      />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: overlayColor }]} />
    </View>
  );
}
