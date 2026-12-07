import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import {
  BackHandler,
  Image,
  LayoutAnimation,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RunningLoader } from '../../../components/common/RunningLoader';
import { useTabZoomTransitionClose } from '../../../components/navigation/TabZoomTransition';
import { useNotifications } from '../../../contexts/NotificationContext';
import { BRAND_GREEN, useTheme } from '../../../contexts/ThemeContext';
import { useAuth } from '../../../service/auth';
import {
  getLocallyDismissedNotificationIds,
  getNotificationDestination,
  getNotificationSocialTarget,
  removeLocallyDismissedNotification,
  saveLocallyDismissedNotification,
  type AppNotification,
} from '../../../service/notificationService';
import { prefetchSocialNotification } from '../../../src/services/socialApi';

const EMPTY_IDS = new Set<string>();
const UNDO_WINDOW_MS = 5_000;

  const dateGroupFor = (value: string, now: Date): string => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Date unavailable';
  
    const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const day = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    const daysAgo = (today - day) / 86_400_000;
    if (daysAgo === 0) return 'Today';
    if (daysAgo === 1) return 'Yesterday';
    return date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  };
  
  const formatTime = (value: string): string => {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? ''
      : date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  };
  
export default function NotificationsScreen() {
    const closeTransition = useTabZoomTransitionClose();
    const { colors, isDark } = useTheme();
    const { user } = useAuth();
    const userId = user?.id ?? null;
    const {
      notifications,
      unreadCount,
      isLoading,
      isLoadingMore,
      error,
      hasMore,
      refresh,
      loadMore,
      markRead,
      markAllRead,
    } = useNotifications();
    const [actionError, setActionError] = useState<string | null>(null);
    const [dismissalState, setDismissalState] = useState<{
      userId: number | null;
      dismissedIds: Set<string>;
      loaded: boolean;
    }>({ userId: null, dismissedIds: new Set(), loaded: false });
    const [dismissalRetry, setDismissalRetry] = useState(0);
    const [undoNotification, setUndoNotification] = useState<{ userId: number; notification: AppNotification } | null>(null);
    const undoTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [dismissalReadError, setDismissalReadError] = useState<{
      userId: number;
      message: string;
    } | null>(null);
    const activeUserId = useRef(userId);
    const closeScreen = useCallback(() => {
      if (closeTransition) closeTransition(() => router.back());
      else router.back();
    }, [closeTransition]);

    useFocusEffect(
      useCallback(() => {
        const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
          closeScreen();
          return true;
        });
        return () => subscription.remove();
      }, [closeScreen]),
    );

    useEffect(() => {
      activeUserId.current = userId;
    }, [userId]);
    const dismissedIds = dismissalState.userId === userId ? dismissalState.dismissedIds : EMPTY_IDS;
    const dismissalsLoaded = dismissalState.userId === userId && dismissalState.loaded;
    const currentDismissalReadError = dismissalReadError?.userId === userId
      ? dismissalReadError.message
      : null;

    useEffect(() => {
      if (userId == null) return;
      let cancelled = false;
      void getLocallyDismissedNotificationIds(userId).then((storedDismissedIds) => {
        if (cancelled) return;
        setDismissalState({
          userId,
          dismissedIds: storedDismissedIds,
          loaded: true,
        });
      }).catch((error) => {
        if (cancelled) return;
        setDismissalReadError({
          userId,
          message: 'Saved notification dismissals could not be loaded. Please try again.',
        });
        console.warn('[Notifications] Local dismissal lookup failed', error);
      });

      return () => {
        cancelled = true;
      };
    }, [dismissalRetry, userId]);

    const visibleNotifications = useMemo(
      () => notifications.filter((item) => dismissalsLoaded && !dismissedIds.has(String(item.id))),
      [dismissalsLoaded, dismissedIds, notifications],
    );
    const isCheckingDismissals = userId !== null && !dismissalsLoaded && currentDismissalReadError === null;
    const unreadInList = visibleNotifications.some((item) => !item.is_read);
    const dismissNotification = async (id: AppNotification['id']) => {
      if (userId === null || !dismissalsLoaded) return;
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      setDismissalState((current) => {
        if (current.userId !== userId || !current.loaded) return current;
        return { ...current, dismissedIds: new Set(current.dismissedIds).add(String(id)) };
      });
      const notification = notifications.find((item) => String(item.id) === String(id));
      if (notification) {
        if (undoTimeoutRef.current) clearTimeout(undoTimeoutRef.current);
        setUndoNotification({ userId, notification });
        undoTimeoutRef.current = setTimeout(() => {
          setUndoNotification((current) => current?.userId === userId && String(current.notification.id) === String(id) ? null : current);
          undoTimeoutRef.current = null;
        }, UNDO_WINDOW_MS);
      }
      try {
        await saveLocallyDismissedNotification(userId, id);
      } catch (error) {
        if (undoTimeoutRef.current) clearTimeout(undoTimeoutRef.current);
        undoTimeoutRef.current = null;
        setUndoNotification((current) => current?.userId === userId && String(current.notification.id) === String(id) ? null : current);
        if (activeUserId.current === userId) {
          LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          setDismissalState((current) => {
            if (current.userId !== userId || !current.loaded) return current;
            const nextDismissedIds = new Set(current.dismissedIds);
            nextDismissedIds.delete(String(id));
            return { ...current, dismissedIds: nextDismissedIds };
          });
          setActionError('This notification could not be dismissed on this device. Please try again.');
        }
        console.warn('[Notifications] Local dismissal save failed', error);
      }
    };
    const undoDismissal = async () => {
      const pendingUndo = undoNotification;
      if (!pendingUndo || pendingUndo.userId !== userId) return;
      if (undoTimeoutRef.current) clearTimeout(undoTimeoutRef.current);
      undoTimeoutRef.current = null;
      setUndoNotification(null);
      setDismissalState((current) => {
        if (current.userId !== userId || !current.loaded) return current;
        const nextDismissedIds = new Set(current.dismissedIds);
        nextDismissedIds.delete(String(pendingUndo.notification.id));
        return { ...current, dismissedIds: nextDismissedIds };
      });
      try {
        await removeLocallyDismissedNotification(userId!, pendingUndo.notification.id);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      } catch (error) {
        setDismissalState((current) => {
          if (current.userId !== userId || !current.loaded) return current;
          return { ...current, dismissedIds: new Set(current.dismissedIds).add(String(pendingUndo.notification.id)) };
        });
        setActionError('This notification could not be restored. Please try again.');
        console.warn('[Notifications] Local dismissal undo failed', error);
      }
    };
    const handleSwipeOpened = (id: AppNotification['id']) => {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      void dismissNotification(id);
    };
    useEffect(() => () => {
      if (undoTimeoutRef.current) clearTimeout(undoTimeoutRef.current);
    }, []);
    const sections = useMemo(() => {
      const now = new Date();
      const groups = new Map<string, AppNotification[]>();
      for (const notification of visibleNotifications) {
        const label = dateGroupFor(notification.created_at, now);
        const group = groups.get(label) ?? [];
        group.push(notification);
        groups.set(label, group);
      }
      return Array.from(groups, ([title, items]) => ({ title, items }))
        .sort((first, second) => (
          new Date(second.items[0].created_at).getTime() - new Date(first.items[0].created_at).getTime()
        ));
    }, [visibleNotifications]);
  
    const openNotification = (notification: AppNotification) => {
      setActionError(null);
      const destination = getNotificationDestination(notification.type, {
        ...notification.data,
        title: notification.title,
        message: notification.message,
      });
      if (destination) router.push(destination as never);

      void markRead(notification).catch((requestError) => {
        setActionError('This notification could not be marked as read.');
        console.warn('[Notifications] Mark read failed', requestError);
      });
    };

    const prefetchNotification = (notification: AppNotification) => {
      const target = getNotificationSocialTarget(notification.type, notification.data);
      if (!target) return;
      void prefetchSocialNotification(
        target.postId,
        target.commentId,
        target.parentCommentId,
      ).catch((error) => {
        console.warn('[Notifications] Social notification prefetch failed', error);
      });
    };
  
    const handleMarkAllRead = async () => {
      setActionError(null);
      try {
        await markAllRead();
      } catch (requestError) {
        setActionError('Notifications could not be marked as read. Please try again.');
        console.warn('[Notifications] Mark all read failed', requestError);
      }
    };
  
    return (
      <GestureHandlerRootView style={styles.gestureRoot}>
      <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]} edges={['top']}>
        <View style={[styles.header, { borderBottomColor: colors.border }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            onPress={closeScreen}
            style={styles.backButton}
          >
            <Feather name="arrow-left" size={21} color={colors.text} />
          </Pressable>
          <View style={styles.headingBlock}>
            <Text style={[styles.heading, { color: colors.text }]}>Notifications</Text>
            {unreadCount !== null && unreadCount > 0 ? (
              <Text style={[styles.unreadSummary, { color: colors.textSecondary }]}>{unreadCount} unread</Text>
            ) : null}
          </View>
          {(unreadCount ?? 0) > 0 || unreadInList ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => void handleMarkAllRead()}
              style={styles.markAllButton}
            >
              <Text style={[styles.markAllText, { color: colors.primary }]}>Mark all read</Text>
            </Pressable>
          ) : <View style={styles.headerSpacer} />}
        </View>
  
        {actionError ? (
          <Text accessibilityRole="alert" style={[styles.actionError, { color: isDark ? '#FCA5A5' : '#B91C1C' }]}>
            {actionError}
          </Text>
        ) : null}
  
        {isLoading && notifications.length === 0 ? (
          <View style={styles.stateContainer}>
            <RunningLoader size={56} label="Loading notifications..." />
          </View>
        ) : error && notifications.length === 0 ? (
          <View style={styles.stateContainer}>
            <Feather name="wifi-off" size={27} color={colors.textSecondary} />
            <Text style={[styles.stateText, { color: colors.text }]}>{error}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void refresh()}
              style={[styles.retryButton, { backgroundColor: colors.surfaceRaised, borderColor: colors.border }]}
            >
              <Text style={[styles.retryText, { color: colors.primary }]}>Try again</Text>
            </Pressable>
          </View>
        ) : currentDismissalReadError ? (
          <View style={styles.stateContainer}>
            <Feather name="alert-circle" size={27} color={colors.textSecondary} />
            <Text style={[styles.stateText, { color: colors.text }]}>
              {currentDismissalReadError}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setDismissalReadError(null);
                setDismissalRetry((attempt) => attempt + 1);
              }}
              style={[styles.retryButton, { backgroundColor: colors.surfaceRaised, borderColor: colors.border }]}
            >
              <Text style={[styles.retryText, { color: colors.primary }]}>Try again</Text>
            </Pressable>
          </View>
        ) : isCheckingDismissals ? (
          <View style={styles.stateContainer}>
            <RunningLoader size={56} label="Loading notifications..." />
          </View>
        ) : visibleNotifications.length === 0 ? (
          <View style={styles.stateContainer}>
            <View style={[styles.emptyIcon, { backgroundColor: colors.selected }]}>
              <Feather name="bell" size={24} color={colors.primary} />
            </View>
            <Text style={[styles.emptyTitle, { color: colors.text }]}>You&apos;re all caught up</Text>
            <Text style={[styles.stateText, { color: colors.textSecondary }]}>New notifications will appear here.</Text>
            {hasMore ? (
              <Pressable
                accessibilityRole="button"
                disabled={isLoadingMore}
                onPress={() => void loadMore()}
                style={[styles.loadMoreButton, { backgroundColor: colors.surfaceRaised, borderColor: colors.border }]}
              >
                {isLoadingMore
                  ? <RunningLoader size={18} fillColor={colors.primary} />
                  : <Text style={[styles.markAllText, { color: colors.primary }]}>Load older notifications</Text>}
              </Pressable>
            ) : null}
          </View>
        ) : (
          <ScrollView
            contentContainerStyle={styles.listContent}
            refreshControl={
              <RefreshControl
                refreshing={isLoading}
                onRefresh={() => void refresh()}
                tintColor={colors.primary}
                colors={[colors.primary]}
              />
            }
          >
            {sections.map((section) => (
              <View key={section.title}>
                <Text style={[styles.sectionHeading, { color: colors.textSecondary }]}>{section.title}</Text>
                {section.items.map((notification) => {
                  return (
                    <ReanimatedSwipeable
                      key={String(notification.id)}
                      overshootRight={false}
                      overshootLeft={false}
                      rightThreshold={78}
                      leftThreshold={78}
                      renderLeftActions={() => (
                        <SwipeDeleteFeedback />
                      )}
                      renderRightActions={() => (
                        <SwipeDeleteFeedback />
                      )}
                      onSwipeableOpen={() => handleSwipeOpened(notification.id)}
                    >
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`${notification.title}. ${notification.is_read ? 'Read' : 'Unread'}`}
                        accessibilityActions={[{ name: 'dismiss', label: 'Delete notification' }]}
                        onAccessibilityAction={({ nativeEvent }) => {
                          if (nativeEvent.actionName === 'dismiss') void dismissNotification(notification.id);
                        }}
                        onPressIn={() => prefetchNotification(notification)}
                        onPress={() => void openNotification(notification)}
                        style={({ pressed }) => [
                          styles.notificationRow,
                          {
                            backgroundColor: notification.is_read ? colors.surface : colors.selected,
                            borderColor: notification.is_read ? colors.border : colors.primary,
                            opacity: pressed ? 0.78 : 1,
                          },
                        ]}
                      >
                        <Image
                          accessible={false}
                          source={require('../../../assets/Zy-Run_Official.png')}
                          resizeMode="cover"
                          style={styles.eventIconImage}
                        />
                        <View style={styles.notificationContent}>
                          <View style={styles.titleLine}>
                            {!notification.is_read ? <View style={styles.unreadDot} /> : null}
                            <Text style={[styles.notificationTitle, { color: colors.text }]}>
                              {notification.title}
                            </Text>
                            <Text
                              numberOfLines={1}
                              style={[styles.timestamp, { color: colors.textSecondary }]}
                            >
                              {formatTime(notification.created_at)}
                            </Text>
                          </View>
                          <Text style={[styles.message, { color: colors.textSecondary }]}>{notification.message}</Text>
                        </View>
                      </Pressable>
                    </ReanimatedSwipeable>
                  );
                })}
              </View>
            ))}
            {hasMore ? (
              <Pressable
                accessibilityRole="button"
                disabled={isLoadingMore}
                onPress={() => void loadMore()}
                style={[styles.loadMoreButton, { backgroundColor: colors.surfaceRaised, borderColor: colors.border }]}
              >
                {isLoadingMore
                  ? <RunningLoader size={18} fillColor={colors.primary} />
                  : <Text style={[styles.markAllText, { color: colors.primary }]}>Load older notifications</Text>}
              </Pressable>
            ) : null}
          </ScrollView>
        )}
      </SafeAreaView>
      {undoNotification?.userId === userId ? (
        <Animated.View entering={FadeInDown.duration(180)} exiting={FadeOutDown.duration(140)} style={[styles.undoToast, { backgroundColor: colors.surfaceRaised, borderColor: colors.border }]}>
          <View style={styles.undoIconBadge}>
            <Feather name="check" size={15} color="#FFFFFF" />
          </View>
          <Text style={[styles.undoMessage, { color: colors.text }]}>Notification deleted</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Undo delete notification" onPress={() => void undoDismissal()} style={styles.undoButton}>
            <Text style={[styles.undoButtonText, { color: colors.primary }]}>Undo</Text>
          </Pressable>
        </Animated.View>
      ) : null}
      </GestureHandlerRootView>
    );
  }
  
const styles = StyleSheet.create({
    gestureRoot: { flex: 1 },
    screen: { flex: 1 },
    header: {
      minHeight: 68,
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 17,
      borderBottomWidth: StyleSheet.hairlineWidth,
      gap: 12,
    },
    backButton: { width: 38, height: 42, justifyContent: 'center' },
    headingBlock: { flex: 1 },
    heading: { fontSize: 22, fontWeight: '700' },
    unreadSummary: { fontSize: 12, marginTop: 2 },
    markAllButton: { paddingVertical: 9, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, borderColor: `${BRAND_GREEN}66`, backgroundColor: `${BRAND_GREEN}14` },
    markAllText: { fontSize: 13, fontWeight: '700' },
    headerSpacer: { width: 70 },
    actionError: { fontSize: 13, paddingHorizontal: 18, paddingTop: 12 },
    listContent: { paddingHorizontal: 18, paddingTop: 4, paddingBottom: 36 },
    sectionHeading: { marginTop: 22, marginBottom: 7, fontSize: 11, fontWeight: '800', textTransform: 'uppercase' },
    notificationRow: { minHeight: 82, flexDirection: 'row', alignItems: 'flex-start', padding: 14, borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, marginBottom: 10, gap: 12 },
    dismissAction: { width: 88, minHeight: 82, alignItems: 'center', justifyContent: 'center', borderRadius: 17, marginBottom: 10, overflow: 'hidden' },
    undoToast: { position: 'absolute', left: 16, right: 16, bottom: 18, minHeight: 54, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 17, borderWidth: StyleSheet.hairlineWidth, elevation: 8, shadowColor: '#000000', shadowOpacity: 0.18, shadowOffset: { width: 0, height: 4 }, shadowRadius: 12 },
    undoIconBadge: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: '#22C55E' },
    undoMessage: { flex: 1, fontSize: 13, fontWeight: '600' },
    undoButton: { minWidth: 52, minHeight: 42, alignItems: 'center', justifyContent: 'center' },
    undoButtonText: { fontSize: 14, fontWeight: '800' },
    eventIconImage: { width: 40, height: 40, borderRadius: 10, marginTop: 1, backgroundColor: '#090B0A' },
    notificationContent: { flex: 1, minWidth: 0 },
    titleLine: { minWidth: 0, flexDirection: 'row', alignItems: 'flex-start', gap: 7 },
    unreadDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: BRAND_GREEN, marginTop: 6 },
    notificationTitle: { flex: 1, flexShrink: 1, minWidth: 0, fontSize: 14, lineHeight: 19, fontWeight: '700' },
    timestamp: { width: 64, flexShrink: 0, fontSize: 11, marginTop: 2, textAlign: 'right' },
    message: { fontSize: 13, lineHeight: 19, marginTop: 5 },
    loadMoreButton: { minHeight: 48, alignItems: 'center', justifyContent: 'center', marginTop: 10, borderRadius: 12, borderWidth: 1 },
    stateContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 35, gap: 12 },
    stateText: { fontSize: 14, lineHeight: 21, textAlign: 'center' },
    emptyIcon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
    emptyTitle: { fontSize: 17, fontWeight: '700', marginTop: 3 },
    retryButton: { marginTop: 4, paddingVertical: 10, paddingHorizontal: 16, borderRadius: 12, borderWidth: 1 },
    retryText: { fontSize: 14, fontWeight: '700' },
    inlineError: { color: '#F08D82', fontSize: 13, paddingTop: 12 },
});

function SwipeDeleteFeedback() {
  return (
    <LinearGradient colors={['#F04438', '#A82020', '#171A1B']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.dismissAction}>
      <Feather name="trash-2" size={19} color="#FFFFFF" />
    </LinearGradient>
  );
}
