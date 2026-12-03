import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  Keyframe,
  interpolate,
  runOnJS,
  useReducedMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  Extrapolation,
} from 'react-native-reanimated';
import {
  releaseLaunchOrigin,
  resolveLaunchOrigin,
  type DashboardLaunchOrigin,
} from './dashboardLaunchTransition';

const OPEN_EASING = Easing.bezier(0.22, 1, 0.36, 1);
const CLOSE_EASING = Easing.bezier(0.4, 0, 0.8, 0.2);
const MANUAL_CLOSE_DURATION = 440;
const ANCHORED_SPRING = { damping: 20, stiffness: 140, mass: 1 };
const clampScale = (value: number) => Math.min(1, Math.max(0.001, value));

const TransitionCloseContext = createContext<((onClose: () => void) => void) | null>(null);

export const useTabZoomTransitionClose = () => useContext(TransitionCloseContext);

interface TabZoomTransitionProps {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  animate?: boolean;
  manualClose?: boolean;
  opaqueTransition?: boolean;
  launchOrigin?: DashboardLaunchOrigin;
  originDuration?: number;
  originCloseDuration?: number;
}

export default function TabZoomTransition({
  children,
  style,
  animate = true,
  manualClose = false,
  opaqueTransition = false,
  launchOrigin,
  originDuration,
  originCloseDuration,
}: TabZoomTransitionProps) {
  const reduceMotion = useReducedMotion();
  const shouldAnimate = animate && !reduceMotion;
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const hasOriginRect = Boolean(
    launchOrigin?.width && launchOrigin.height && windowWidth > 0 && windowHeight > 0,
  );
  const usesAnchoredClose = Boolean(
    manualClose
      && launchOrigin
      && Number.isFinite(launchOrigin.x)
      && Number.isFinite(launchOrigin.y)
      && launchOrigin.width
      && launchOrigin.height,
  );
  const transitionRootRef = useRef<View>(null);
  const originScaleX = hasOriginRect
    ? Math.min(1, Math.max(0.001, launchOrigin!.width! / windowWidth))
    : 0.02;
  const originScaleY = hasOriginRect
    ? Math.min(1, Math.max(0.001, launchOrigin!.height! / windowHeight))
    : 0.02;
  const launchAnchorId = launchOrigin?.anchorId;
  const closeProgress = useSharedValue(0);
  const anchoredProgress = useSharedValue(usesAnchoredClose && shouldAnimate ? 0 : 1);
  const anchorX = useSharedValue(0);
  const anchorY = useSharedValue(0);
  const anchorScaleX = useSharedValue(0.94);
  const anchorScaleY = useSharedValue(0.94);
  const anchorRadius = useSharedValue(18);
  const closeStarted = useRef(false);
  const openStarted = useRef(false);
  const [isClosing, setIsClosing] = useState(false);

  const measureAnchorInTransitionRoot = useCallback((
    origin: DashboardLaunchOrigin,
    onMeasured: (valid: boolean) => void,
  ) => {
    const root = transitionRootRef.current;
    if (!root) {
      onMeasured(false);
      return;
    }

    root.measureInWindow((rootX, rootY, rootWidth, rootHeight) => {
      const valid = [rootX, rootY, rootWidth, rootHeight, origin.x, origin.y]
        .every(Number.isFinite)
        && rootWidth > 0
        && rootHeight > 0
        && Boolean(origin.width && origin.height);
      if (!valid) {
        onMeasured(false);
        return;
      }

      anchorX.set(origin.x - rootX);
      anchorY.set(origin.y - rootY);
      anchorScaleX.set(clampScale(origin.width! / rootWidth));
      anchorScaleY.set(clampScale(origin.height! / rootHeight));
      anchorRadius.set(Math.min(24, Math.max(8, Math.min(origin.width!, origin.height!) * 0.2)));
      onMeasured(true);
    });
  }, [anchorRadius, anchorScaleX, anchorScaleY, anchorX, anchorY]);

  const startAnchoredOpen = useCallback(() => {
    if (!usesAnchoredClose || !launchOrigin || openStarted.current) return;
    openStarted.current = true;
    resolveLaunchOrigin(launchOrigin, (resolvedOrigin) => {
      if (closeStarted.current) return;
      if (!resolvedOrigin) {
        console.warn('[Navigation] Could not resolve the Profile Info zoom origin.');
        anchoredProgress.set(1);
        return;
      }
      measureAnchorInTransitionRoot(resolvedOrigin, (valid) => {
        if (closeStarted.current) return;
        if (!valid) {
          console.warn('[Navigation] Could not measure the Profile Info transition bounds.');
          anchoredProgress.set(1);
          return;
        }
        anchoredProgress.set(shouldAnimate
          ? originDuration
            ? withTiming(1, { duration: originDuration, easing: OPEN_EASING })
            : withSpring(1, ANCHORED_SPRING)
          : 1);
      });
    });
  }, [anchoredProgress, launchOrigin, measureAnchorInTransitionRoot, originDuration, shouldAnimate, usesAnchoredClose]);

  const closeToOrigin = useCallback((onClose: () => void) => {
    if (closeStarted.current) return;
    closeStarted.current = true;
    if (!shouldAnimate) {
      onClose();
      return;
    }

    if (usesAnchoredClose && launchOrigin) {
      resolveLaunchOrigin(launchOrigin, (resolvedOrigin) => {
        if (!resolvedOrigin) {
          console.warn('[Navigation] Could not resolve the Profile Info return anchor.');
          onClose();
          return;
        }
        measureAnchorInTransitionRoot(resolvedOrigin, (valid) => {
          if (!valid) {
            console.warn('[Navigation] Could not measure the Profile Info return bounds.');
            onClose();
            return;
          }
          const closeDuration = originCloseDuration ?? originDuration;
          anchoredProgress.set(closeDuration
            ? withTiming(0, { duration: closeDuration, easing: CLOSE_EASING }, (finished) => {
                if (finished) runOnJS(onClose)();
              })
            : withSpring(0, ANCHORED_SPRING, (finished) => {
                if (finished) runOnJS(onClose)();
              }));
        });
      });
      return;
    }

    setIsClosing(true);
    closeProgress.set(withTiming(1, {
      duration: MANUAL_CLOSE_DURATION,
      easing: CLOSE_EASING,
    }, (finished) => {
      if (finished) runOnJS(onClose)();
    }));
  }, [
    anchoredProgress,
    closeProgress,
    launchOrigin,
    measureAnchorInTransitionRoot,
    originCloseDuration,
    originDuration,
    shouldAnimate,
    usesAnchoredClose,
  ]);

  const anchoredStyle = useAnimatedStyle(() => ({
    opacity: interpolate(anchoredProgress.value, [0, 1], [0, 1], Extrapolation.CLAMP),
    borderRadius: interpolate(
      anchoredProgress.value,
      [0, 1],
      [anchorRadius.value, 0],
      Extrapolation.CLAMP,
    ),
    transformOrigin: [anchorX.value, anchorY.value, 0],
    transform: [
      { scaleX: interpolate(anchoredProgress.value, [0, 1], [anchorScaleX.value, 1]) },
      { scaleY: interpolate(anchoredProgress.value, [0, 1], [anchorScaleY.value, 1]) },
    ],
  }));

  const closeStyle = useAnimatedStyle(() => ({
    opacity: 1 - closeProgress.value,
    borderRadius: interpolate(
      closeProgress.value,
      [0, 1],
      [0, hasOriginRect
        ? Math.min(24, Math.max(8, Math.min(launchOrigin!.width!, launchOrigin!.height!) * 0.2))
        : 18],
    ),
    transform: [
      { scaleX: interpolate(closeProgress.value, [0, 1], [1, hasOriginRect ? originScaleX : 0.94]) },
      { scaleY: interpolate(closeProgress.value, [0, 1], [1, hasOriginRect ? originScaleY : 0.94]) },
    ],
  }));

  useEffect(() => () => {
    if (launchAnchorId) releaseLaunchOrigin({ x: 0, y: 0, anchorId: launchAnchorId });
  }, [launchAnchorId]);

  return (
    <TransitionCloseContext.Provider value={manualClose ? closeToOrigin : null}>
      <Animated.View
        ref={transitionRootRef}
        collapsable={false}
        onLayout={startAnchoredOpen}
        style={[
          styles.container,
          style,
          usesAnchoredClose
            ? anchoredStyle
            : launchOrigin && {
            transformOrigin: [launchOrigin.x, launchOrigin.y, 0],
          },
          isClosing && !usesAnchoredClose && closeStyle,
        ]}
        entering={shouldAnimate && !usesAnchoredClose
          ? launchOrigin
            ? hasOriginRect
              ? new Keyframe({
                  0: { opacity: opaqueTransition ? 1 : 0, borderRadius: Math.min(24, Math.max(8, Math.min(launchOrigin!.width!, launchOrigin!.height!) * 0.2)), transform: [{ scaleX: originScaleX }, { scaleY: originScaleY }] },
                  100: {
                    opacity: 1,
                    borderRadius: 0,
                    transform: [{ scaleX: 1 }, { scaleY: 1 }],
                    easing: OPEN_EASING,
                  },
                }).duration(originDuration ?? 440)
              : new Keyframe({
                  0: { opacity: opaqueTransition ? 1 : 0, transform: [{ scale: 0.94 }] },
                  100: { opacity: 1, transform: [{ scale: 1 }], easing: OPEN_EASING },
                }).duration(360)
            : new Keyframe({
                0: { opacity: 0, transform: [{ scale: 0.97 }] },
                100: { opacity: 1, transform: [{ scale: 1 }], easing: OPEN_EASING },
              }).duration(380)
          : undefined}
        exiting={shouldAnimate && !manualClose && !usesAnchoredClose
          ? launchOrigin && hasOriginRect
            ? new Keyframe({
                0: { opacity: 1, borderRadius: 0, transform: [{ scaleX: 1 }, { scaleY: 1 }] },
                100: {
                  opacity: opaqueTransition ? 1 : 0,
                  borderRadius: Math.min(24, Math.max(8, Math.min(launchOrigin.width!, launchOrigin.height!) * 0.2)),
                  transform: [{ scaleX: originScaleX }, { scaleY: originScaleY }],
                  easing: CLOSE_EASING,
                },
              }).duration(originDuration ?? 440)
            : launchOrigin
              ? new Keyframe({
                  0: { opacity: 1, transform: [{ scale: 1 }] },
                  100: { opacity: opaqueTransition ? 1 : 0, transform: [{ scale: 0.94 }], easing: CLOSE_EASING },
                }).duration(360)
              : new Keyframe({
                  0: { opacity: 1, transform: [{ scale: 1 }] },
                  100: { opacity: 0, transform: [{ scale: 0.97 }], easing: CLOSE_EASING },
                }).duration(260)
          : undefined}
      >
        {children}
      </Animated.View>
    </TransitionCloseContext.Provider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    overflow: 'hidden',
  },
});
