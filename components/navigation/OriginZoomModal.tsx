import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Modal, View, useWindowDimensions, type ModalProps } from 'react-native';
import Animated, {
  Easing,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import type { DashboardLaunchOrigin } from './dashboardLaunchTransition';
import { releaseLaunchOrigin, resolveLaunchOrigin } from './dashboardLaunchTransition';

interface OriginZoomModalProps extends Omit<ModalProps, 'visible' | 'animationType' | 'children' | 'onShow'> {
  visible: boolean;
  children: ReactNode;
  launchOrigin?: DashboardLaunchOrigin;
  duration?: number;
  opacityDuration?: number;
  closeDuration?: number;
  closeOpacityDuration?: number;
  onExitComplete?: () => void;
  onShow?: () => void;
}

const OPEN_EASING = Easing.bezier(0.22, 1, 0.36, 1);
const CLOSE_EASING = Easing.bezier(0.4, 0, 0.8, 0.2);
const clampScale = (value: number) => Math.min(1, Math.max(0.001, value));

export default function OriginZoomModal({
  visible,
  children,
  launchOrigin,
  duration = 440,
  opacityDuration = Math.min(duration, 320),
  closeDuration = duration,
  closeOpacityDuration = Math.min(closeDuration, 320),
  onExitComplete,
  onShow,
  transparent = true,
  ...modalProps
}: OriginZoomModalProps) {
  const reduceMotion = useReducedMotion();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const rootRef = useRef<View>(null);
  const latestVisibleRef = useRef(visible);
  latestVisibleRef.current = visible;
  const presentedRef = useRef(visible);
  const closingRef = useRef(false);
  const entryRequestRef = useRef(0);
  const entryCompleteRef = useRef(false);
  const activeOriginRef = useRef(launchOrigin);
  const [presented, setPresented] = useState(visible);
  const [cachedChildren, setCachedChildren] = useState<ReactNode>(children);
  const progress = useSharedValue(reduceMotion || !visible ? 1 : 0);
  const opacity = useSharedValue(reduceMotion || !visible ? 1 : 0);
  const anchorX = useSharedValue(windowWidth / 2);
  const anchorY = useSharedValue(windowHeight / 2);
  const anchorScaleX = useSharedValue(launchOrigin?.width && windowWidth > 0
    ? clampScale(launchOrigin.width / windowWidth)
    : 0.96);
  const anchorScaleY = useSharedValue(launchOrigin?.height && windowHeight > 0
    ? clampScale(launchOrigin.height / windowHeight)
    : 0.96);
  const anchorRadius = useSharedValue(20);

  useLayoutEffect(() => {
    if (visible) setCachedChildren(children);
  }, [children, visible]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    borderRadius: interpolate(progress.value, [0, 1], [anchorRadius.value, 0]),
    overflow: 'hidden' as const,
    transformOrigin: [anchorX.value, anchorY.value, 0],
    transform: [
      { scaleX: interpolate(progress.value, [0, 1], [anchorScaleX.value, 1]) },
      { scaleY: interpolate(progress.value, [0, 1], [anchorScaleY.value, 1]) },
    ],
  }));

  const setPresentedState = (next: boolean) => {
    presentedRef.current = next;
    setPresented(next);
  };

  const setGeometry = useCallback((
    origin: DashboardLaunchOrigin | undefined,
    rootX: number,
    rootY: number,
    width: number,
    height: number,
  ) => {
    const hasRect = Boolean(origin?.width && origin.height && width > 0 && height > 0);
    anchorX.value = origin ? origin.x - rootX : width / 2;
    anchorY.value = origin ? origin.y - rootY : height / 2;
    anchorScaleX.value = hasRect ? clampScale(origin!.width! / width) : 0.96;
    anchorScaleY.value = hasRect ? clampScale(origin!.height! / height) : 0.96;
    anchorRadius.value = hasRect
      ? Math.min(24, Math.max(8, Math.min(origin!.width!, origin!.height!) * 0.2))
      : 18;
  }, [anchorRadius, anchorScaleX, anchorScaleY, anchorX, anchorY]);

  const finishClose = useCallback(() => {
    if (latestVisibleRef.current) return;
    closingRef.current = false;
    entryCompleteRef.current = false;
    const originToRelease = activeOriginRef.current;
    activeOriginRef.current = undefined;
    releaseLaunchOrigin(originToRelease);
    setCachedChildren(null);
    setPresentedState(false);
    onExitComplete?.();
  }, [onExitComplete]);

  const markEntryComplete = useCallback(() => {
    if (latestVisibleRef.current) entryCompleteRef.current = true;
  }, []);

  const animateIn = useCallback((origin: DashboardLaunchOrigin | undefined) => {
    const requestId = ++entryRequestRef.current;
    const root = rootRef.current;
    const start = (rootX: number, rootY: number, width: number, height: number) => {
      if (requestId !== entryRequestRef.current || !latestVisibleRef.current) return;
      const hasValidRoot = [rootX, rootY, width, height].every(Number.isFinite) && width > 0 && height > 0;
      const rootWidth = hasValidRoot ? width : windowWidth;
      const rootHeight = hasValidRoot ? height : windowHeight;
      setGeometry(origin, hasValidRoot ? rootX : 0, hasValidRoot ? rootY : 0, rootWidth, rootHeight);
      activeOriginRef.current = origin;
      progress.value = reduceMotion
        ? 1
        : withTiming(1, { duration, easing: OPEN_EASING }, (finished) => {
            if (finished) runOnJS(markEntryComplete)();
          });
      opacity.value = reduceMotion
        ? 1
        : withTiming(1, { duration: opacityDuration, easing: OPEN_EASING });
      if (reduceMotion) entryCompleteRef.current = true;
    };

    if (!root) {
      start(0, 0, windowWidth, windowHeight);
      return;
    }
    root.measureInWindow((x, y, width, height) => start(x, y, width, height));
  }, [duration, markEntryComplete, opacity, opacityDuration, progress, reduceMotion, setGeometry, windowHeight, windowWidth]);

  const handleShow = () => {
    onShow?.();
    closingRef.current = false;
    entryCompleteRef.current = false;
    animateIn(activeOriginRef.current);
  };

  useEffect(() => {
    latestVisibleRef.current = visible;
    if (visible) {
      if (!presentedRef.current) {
        activeOriginRef.current = launchOrigin;
        closingRef.current = false;
        entryCompleteRef.current = false;
        progress.value = reduceMotion ? 1 : 0;
        opacity.value = reduceMotion ? 1 : 0;
        setPresentedState(true);
      } else if (closingRef.current) {
        closingRef.current = false;
        entryCompleteRef.current = false;
        activeOriginRef.current = launchOrigin;
        animateIn(launchOrigin);
      }
      return;
    }

    if (!presentedRef.current || closingRef.current) return;
    closingRef.current = true;
    const requestId = ++entryRequestRef.current;
    const closeFromOrigin = (origin: DashboardLaunchOrigin | undefined) => {
      const root = rootRef.current;
      const startClose = (rootX: number, rootY: number, width: number, height: number) => {
        if (requestId !== entryRequestRef.current || latestVisibleRef.current) return;
        const validRoot = [rootX, rootY, width, height].every(Number.isFinite) && width > 0 && height > 0;
        const rootWidth = validRoot ? width : windowWidth;
        const rootHeight = validRoot ? height : windowHeight;
        setGeometry(origin, validRoot ? rootX : 0, validRoot ? rootY : 0, rootWidth, rootHeight);
        if (reduceMotion) {
          progress.value = 1;
          opacity.value = 1;
          entryCompleteRef.current = false;
          finishClose();
          return;
        }
        opacity.value = withTiming(0, { duration: closeOpacityDuration, easing: CLOSE_EASING });
        progress.value = withTiming(0, { duration: closeDuration, easing: CLOSE_EASING }, (finished) => {
          if (finished) runOnJS(finishClose)();
        });
      };

      if (!root) {
        startClose(0, 0, windowWidth, windowHeight);
        return;
      }
      root.measureInWindow((x, y, width, height) => startClose(x, y, width, height));
    };
    const currentOrigin = activeOriginRef.current ?? launchOrigin;
    const closeOrigin = entryCompleteRef.current || !currentOrigin
      ? currentOrigin
      : { ...currentOrigin, anchorId: undefined };
    resolveLaunchOrigin(closeOrigin, closeFromOrigin);
  }, [closeDuration, closeOpacityDuration, finishClose, launchOrigin, opacity, progress, reduceMotion, setGeometry, visible, windowHeight, windowWidth]);

  useEffect(() => () => {
    entryRequestRef.current += 1;
    releaseLaunchOrigin(activeOriginRef.current);
  }, []);

  return (
    <Modal
      {...modalProps}
      transparent={transparent}
      visible={presented}
      animationType="none"
      onShow={handleShow}
    >
      <View ref={rootRef} collapsable={false} style={{ flex: 1 }}>
        <Animated.View style={[{ flex: 1 }, animatedStyle]}>
          {visible ? children : cachedChildren}
        </Animated.View>
      </View>
    </Modal>
  );
}
