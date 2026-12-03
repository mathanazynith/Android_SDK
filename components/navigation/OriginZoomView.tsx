import { type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';
import Reanimated, {
  Easing,
  Keyframe,
  useReducedMotion,
} from 'react-native-reanimated';
import type { DashboardLaunchOrigin } from './dashboardLaunchTransition';

interface OriginZoomViewProps {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  launchOrigin?: DashboardLaunchOrigin;
  duration?: number;
  exiting?: boolean;
}

export default function OriginZoomView({
  children,
  style,
  launchOrigin,
  duration = 440,
  exiting = true,
}: OriginZoomViewProps) {
  const reduceMotion = useReducedMotion();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const hasOriginRect = Boolean(launchOrigin?.width && launchOrigin.height && windowWidth > 0 && windowHeight > 0);
  const originScaleX = hasOriginRect ? Math.min(1, Math.max(0.001, launchOrigin!.width! / windowWidth)) : 0.94;
  const originScaleY = hasOriginRect ? Math.min(1, Math.max(0.001, launchOrigin!.height! / windowHeight)) : 0.94;

  if (reduceMotion) {
    return <Reanimated.View style={style}>{children}</Reanimated.View>;
  }

  return (
    <Reanimated.View
      style={[
        style,
        styles.container,
        launchOrigin && {
          transformOrigin: [launchOrigin.x, launchOrigin.y, 0],
        },
      ]}
      entering={hasOriginRect
        ? new Keyframe({
            0: { opacity: 0, borderRadius: 20, transform: [{ scaleX: originScaleX }, { scaleY: originScaleY }] },
            100: { opacity: 1, borderRadius: 0, transform: [{ scaleX: 1 }, { scaleY: 1 }], easing: Easing.bezier(0.22, 1, 0.36, 1) },
          }).duration(duration)
        : new Keyframe({
            0: { opacity: 0, transform: [{ scale: 0.94 }] },
            100: { opacity: 1, transform: [{ scale: 1 }], easing: Easing.bezier(0.22, 1, 0.36, 1) },
          }).duration(duration)}
      exiting={exiting
        ? hasOriginRect
          ? new Keyframe({
              0: { opacity: 1, borderRadius: 0, transform: [{ scaleX: 1 }, { scaleY: 1 }] },
              100: { opacity: 0, borderRadius: 20, transform: [{ scaleX: originScaleX }, { scaleY: originScaleY }], easing: Easing.bezier(0.4, 0, 0.8, 0.2) },
            }).duration(duration)
          : new Keyframe({
              0: { opacity: 1, transform: [{ scale: 1 }] },
              100: { opacity: 0, transform: [{ scale: 0.94 }], easing: Easing.bezier(0.4, 0, 0.8, 0.2) },
            }).duration(duration)
        : undefined}
    >
      {children}
    </Reanimated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
  },
});
