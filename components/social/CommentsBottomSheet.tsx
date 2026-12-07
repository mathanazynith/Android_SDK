import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Animated,
  BackHandler,
  Dimensions,
  Keyboard,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  View,
  type PanResponderInstance,
} from "react-native";
import type { ReactNode } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";

type CommentsBottomSheetProps = {
  visible: boolean;
  initialExpanded?: boolean;
  backgroundColor: string;
  children: (expand: () => void, close: () => void) => ReactNode;
  onClose: () => void;
};

const SHEET_MAX_HEIGHT_RATIO = 0.9;
const SHEET_INITIAL_HEIGHT_RATIO = 0.58;

export function CommentsBottomSheet({
  visible,
  initialExpanded = false,
  backgroundColor,
  children,
  onClose,
}: CommentsBottomSheetProps) {
  const [screenHeight, setScreenHeight] = useState(() => Dimensions.get("screen").height);
  const insets = useSafeAreaInsets();
  const maxSheetHeight = Math.min(
    screenHeight * SHEET_MAX_HEIGHT_RATIO,
    screenHeight - insets.top - insets.bottom - 8,
  );
  const collapsedHeight = Math.min(screenHeight * SHEET_INITIAL_HEIGHT_RATIO, maxSheetHeight);
  const expandedThreshold = (collapsedHeight + maxSheetHeight) / 2;
  const [sheetHeight] = useState(() => new Animated.Value(0));
  const [backdropOpacity] = useState(() => new Animated.Value(0));
  const [panHandlers, setPanHandlers] = useState<PanResponderInstance["panHandlers"]>();
  const [expandedOverride, setExpandedOverride] = useState<boolean | null>(null);
  const gestureStartHeightRef = useRef(collapsedHeight);
  const dismissingRef = useRef(false);
  const sheetExpanded = expandedOverride ?? initialExpanded;

  useEffect(() => {
    const subscription = Dimensions.addEventListener("change", ({ screen }) => {
      setScreenHeight(screen.height);
    });
    return () => subscription.remove();
  }, []);

  const animateToHeight = useCallback((height: number) => {
    const boundedHeight = Math.max(collapsedHeight, Math.min(maxSheetHeight, height));
    setExpandedOverride(boundedHeight > expandedThreshold);
    Animated.spring(sheetHeight, {
      toValue: boundedHeight,
      damping: 24,
      stiffness: 220,
      mass: 0.85,
      useNativeDriver: false,
    }).start();
  }, [collapsedHeight, expandedThreshold, maxSheetHeight, sheetHeight]);

  const closeSheet = useCallback(() => {
    setExpandedOverride(null);
    Keyboard.dismiss();
    Animated.parallel([
      Animated.timing(sheetHeight, {
        toValue: 0,
        duration: 190,
        useNativeDriver: false,
      }),
      Animated.timing(backdropOpacity, {
        toValue: 0,
        duration: 160,
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      if (finished) onClose();
    });
  }, [backdropOpacity, onClose, sheetHeight]);

  const dismiss = useCallback(() => {
    if (dismissingRef.current) return;
    dismissingRef.current = true;
    closeSheet();
  }, [closeSheet]);

  const expand = useCallback(() => {
    if (sheetExpanded) return;
    setExpandedOverride(true);
    Animated.spring(sheetHeight, {
      toValue: maxSheetHeight,
      damping: 24,
      stiffness: 220,
      mass: 0.85,
      useNativeDriver: false,
    }).start();
  }, [maxSheetHeight, sheetExpanded, sheetHeight]);

  useEffect(() => {
    const responder = PanResponder.create({
      onMoveShouldSetPanResponder: (_event, gestureState) => Math.abs(gestureState.dy) > 5,
      onPanResponderGrant: () => {
        sheetHeight.stopAnimation((value) => {
          gestureStartHeightRef.current = value;
        });
      },
      onPanResponderMove: (_event, gestureState) => {
        const height = Math.max(
          collapsedHeight,
          Math.min(maxSheetHeight, gestureStartHeightRef.current - gestureState.dy),
        );
        sheetHeight.setValue(height);
      },
      onPanResponderRelease: (_event, gestureState) => {
        const startedExpanded = gestureStartHeightRef.current > expandedThreshold;
        if (gestureState.dy > screenHeight * 0.17) {
          dismiss();
        } else if (gestureState.dy > 38 && startedExpanded) {
          animateToHeight(collapsedHeight);
        } else if (gestureState.dy > 38 && !startedExpanded) {
          dismiss();
        } else if (gestureState.dy < -38 || gestureState.vy < -0.5) {
          expand();
        } else {
          animateToHeight(startedExpanded ? maxSheetHeight : collapsedHeight);
        }
      },
      onPanResponderTerminate: () => {
        animateToHeight(
          gestureStartHeightRef.current > expandedThreshold ? maxSheetHeight : collapsedHeight,
        );
      },
      onPanResponderTerminationRequest: () => false,
    });
    setPanHandlers(responder.panHandlers);
  }, [
    animateToHeight,
    collapsedHeight,
    dismiss,
    expand,
    expandedThreshold,
    maxSheetHeight,
    screenHeight,
    sheetHeight,
  ]);

  useEffect(() => {
    if (!visible) {
      dismissingRef.current = false;
      sheetHeight.setValue(0);
      backdropOpacity.setValue(0);
      return;
    }

    dismissingRef.current = false;
    const targetHeight = initialExpanded ? maxSheetHeight : collapsedHeight;
    sheetHeight.setValue(0);
    backdropOpacity.setValue(0);
    Animated.parallel([
      Animated.spring(sheetHeight, {
        toValue: targetHeight,
        damping: 24,
        stiffness: 220,
        mass: 0.85,
        useNativeDriver: false,
      }),
      Animated.timing(backdropOpacity, {
        toValue: 0.48,
        duration: 180,
        useNativeDriver: true,
      }),
    ]).start();
  }, [backdropOpacity, collapsedHeight, initialExpanded, maxSheetHeight, sheetHeight, visible]);

  useEffect(() => {
    if (!visible) return undefined;
    let wasExpandedBeforeKeyboard = false;
    const showSubscription = Keyboard.addListener("keyboardDidShow", () => {
      wasExpandedBeforeKeyboard = sheetExpanded;
      expand();
    });
    const hideSubscription = Keyboard.addListener("keyboardDidHide", () => {
      animateToHeight(wasExpandedBeforeKeyboard ? maxSheetHeight : collapsedHeight);
    });
    return () => {
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, [animateToHeight, collapsedHeight, expand, maxSheetHeight, sheetExpanded, visible]);

  useEffect(() => {
    if (!visible) return undefined;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      dismiss();
      return true;
    });
    return () => subscription.remove();
  }, [dismiss, visible]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={dismiss}
    >
      <View style={styles.overlay}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close comments"
          onPress={dismiss}
          style={StyleSheet.absoluteFill}
        >
          <Animated.View style={[styles.backdrop, { opacity: backdropOpacity }]} />
        </Pressable>
        <Animated.View
          style={[
            styles.sheet,
            {
              height: sheetHeight,
              backgroundColor,
            },
          ]}
        >
          <View
            {...panHandlers}
            accessibilityRole="button"
            accessibilityLabel="Expand or collapse comments sheet"
            accessibilityHint="Drag up to expand or down to dismiss"
            onAccessibilityTap={() => {
              if (sheetExpanded) {
                animateToHeight(collapsedHeight);
              } else {
                expand();
              }
            }}
            style={styles.dragArea}
          >
            <View style={styles.handle} />
          </View>
          <View style={styles.content}>
            {children(expand, closeSheet)}
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: "flex-end",
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "#000000",
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: "hidden",
    paddingBottom: 8,
  },
  dragArea: {
    alignItems: "center",
    justifyContent: "center",
    height: 28,
    zIndex: 1,
  },
  handle: {
    width: 42,
    height: 5,
    borderRadius: 3,
    backgroundColor: "#8B8B8B",
  },
  content: {
    flex: 1,
    minHeight: 0,
  },
});
