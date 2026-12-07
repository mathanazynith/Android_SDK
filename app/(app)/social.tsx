import { Feather } from "@expo/vector-icons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  type AlertButton,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import Reanimated, { Easing, interpolate, runOnJS, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";
import ActivitySplitsModal from "../../components/ActivitySplitsModal";
import { Avatar } from "../../components/Avatar";
import { RunningLoader } from "../../components/common/RunningLoader";
import { CommentsBottomSheet } from "../../components/social/CommentsBottomSheet";
import { Alert } from "../../src/components/ThemedAlert";
import OriginZoomModal from "../../components/navigation/OriginZoomModal";
import {
  AnchoredMoreButton,
  FeedPostCard,
  formatDistance,
  formatPace,
  formatRelativeTime,
  sortSocialPosts,
} from "../../components/social/FeedPostCard";
import { AnchoredCommentReportButton, CommentLikeButton } from "../../components/social/PostInteractionModals";
import { launchFromView, releaseLaunchOrigin, resolveLaunchOrigin, type DashboardLaunchOrigin } from "../../components/navigation/dashboardLaunchTransition";
import { useTheme } from "../../contexts/ThemeContext";
import { getBackendErrorMessage } from "../../service/api";
import { useAuth } from "../../service/auth";
import {
  connectionsAPI,
  canDeleteSocialComment,
  extractApiResults,
  getCachedSocialNotification,
  getOnlyMeDefaultAudience,
  prefetchSocialNotification,
  socialAPI,
  isCommentEdited,
  type ConnectionUser,
  type ContentReportReason,
  type ContentReportTargetType,
  type SocialComment,
  type SocialNotificationPrefetch,
  type SocialPost,
  type SocialPostVisibility,
} from "../../src/services/socialApi";
import {
  publishSocialPostDeleted,
  publishSocialPostPatch,
  subscribeToSocialPostChanges,
} from "../../src/services/socialPostEvents";
import type { ActivitySegmentSplits } from "../../src/types/activity";
import { formatActivityDistanceFromMeters } from "../../src/utils/activityUnitFormatters";
import { formatDurationHhMmSs } from "../../src/utils/splitFormatters";

const REPORT_REASONS: { value: ContentReportReason; label: string }[] = [
  { value: "SPAM", label: "Spam or scam" },
  { value: "HARASSMENT", label: "Harassment or bullying" },
  { value: "HATE", label: "Hateful content" },
  { value: "INAPPROPRIATE", label: "Inappropriate content" },
  { value: "DANGEROUS", label: "Dangerous activity" },
  { value: "IMPERSONATION", label: "Impersonation" },
  { value: "OTHER", label: "Other" },
];

const sortCommentsNewestFirst = (comments: SocialComment[]): SocialComment[] => (
  [...comments].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id)
);

const sortCommentsOldestFirst = (comments: SocialComment[]): SocialComment[] => (
  [...comments].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id)
);

const MODERATION_ACTION_OPEN_DURATION = 360;
const MODERATION_ACTION_OPEN_OPACITY_DURATION = 280;
const MODERATION_ACTION_CLOSE_DURATION = 340;
const MODERATION_ACTION_CLOSE_OPACITY_DURATION = 260;
const MODERATION_OPEN_EASING = Easing.bezier(0.22, 1, 0.36, 1);
const MODERATION_CLOSE_EASING = Easing.bezier(0.4, 0, 0.8, 0.2);
// Keep the last feed page available when returning to this tab in the same app session.
// Entries are separated by account and refreshed from the server on focus.
const feedSessionCache = new Map<string, SocialPost[]>();

type FeedAnchor = { x: number; y: number; width: number; height: number; anchorId?: string };
type ModerationTarget = {
  user: ConnectionUser;
  kind: "runner" | "workout" | "comment";
  targetType: ContentReportTargetType;
  targetId: number;
  anchor: FeedAnchor;
  step: "actions" | "report" | "reported";
  isOwnPost: boolean;
  post: SocialPost | null;
};
type ModerationPopoverFrame = { left: number; top: number; width: number; maxHeight: number };
type ModerationInsets = { top: number; right: number; bottom: number; left: number };
type PendingMenuTransition =
  | { kind: "details" | "edit"; post: SocialPost; launchOrigin?: DashboardLaunchOrigin }
  | { kind: "delete"; postId: number; launchOrigin?: DashboardLaunchOrigin }
  | { kind: "report"; target: ModerationTarget; launchOrigin?: DashboardLaunchOrigin }
  | { kind: "share"; post: SocialPost };

const getModerationPopoverHeight = (target: ModerationTarget) => {
  if (target.step === "report") return 420;
  if (target.step === "reported") return 160;
  const actionCount = (target.post ? 1 : 0)
    + (target.isOwnPost ? (target.post ? 3 : 2) : 0)
    + (!target.isOwnPost && target.kind === "runner" ? 1 : 0)
    + (!target.isOwnPost && target.kind === "workout" && target.post ? 1 : 0)
    + (!target.isOwnPost ? 1 : 0);
  return 48 + actionCount * 44 + Math.max(0, actionCount - 1) * 9;
};

const getModerationPopoverFrame = (
  target: ModerationTarget,
  windowWidth: number,
  windowHeight: number,
  insets: ModerationInsets,
  contentHeight = getModerationPopoverHeight(target),
): ModerationPopoverFrame => {
  const horizontalMargin = 12;
  const leftLimit = insets.left + horizontalMargin;
  const rightLimit = windowWidth - insets.right - horizontalMargin;
  const width = Math.min(256, rightLimit - leftLimit);
  const left = Math.max(leftLimit, Math.min(
    target.anchor.x + target.anchor.width - width,
    rightLimit - width,
  ));
  const topLimit = insets.top + 8;
  const bottomLimit = windowHeight - insets.bottom - 8;
  const below = target.anchor.y + target.anchor.height + 4;
  const availableBelow = Math.max(0, bottomLimit - below);
  const availableAbove = Math.max(0, target.anchor.y - topLimit - 4);
  const top = availableBelow >= contentHeight
    ? below
    : availableAbove >= contentHeight
      ? target.anchor.y - contentHeight - 4
      : availableBelow >= availableAbove
        ? below
        : topLimit;
  return {
    left,
    top,
    width,
    maxHeight: Math.max(0, Math.min(contentHeight, bottomLimit - top)),
  };
};

export default function SocialScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const { user } = useAuth();
  const feedCacheKey = user?.id == null ? null : String(user.id);
  const distanceUnit = user?.profile?.distance_unit;
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const {
    findRunners,
    returnToPrivacy,
    notificationPostId,
    notificationCommentId,
    notificationParentCommentId,
    notificationTarget,
    notificationPreviewTitle,
    notificationPreviewMessage,
    notificationPreviewPost,
    notificationActorName,
  } = useLocalSearchParams<{
    findRunners?: string;
    returnToPrivacy?: string;
    notificationPostId?: string;
    notificationCommentId?: string;
    notificationParentCommentId?: string;
    notificationTarget?: string;
    notificationPreviewTitle?: string;
    notificationPreviewMessage?: string;
    notificationPreviewPost?: string;
    notificationActorId?: string;
    notificationActorName?: string;
  }>();
  const [posts, setPosts] = useState<SocialPost[]>(() => (
    feedCacheKey ? feedSessionCache.get(feedCacheKey) ?? [] : []
  ));
  const [myPosts, setMyPosts] = useState<SocialPost[]>([]);
  const [myPostsVisible, setMyPostsVisible] = useState(false);
  const [myPostsLoading, setMyPostsLoading] = useState(false);
  const [myPostsError, setMyPostsError] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => !feedCacheKey || !feedSessionCache.has(feedCacheKey));
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [likingPostIds, setLikingPostIds] = useState<Set<number>>(() => new Set());
  const [findRunnersVisible, setFindRunnersVisible] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [suggestions, setSuggestions] = useState<ConnectionUser[]>([]);
  const [searchResults, setSearchResults] = useState<ConnectionUser[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [followingIds, setFollowingIds] = useState<Set<number>>(() => new Set());
  const [blockedIds, setBlockedIds] = useState<Set<number>>(() => new Set());
  const [commentPost, setCommentPost] = useState<SocialPost | null>(null);
  const [notificationOpenPending, setNotificationOpenPending] = useState(false);
  const [notificationPreview, setNotificationPreview] = useState<{
    title?: string;
    message?: string;
    post?: string;
    author?: string;
  } | null>(null);
  const [detailsPost, setDetailsPost] = useState<SocialPost | null>(null);
  const [detailsLaunchOrigin, setDetailsLaunchOrigin] = useState<DashboardLaunchOrigin>();
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [workoutBreakdownVisible, setWorkoutBreakdownVisible] = useState(false);
  const [workoutBreakdownLaunchOrigin, setWorkoutBreakdownLaunchOrigin] = useState<DashboardLaunchOrigin>();
  const workoutBreakdownButtonRef = useRef<View>(null);
  const detailsRequestId = useRef(0);
  const notificationOpenRequestRef = useRef<string | null>(null);
  const notificationPostRef = useRef<SocialPost | null>(null);
  const feedListRef = useRef<FlatList<SocialPost>>(null);
  const commentsListRef = useRef<FlatList<SocialComment>>(null);
  const commentsListViewportRef = useRef<View>(null);
  const focusedCommentRowRef = useRef<View>(null);
  const commentsScrollOffsetRef = useRef(0);
  const [comments, setComments] = useState<SocialComment[]>([]);
  const [notificationFocusedCommentId, setNotificationFocusedCommentId] = useState<number | null>(null);
  const [notificationFocusedRootCommentId, setNotificationFocusedRootCommentId] = useState<number | null>(null);
  const [reportedCommentIds, setReportedCommentIds] = useState<Set<number>>(() => new Set());
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentsNextCursor, setCommentsNextCursor] = useState<string | null>(null);
  const [commentsLoadingMore, setCommentsLoadingMore] = useState(false);
  const [sendingComment, setSendingComment] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [replyTarget, setReplyTarget] = useState<{ root: SocialComment; username: string } | null>(null);
  const [editingComment, setEditingComment] = useState<SocialComment | null>(null);
  const [commentReplies, setCommentReplies] = useState<Record<number, SocialComment[]>>({});
  const [expandedCommentIds, setExpandedCommentIds] = useState<Set<number>>(() => new Set());
  const [replyNextCursors, setReplyNextCursors] = useState<Record<number, string | null>>({});
  const [replyErrorCursors, setReplyErrorCursors] = useState<Record<number, string | null>>({});
  const [loadingReplyIds, setLoadingReplyIds] = useState<Set<number>>(() => new Set());
  const [replyErrors, setReplyErrors] = useState<Record<number, string>>({});
  const commentLoadRequestId = useRef(0);
  const loadingReplyIdsRef = useRef(new Set<number>());
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionStart, setMentionStart] = useState<number | null>(null);
  const [mentionResults, setMentionResults] = useState<ConnectionUser[]>([]);
  const [mentionProfiles, setMentionProfiles] = useState<Map<string, number>>(() => new Map());
  const [mentionLoading, setMentionLoading] = useState(false);
  const [commentSelection, setCommentSelection] = useState<{ start: number; end: number } | undefined>();
  const [editingPost, setEditingPost] = useState<SocialPost | null>(null);
  const [editCaption, setEditCaption] = useState("");
  const [editVisibility, setEditVisibility] = useState<SocialPostVisibility>("PUBLIC");
  const [editCommentsEnabled, setEditCommentsEnabled] = useState(true);
  const [editHideMap, setEditHideMap] = useState(false);
  const [editPostBusy, setEditPostBusy] = useState(false);
  const [editPostError, setEditPostError] = useState<string | null>(null);
  const [editPostLaunchOrigin, setEditPostLaunchOrigin] = useState<DashboardLaunchOrigin>();
  const [deleteConfirmationVisible, setDeleteConfirmationVisible] = useState(false);
  const [pendingDeletePost, setPendingDeletePost] = useState<{ postId: number; launchOrigin?: DashboardLaunchOrigin } | null>(null);
  const [deletePostBusy, setDeletePostBusy] = useState(false);
  const [moderationTarget, setModerationTarget] = useState<ModerationTarget | null>(null);
  const pendingMenuTransitionRef = useRef<PendingMenuTransition | null>(null);
  const moderationPopoverBoundsRef = useRef({ width: 0, height: 0 });
  const moderationClosingRef = useRef(false);
  const moderationOpenRef = useRef(false);
  const moderationRequestIdRef = useRef(0);
  const moderationEntryRequestIdRef = useRef(-1);
  const moderationModalShownRef = useRef(false);
  const [moderationPopoverPosition, setModerationPopoverPosition] = useState<ModerationPopoverFrame>({
    left: 12,
    top: 72,
    width: 256,
    maxHeight: 420,
  });
  const moderationProgress = useSharedValue(0);
  const moderationBackdropProgress = useSharedValue(0);
  const moderationOriginXPercent = useSharedValue(50);
  const moderationOriginYPercent = useSharedValue(50);
  const moderationOriginScaleX = useSharedValue(0.02);
  const moderationOriginScaleY = useSharedValue(0.02);
  const moderationAnimatedStyle = useAnimatedStyle(() => ({
    borderRadius: interpolate(moderationProgress.value, [0, 1], [8, 14]),
    transformOrigin: [`${moderationOriginXPercent.value}%`, `${moderationOriginYPercent.value}%`, 0],
    transform: [
      { scaleX: interpolate(moderationProgress.value, [0, 1], [moderationOriginScaleX.value, 1]) },
      { scaleY: interpolate(moderationProgress.value, [0, 1], [moderationOriginScaleY.value, 1]) },
    ],
  }));
  const moderationBackdropStyle = useAnimatedStyle(() => ({ opacity: moderationBackdropProgress.value }));
  const markModerationOpen = useCallback(() => {
    if (!moderationClosingRef.current) moderationOpenRef.current = true;
  }, []);
  const postDetailsActionRef = useRef<View>(null);
  const editPostActionRef = useRef<View>(null);
  const reportPostActionRef = useRef<View>(null);
  const deletePostActionRef = useRef<View>(null);
  const [moderationBusy, setModerationBusy] = useState(false);
  const [moderationError, setModerationError] = useState<string | null>(null);
  const [moderationSuccessMessage, setModerationSuccessMessage] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState<ContentReportReason | null>(null);
  const [reportDetails, setReportDetails] = useState("");
  const [themedMessage, setThemedMessage] = useState<{ title: string; message: string } | null>(null);
  const [, setRelativeTimeTick] = useState(0);

  const workoutDetailSegments = useMemo<ActivitySegmentSplits[]>(() => (
    (detailsPost?.activity.segments ?? []).map((segment) => {
      const mapSplit = (split: NonNullable<typeof segment.splits>[number]) => ({
        split_number: split.split_number,
        distance_m: split.distance_m,
        time_s: split.time_s,
        pace_s_per_km: split.pace_s_per_km ?? 0,
        steps: split.steps,
        average_spm: split.average_spm,
        cadence_spm: split.cadence_spm,
      });
      return {
        sequence: segment.sequence,
        type: segment.type,
        planned_distance_m: segment.planned_distance_m ?? undefined,
        completed_distance_m: segment.completed_distance_m ?? undefined,
        actual_time_s: segment.actual_time_s ?? undefined,
        actual_pace_s_per_km: segment.actual_pace_s_per_km ?? undefined,
        splits: (segment.splits ?? segment.laps?.flatMap((lap) => lap.splits) ?? []).map(mapSplit),
        laps: segment.laps?.map((lap) => ({
          sequence: lap.lap_number,
          label: `Lap ${lap.lap_number}`,
          distance_m: lap.distance_m,
          time_s: lap.time_s,
          pace_s_per_km: lap.pace_s_per_km ?? undefined,
          steps: lap.steps,
          cadence_spm: lap.cadence_spm,
          splits: lap.splits.map(mapSplit),
        })),
      };
    })
  ), [detailsPost?.activity.segments]);

  const openWorkoutDetails = useCallback(async (post: SocialPost, launchOrigin?: DashboardLaunchOrigin) => {
    const requestId = detailsRequestId.current + 1;
    detailsRequestId.current = requestId;
    setDetailsPost(post);
    setDetailsLaunchOrigin(launchOrigin);
    setDetailsError(null);
    setDetailsLoading(true);
    try {
      const response = await socialAPI.getPost(post.id);
      if (detailsRequestId.current === requestId) setDetailsPost(response.data.data);
    } catch (error) {
      if (detailsRequestId.current === requestId) {
        setDetailsError(getBackendErrorMessage(error, "Some workout details could not be loaded."));
      }
    } finally {
      if (detailsRequestId.current === requestId) setDetailsLoading(false);
    }
  }, []);

  const closeWorkoutDetails = useCallback(() => {
    detailsRequestId.current += 1;
    setDetailsPost(null);
    setDetailsError(null);
    setDetailsLoading(false);
    setWorkoutBreakdownVisible(false);
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setRelativeTimeTick((tick) => tick + 1), 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => subscribeToSocialPostChanges((change) => {
    if ("deleted" in change) {
      setPosts((current) => current.filter((post) => post.id !== change.postId));
      setMyPosts((current) => current.filter((post) => post.id !== change.postId));
      setDetailsPost((current) => current?.id === change.postId ? null : current);
      setEditingPost((current) => current?.id === change.postId ? null : current);
      return;
    }

    setPosts((current) => current
      .filter((post) => post.id !== change.postId || (change.patch.visibility !== "ONLY_ME" && change.patch.visibility !== "NONE"))
      .map((post) => post.id === change.postId ? { ...post, ...change.patch } : post));
    setMyPosts((current) => current.map((post) => post.id === change.postId ? { ...post, ...change.patch } : post));
    setDetailsPost((current) => current?.id === change.postId ? { ...current, ...change.patch } : current);
    setEditingPost((current) => current?.id === change.postId ? { ...current, ...change.patch } : current);
  }), []);

  const presentModeration = useCallback((target: ModerationTarget) => {
    moderationRequestIdRef.current += 1;
    moderationClosingRef.current = false;
    moderationOpenRef.current = false;
    moderationEntryRequestIdRef.current = -1;
    moderationModalShownRef.current = false;
    moderationPopoverBoundsRef.current = { width: 0, height: 0 };
    setModerationPopoverPosition(getModerationPopoverFrame(target, windowWidth, windowHeight, insets));
    moderationProgress.value = reduceMotion ? 1 : 0;
    moderationBackdropProgress.value = reduceMotion ? 1 : 0;
    moderationOriginXPercent.value = 50;
    moderationOriginYPercent.value = 50;
    moderationOriginScaleX.value = 0.02;
    moderationOriginScaleY.value = 0.02;
    setModerationTarget(target);
  }, [insets, moderationBackdropProgress, moderationOriginScaleX, moderationOriginScaleY, moderationOriginXPercent, moderationOriginYPercent, moderationProgress, reduceMotion, windowHeight, windowWidth]);

  const animateModerationIn = useCallback(() => {
    if (!moderationTarget || !moderationModalShownRef.current) return;
    const requestId = moderationRequestIdRef.current;
    if (moderationEntryRequestIdRef.current === requestId
      || moderationClosingRef.current) return;
    const { width, height } = moderationPopoverBoundsRef.current;
    if (width <= 0 || height <= 0) return;

    moderationEntryRequestIdRef.current = requestId;
    const frame = getModerationPopoverFrame(moderationTarget, windowWidth, windowHeight, insets, height);
    setModerationPopoverPosition(frame);
    const anchorCenterX = moderationTarget.anchor.x + moderationTarget.anchor.width / 2;
    const anchorCenterY = moderationTarget.anchor.y + moderationTarget.anchor.height / 2;
    const originXPercent = ((anchorCenterX - frame.left) / width) * 100;
    const originYPercent = ((anchorCenterY - frame.top) / height) * 100;
    const originScaleX = Math.min(1, moderationTarget.anchor.width / width);
    const originScaleY = Math.min(1, moderationTarget.anchor.height / height);

    moderationOriginXPercent.value = originXPercent;
    moderationOriginYPercent.value = originYPercent;
    moderationOriginScaleX.value = originScaleX;
    moderationOriginScaleY.value = originScaleY;
    moderationProgress.value = reduceMotion ? 1 : 0;
    if (reduceMotion) {
      moderationOpenRef.current = true;
      return;
    }

    requestAnimationFrame(() => {
      if (requestId !== moderationRequestIdRef.current || moderationClosingRef.current) return;
      const isActionsMenu = moderationTarget.step === "actions";
      moderationProgress.value = withTiming(1, {
        duration: isActionsMenu ? MODERATION_ACTION_OPEN_DURATION : 440,
        easing: MODERATION_OPEN_EASING,
      }, (finished) => {
        if (finished) runOnJS(markModerationOpen)();
      });
      moderationBackdropProgress.value = withTiming(1, {
        duration: isActionsMenu ? MODERATION_ACTION_OPEN_OPACITY_DURATION : 320,
        easing: MODERATION_OPEN_EASING,
      });
    });
  }, [insets, markModerationOpen, moderationBackdropProgress, moderationOriginScaleX, moderationOriginScaleY, moderationOriginXPercent, moderationOriginYPercent, moderationProgress, moderationTarget, reduceMotion, windowHeight, windowWidth]);

  const closeModeration = useCallback((afterClose?: () => void) => {
    if (!moderationTarget) {
      afterClose?.();
      return;
    }
    if (moderationClosingRef.current) return;

    moderationClosingRef.current = true;
    const requestId = ++moderationRequestIdRef.current;
    const target = moderationTarget;

    const finishClose = () => {
      if (requestId !== moderationRequestIdRef.current) return;
      moderationClosingRef.current = false;
      moderationOpenRef.current = false;
      moderationModalShownRef.current = false;
      releaseLaunchOrigin({
        x: target.anchor.x + target.anchor.width / 2,
        y: target.anchor.y + target.anchor.height / 2,
        width: target.anchor.width,
        height: target.anchor.height,
        anchorId: target.anchor.anchorId,
      });
      setModerationTarget(null);
      if (afterClose) requestAnimationFrame(afterClose);
    };

    const origin = {
      x: target.anchor.x + target.anchor.width / 2,
      y: target.anchor.y + target.anchor.height / 2,
      width: target.anchor.width,
      height: target.anchor.height,
      anchorId: target.anchor.anchorId,
    };
    const closeOrigin = moderationOpenRef.current ? origin : { ...origin, anchorId: undefined };
    moderationOpenRef.current = false;
    resolveLaunchOrigin(closeOrigin, (resolvedOrigin) => {
      if (requestId !== moderationRequestIdRef.current) return;
      const anchorWidth = resolvedOrigin?.width ?? target.anchor.width;
      const anchorHeight = resolvedOrigin?.height ?? target.anchor.height;
      const anchorLeft = resolvedOrigin ? resolvedOrigin.x - anchorWidth / 2 : target.anchor.x;
      const anchorTop = resolvedOrigin ? resolvedOrigin.y - anchorHeight / 2 : target.anchor.y;
      const popoverHeight = moderationPopoverBoundsRef.current.height || getModerationPopoverHeight(target);
      const frame = moderationPopoverPosition;
      moderationOriginXPercent.value = ((anchorLeft + anchorWidth / 2 - frame.left) / frame.width) * 100;
      moderationOriginYPercent.value = ((anchorTop + anchorHeight / 2 - frame.top) / popoverHeight) * 100;
      moderationOriginScaleX.value = Math.min(1, anchorWidth / frame.width);
      moderationOriginScaleY.value = Math.min(1, anchorHeight / popoverHeight);

      if (reduceMotion) {
        finishClose();
        return;
      }

      const isActionsMenu = target.step === "actions";
      moderationProgress.value = withTiming(0, {
        duration: isActionsMenu ? MODERATION_ACTION_CLOSE_DURATION : 400,
        easing: MODERATION_CLOSE_EASING,
      }, (finished) => {
        if (finished) runOnJS(finishClose)();
      });
      moderationBackdropProgress.value = withTiming(0, {
        duration: isActionsMenu ? MODERATION_ACTION_CLOSE_OPACITY_DURATION : 300,
        easing: MODERATION_CLOSE_EASING,
      });
    });
  }, [moderationBackdropProgress, moderationOriginScaleX, moderationOriginScaleY, moderationOriginXPercent, moderationOriginYPercent, moderationPopoverPosition, moderationProgress, moderationTarget, reduceMotion]);
  useEffect(() => {
    if (mentionQuery === null || mentionQuery.length === 0) {
      setMentionResults([]);
      setMentionLoading(false);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      setMentionLoading(true);
      void connectionsAPI.search(mentionQuery)
        .then((response) => {
          if (active) {
            const runners = extractApiResults<ConnectionUser>(response.data).filter((runner) => !blockedIds.has(runner.id));
            setMentionResults(runners);
            setMentionProfiles((current) => {
              const next = new Map(current);
              runners.forEach((runner) => next.set(runner.username.toLowerCase(), runner.id));
              return next;
            });
          }
        })
        .catch(() => { if (active) setMentionResults([]); })
        .finally(() => { if (active) setMentionLoading(false); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [blockedIds, mentionQuery]);

  useEffect(() => {
    const usernames = Array.from(new Set(comments.flatMap((comment) => (
      comment.body.match(/(?<![\\w@])@[A-Za-z0-9_+.-]+/g) ?? []
    ).map((token) => token.slice(1).toLowerCase())))).filter((username) => !mentionProfiles.has(username));
    if (usernames.length === 0) return;
    let active = true;
    void Promise.all(usernames.map(async (username) => {
      try {
        const response = await connectionsAPI.search(username);
        return extractApiResults<ConnectionUser>(response.data).find((runner) => runner.username.toLowerCase() === username);
      } catch {
        return undefined;
      }
    })).then((runners) => {
      if (!active) return;
      setMentionProfiles((current) => {
        const next = new Map(current);
        let changed = false;
        runners.forEach((runner) => {
          if (runner && !next.has(runner.username.toLowerCase())) {
            next.set(runner.username.toLowerCase(), runner.id);
            changed = true;
          }
        });
        return changed ? next : current;
      });
    });
    return () => { active = false; };
  }, [comments, mentionProfiles]);

  const openModeration = useCallback((
    user: ConnectionUser,
    kind: "runner" | "workout" | "comment",
    targetType: ContentReportTargetType,
    targetId: number,
    anchor: FeedAnchor,
    isOwnPost = false,
    post: SocialPost | null = null,
  ) => {
    pendingMenuTransitionRef.current = null;
    setModerationError(null);
    setModerationSuccessMessage(null);
    setReportReason(null);
    setReportDetails("");
    presentModeration({
      user,
      kind,
      targetType,
      targetId,
      anchor,
      step: "actions",
      isOwnPost,
      post,
    });
  }, [presentModeration]);

  const openRunnerActions = useCallback((runner: ConnectionUser, anchor: FeedAnchor) => openModeration(runner, "runner", "USER", runner.id, anchor), [openModeration]);

  const submitContentReport = useCallback(async () => {
    if (!moderationTarget || !reportReason) return;
    setModerationBusy(true);
    setModerationError(null);
    try {
      const response = await socialAPI.reportContent({
        target_type: moderationTarget.targetType,
        target_id: moderationTarget.targetId,
        reason: reportReason,
        ...(reportDetails.trim() ? { details: reportDetails.trim() } : {}),
      });
      setModerationSuccessMessage(response.data.message?.trim() || "Thanks. Your report was sent privately to the moderation team.");
      if (moderationTarget.targetType === "COMMENT") {
        setReportedCommentIds((current) => new Set(current).add(moderationTarget.targetId));
      }
      setModerationTarget((current) => current ? { ...current, step: "reported" } : null);
    } catch (error) {
      setModerationError(getBackendErrorMessage(error));
    } finally {
      setModerationBusy(false);
    }
  }, [moderationTarget, reportDetails, reportReason]);

  const deleteOwnPost = useCallback((postId: number, launchOrigin?: DashboardLaunchOrigin) => {
    setPendingDeletePost({ postId, launchOrigin });
    setDeleteConfirmationVisible(true);
  }, []);

  const confirmDeleteOwnPost = useCallback(async () => {
    if (!pendingDeletePost || deletePostBusy) return;
    const { postId } = pendingDeletePost;
    setDeleteConfirmationVisible(false);
    setDeletePostBusy(true);
    try {
      await socialAPI.deletePost(postId);
      publishSocialPostDeleted(postId);
    } catch (error) {
      Alert.alert("Unable to delete post", getBackendErrorMessage(error));
    } finally {
      setDeletePostBusy(false);
    }
  }, [deletePostBusy, pendingDeletePost]);

  const openEditPost = useCallback((post: SocialPost, launchOrigin?: DashboardLaunchOrigin) => {
    setEditCaption(post.caption || "");
    setEditVisibility(post.visibility === "FOLLOWERS" ? "FOLLOWERS"
      : post.visibility === "ONLY_ME" || post.visibility === "NONE" ? "ONLY_ME" : "PUBLIC");
    setEditCommentsEnabled(post.comments_enabled !== false);
    setEditHideMap(post.hide_map === true);
    setEditPostError(null);
    setEditPostLaunchOrigin(launchOrigin);
    setEditingPost(post);
  }, []);

  const savePostEdits = useCallback(async () => {
    if (!editingPost || editPostBusy) return;
    setEditPostBusy(true);
    setEditPostError(null);
    try {
      const response = await socialAPI.updateWorkoutPost(editingPost.id, {
        caption: editCaption,
        visibility: editVisibility,
        comments_enabled: editCommentsEnabled,
        hide_map: editHideMap,
      });
      const updatedPost = { ...response.data.data, is_mine: true };
      const updatePost = (items: SocialPost[]) => items.map((item) => item.id === updatedPost.id ? updatedPost : item);
      setPosts((current) => editVisibility === "ONLY_ME"
        ? current.filter((item) => item.id !== updatedPost.id)
        : updatePost(current));
      setMyPosts(updatePost);
      setDetailsPost((current) => current?.id === updatedPost.id ? updatedPost : current);
      publishSocialPostPatch(updatedPost.id, updatedPost);
      setEditingPost(null);
    } catch (error) {
      setEditPostError(getBackendErrorMessage(error, "Could not update this post."));
    } finally {
      setEditPostBusy(false);
    }
  }, [editCaption, editCommentsEnabled, editHideMap, editPostBusy, editVisibility, editingPost]);

  const sharePost = useCallback(async (post: SocialPost) => {
    if (post.visibility !== "PUBLIC" && post.visibility !== "ALL") {
      setThemedMessage({ title: "Sharing unavailable", message: "Only workouts shared with Everyone can be shared externally." });
      return;
    }

    let shareUrl = post.share_url;
    let shareCountRecorded = false;
    if (!post.share_url) {
      try {
        const response = await socialAPI.sharePost(post.id, "EXTERNAL");
        shareUrl = response.data.data.url || response.data.data.deep_link || null;
        publishSocialPostPatch(post.id, { share_count: response.data.data.share_count });
        shareCountRecorded = true;
      } catch (error) {
        setThemedMessage({ title: "Unable to share post", message: getBackendErrorMessage(error) });
        return;
      }
      if (!shareUrl) {
        setThemedMessage({ title: "Sharing unavailable", message: "This workout does not have an external share link." });
        return;
      }
    }
    const description = `${post.author.full_name || post.author.username}'s ${formatDistance(post.activity.distance_km)} workout`;
    try {
      const result = await Share.share({ message: `${description}\n${shareUrl}` });
      if (result.action !== Share.sharedAction) return;
      if (!shareCountRecorded) {
        const response = await socialAPI.sharePost(post.id, "EXTERNAL");
        publishSocialPostPatch(post.id, { share_count: response.data.data.share_count });
      }
    } catch (error) {
      setThemedMessage({ title: "Unable to share post", message: getBackendErrorMessage(error) });
    }
  }, []);

  const handleModerationExitComplete = useCallback(() => {
    const transition = pendingMenuTransitionRef.current;
    pendingMenuTransitionRef.current = null;
    if (!transition) return;

    switch (transition.kind) {
      case "details":
        void openWorkoutDetails(transition.post, transition.launchOrigin);
        break;
      case "edit":
        openEditPost(transition.post, transition.launchOrigin);
        break;
      case "delete":
        deleteOwnPost(transition.postId, transition.launchOrigin);
        break;
      case "report": {
        const origin = transition.launchOrigin;
        const anchor = origin?.width && origin.height
          ? {
              x: origin.x - origin.width / 2,
              y: origin.y - origin.height / 2,
              width: origin.width,
              height: origin.height,
              anchorId: origin.anchorId,
            }
          : transition.target.anchor;
        presentModeration({
          ...transition.target,
          anchor,
          step: "report",
        });
        break;
      }
      case "share":
        void sharePost(transition.post);
        break;
    }
  }, [deleteOwnPost, openEditPost, openWorkoutDetails, presentModeration, sharePost]);

  const closeRunnerSearch = useCallback(() => {
    if (returnToPrivacy === "1") {
      router.back();
      return;
    }
    setFindRunnersVisible(false);
    setSearchText("");
    setSearchResults([]);
  }, [returnToPrivacy]);

  useEffect(() => {
    if (findRunners !== "1") return;
    setSearchLoading(true);
    setFindRunnersVisible(true);
    router.setParams({ findRunners: undefined });
  }, [findRunners]);

  const loadFeed = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else if (!feedCacheKey || !feedSessionCache.has(feedCacheKey)) setLoading(true);
    setLoadError(null);
    try {
      const response = await socialAPI.getFeed();
      const feedPosts = sortSocialPosts(extractApiResults<SocialPost>(response.data).filter((post) => (
        !blockedIds.has(post.author.id)
        && post.visibility !== "ONLY_ME"
        && post.visibility !== "NONE"
      )));
      const notificationPost = notificationPostRef.current;
      if (notificationPost) {
        const refreshedNotificationPost = feedPosts.find((post) => post.id === notificationPost.id) ?? notificationPost;
        notificationPostRef.current = refreshedNotificationPost;
        setPosts([
          refreshedNotificationPost,
          ...feedPosts.filter((post) => post.id !== refreshedNotificationPost.id),
        ]);
      } else {
        setPosts(feedPosts);
      }
      if (feedCacheKey) feedSessionCache.set(feedCacheKey, feedPosts);
    } catch (error) {
      const message = getBackendErrorMessage(error, "Unable to load the Connections feed.");
      setLoadError(message);
      if (isRefresh) Alert.alert("Feed unavailable", message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [blockedIds, feedCacheKey]);

  useEffect(() => {
    setPosts(feedCacheKey ? feedSessionCache.get(feedCacheKey) ?? [] : []);
    setLoading(Boolean(feedCacheKey && !feedSessionCache.has(feedCacheKey)));
  }, [feedCacheKey]);

  const loadMyPosts = useCallback(async () => {
    setMyPostsLoading(true);
    setMyPostsError(null);
    try {
      const response = await socialAPI.getMyPosts();
      const ownPosts = extractApiResults<SocialPost>(response.data)
        .filter((post) => !blockedIds.has(post.author.id))
        .map((post) => ({ ...post, is_mine: true }));
      setMyPosts(ownPosts);
    } catch (error) {
      setMyPostsError(getBackendErrorMessage(error, "Unable to load your posts."));
    } finally {
      setMyPostsLoading(false);
    }
  }, [blockedIds]);

  const updateWorkoutAudience = useCallback(async (post: SocialPost) => {
    setModerationBusy(true);
    setModerationError(null);
    try {
      const settingsResponse = await socialAPI.getSharingSettings();
      const defaultAudience = settingsResponse.data.data.default_audience;
      const onlyMeSelected = defaultAudience === "ONLY_ME"
        || (defaultAudience === "NONE" && await getOnlyMeDefaultAudience());
      const visibility: SocialPostVisibility | null = onlyMeSelected
        ? "ONLY_ME"
        : defaultAudience === "ALL"
          ? "PUBLIC"
          : defaultAudience === "FOLLOWERS"
            ? "FOLLOWERS"
            : null;
      if (!visibility) {
        closeModeration(() => Alert.alert(
          "Sharing is turned off",
          "Your Settings are set to Don't share. Choose Followers, Everyone, or Only me in Settings to share this workout.",
        ));
        return;
      }
      const response = await socialAPI.updateWorkoutPost(post.id, { visibility });
      const updatedPost = response.data.data;
      if (visibility === "ONLY_ME") {
        setPosts((current) => current.filter((item) => item.id !== post.id));
      } else {
        setPosts((current) => current.some((item) => item.id === post.id)
          ? current.map((item) => item.id === post.id ? updatedPost : item)
          : [updatedPost, ...current]);
      }
      setMyPosts((current) => current.map((item) => item.id === post.id ? updatedPost : item));
      publishSocialPostPatch(post.id, updatedPost);
      closeModeration();
    } catch (error) {
      closeModeration(() => Alert.alert("Unable to share workout", getBackendErrorMessage(error, "Could not update this workout's audience.")));
    } finally {
      setModerationBusy(false);
    }
  }, [closeModeration]);

  useEffect(() => {
    if (myPostsVisible) void loadMyPosts();
  }, [loadMyPosts, myPostsVisible]);

  useFocusEffect(
    useCallback(() => {
      void loadFeed();
    }, [loadFeed]),
  );

  useFocusEffect(
    useCallback(() => () => {
      const notificationPostId = notificationPostRef.current?.id;
      notificationPostRef.current = null;
      if (notificationPostId !== undefined) {
        setPosts((current) => current.filter((post) => post.id !== notificationPostId));
      }
    }, []),
  );

  useEffect(() => {
    if (!findRunnersVisible) return;
    let active = true;
    const query = searchText.trim();
    const request = query.length >= 2
      ? connectionsAPI.search(query)
      : suggestions.length > 0
        ? Promise.resolve(null)
        : connectionsAPI.getSuggestions();

    request
      .then((response) => {
        if (!active || !response) return;
        const results = extractApiResults<ConnectionUser>(response.data).filter((user) => !blockedIds.has(user.id));
        if (query.length >= 2) setSearchResults(results);
        else setSuggestions(results);
      })
      .catch((error) => {
        if (active) Alert.alert("Unable to find runners", getBackendErrorMessage(error));
      })
      .finally(() => {
        if (active) setSearchLoading(false);
      });

    return () => {
      active = false;
    };
  }, [blockedIds, findRunnersVisible, searchText, suggestions.length]);

  const visibleRunners = useMemo(
    () => searchText.trim().length >= 2 ? searchResults : suggestions,
    [searchResults, searchText, suggestions],
  );

  const handleLike = useCallback(async (post: SocialPost) => {
    if (likingPostIds.has(post.id)) return;
    setLikingPostIds((current) => new Set(current).add(post.id));
    const updateLike = (items: SocialPost[]) => items.map((item) => item.id === post.id
      ? { ...item, liked_by_me: !post.liked_by_me, like_count: Math.max(0, item.like_count + (post.liked_by_me ? -1 : 1)) }
      : item);
    setPosts(updateLike);
    setMyPosts(updateLike);
    const optimisticLike = {
      liked_by_me: !post.liked_by_me,
      like_count: Math.max(0, post.like_count + (post.liked_by_me ? -1 : 1)),
    };
    publishSocialPostPatch(post.id, optimisticLike);
    try {
      const response = post.liked_by_me
        ? await socialAPI.unlikePost(post.id)
        : await socialAPI.likePost(post.id);
      publishSocialPostPatch(post.id, {
        liked_by_me: response.data.data.liked,
        like_count: response.data.data.like_count,
      });
    } catch (error) {
      const revertLike = (items: SocialPost[]) => items.map((item) => item.id === post.id
        ? { ...item, liked_by_me: post.liked_by_me, like_count: post.like_count }
        : item);
      setPosts(revertLike);
      setMyPosts(revertLike);
      publishSocialPostPatch(post.id, {
        liked_by_me: post.liked_by_me,
        like_count: post.like_count,
      });
      Alert.alert("Unable to update like", getBackendErrorMessage(error));
    } finally {
      setLikingPostIds((current) => {
        const next = new Set(current);
        next.delete(post.id);
        return next;
      });
    }
  }, [likingPostIds]);

  const openComments = useCallback(async (
    post: SocialPost,
    focusTarget?: { commentId: number; parentCommentId?: number },
    prefetch?: SocialNotificationPrefetch | null,
  ) => {
    const requestId = ++commentLoadRequestId.current;
    let resolvedTargetComment = prefetch?.targetComment
      ?? prefetch?.commentsPage?.results.find((comment) => comment.id === focusTarget?.commentId)
      ?? prefetch?.repliesPage?.results.find((comment) => comment.id === focusTarget?.commentId)
      ?? null;
    let resolvedFocusTarget = focusTarget;
    if (
      focusTarget
      && (
        !resolvedTargetComment
        || resolvedTargetComment.id !== focusTarget.commentId
        || resolvedTargetComment.post_id !== post.id
        || blockedIds.has(resolvedTargetComment.author.id)
      )
    ) {
      resolvedTargetComment = null;
      resolvedFocusTarget = undefined;
      Alert.alert("Comment unavailable", "This comment may have been removed or is no longer available.");
    } else if (resolvedTargetComment) {
      resolvedFocusTarget = {
        commentId: resolvedTargetComment.id,
        ...(resolvedTargetComment.parent_id === null
          ? {}
          : { parentCommentId: resolvedTargetComment.parent_id }),
      };
    }

    const targetRootCommentId = resolvedFocusTarget?.parentCommentId
      ?? resolvedFocusTarget?.commentId
      ?? null;
    const targetIsReply = resolvedTargetComment?.parent_id != null;
    const prefetchedParent = targetIsReply
      && prefetch?.parentComment?.id === targetRootCommentId
      && prefetch.parentComment.post_id === post.id
      && prefetch.parentComment.parent_id === null
      && !blockedIds.has(prefetch.parentComment.author.id)
      ? prefetch.parentComment
      : null;
    const seededRoot = targetIsReply
      ? prefetchedParent
      : resolvedTargetComment?.parent_id === null
        && resolvedTargetComment.post_id === post.id
        ? resolvedTargetComment
        : null;
    const seededCommentsById = new Map(
      (prefetch?.commentsPage?.results ?? [])
        .filter((comment) => !blockedIds.has(comment.author.id))
        .map((comment) => [comment.id, comment]),
    );
    if (seededRoot) seededCommentsById.set(seededRoot.id, seededRoot);
    const seededRepliesById = new Map(
      (prefetch?.repliesPage?.results ?? []).map((reply) => [reply.id, reply]),
    );
    if (targetIsReply && resolvedTargetComment) {
      seededRepliesById.set(resolvedTargetComment.id, resolvedTargetComment);
    }

    setCommentPost(post);
    setNotificationOpenPending(false);
    setNotificationPreview(null);
    setComments(sortCommentsNewestFirst([...seededCommentsById.values()]));
    commentsScrollOffsetRef.current = 0;
    setNotificationFocusedCommentId(resolvedFocusTarget?.commentId ?? null);
    setNotificationFocusedRootCommentId(seededRoot?.id ?? null);
    setCommentText("");
    setReplyTarget(null);
    setEditingComment(null);
    setCommentsNextCursor(prefetch?.commentsPage?.next_cursor ?? null);
    setCommentsLoadingMore(false);
    setCommentReplies(
      targetIsReply && seededRoot && resolvedTargetComment
        ? { [seededRoot.id]: sortCommentsOldestFirst([...seededRepliesById.values()]) }
        : {},
    );
    setExpandedCommentIds(targetIsReply && seededRoot ? new Set([seededRoot.id]) : new Set());
    setReplyNextCursors({});
    setReplyErrorCursors({});
    setLoadingReplyIds(new Set());
    setReplyErrors({});
    setCommentsLoading(!prefetch?.commentsPage);

    const commentsRequest = prefetch?.commentsPage ? null : socialAPI.getComments(post.id);
    const rootCommentRequest = targetIsReply && targetRootCommentId !== null && !prefetchedParent
      ? socialAPI.getComment(targetRootCommentId).catch((error) => {
          console.warn("[Social] Notification parent lookup failed", error);
          return null;
        })
      : Promise.resolve(null);
    const repliesRequest = targetIsReply && targetRootCommentId !== null && !prefetch?.repliesPage
      ? socialAPI.getCommentReplies(targetRootCommentId).catch((error) => {
          console.warn("[Social] Notification replies lookup failed", error);
          return null;
        })
      : Promise.resolve(null);

    try {
      const [commentsResponse, rootCommentResponse] = await Promise.all([
        commentsRequest,
        rootCommentRequest,
      ]);
      if (commentLoadRequestId.current !== requestId) return;

      const commentsPage = prefetch?.commentsPage ?? commentsResponse?.data.data;
      if (!commentsPage) throw new Error("The comments response was unavailable.");
      const visibleComments = commentsPage.results.filter((comment) => !blockedIds.has(comment.author.id));
      const rootComment = seededRoot
        ?? rootCommentResponse?.data.data
        ?? visibleComments.find((comment) => comment.id === targetRootCommentId)
        ?? null;
      const targetRootIsValid = targetRootCommentId !== null
        && rootComment !== null
        && rootComment.id === targetRootCommentId
        && rootComment.post_id === post.id
        && rootComment.parent_id === null
        && !blockedIds.has(rootComment.author.id);

      if (resolvedFocusTarget && !targetRootIsValid) {
        resolvedFocusTarget = undefined;
        resolvedTargetComment = null;
        setNotificationFocusedCommentId(null);
        setNotificationFocusedRootCommentId(null);
        Alert.alert("Comment unavailable", "The comment thread may have been removed.");
      }

      const commentsById = new Map(visibleComments.map((comment) => [comment.id, comment]));
      if (targetRootIsValid && rootComment) commentsById.set(rootComment.id, rootComment);
      setComments(sortCommentsNewestFirst([...commentsById.values()]));
      setCommentsNextCursor(commentsPage.next_cursor ?? null);

      if (targetRootIsValid && targetRootCommentId !== null) {
        setNotificationFocusedRootCommentId(targetRootCommentId);
      }

      if (
        resolvedFocusTarget
        && resolvedTargetComment?.parent_id != null
        && targetRootCommentId !== null
      ) {
        setCommentsLoading(false);
        const repliesResponse = prefetch?.repliesPage ? null : await repliesRequest;
        if (commentLoadRequestId.current !== requestId) return;
        const repliesPage = prefetch?.repliesPage ?? repliesResponse?.data.data;
        if (!repliesPage) {
          setReplyErrors({ [targetRootCommentId]: "Unable to load other replies." });
          setReplyErrorCursors({ [targetRootCommentId]: null });
        } else {
          const repliesById = new Map(
            repliesPage.results.map((reply) => [reply.id, reply]),
          );
          repliesById.set(resolvedTargetComment.id, resolvedTargetComment);
          setCommentReplies({
            [targetRootCommentId]: sortCommentsOldestFirst([...repliesById.values()]),
          });
          setReplyNextCursors({
            [targetRootCommentId]: repliesPage.next_cursor ?? null,
          });
        }
      }
    } catch (error) {
      if (commentLoadRequestId.current === requestId) {
        Alert.alert(
          resolvedFocusTarget ? "Unable to open this comment" : "Unable to load comments",
          getBackendErrorMessage(error),
        );
      }
    } finally {
      if (commentLoadRequestId.current === requestId) setCommentsLoading(false);
    }
  }, [blockedIds]);

  const closeComments = useCallback(() => {
    commentLoadRequestId.current += 1;
    notificationOpenRequestRef.current = null;
    setCommentPost(null);
    setNotificationOpenPending(false);
    setNotificationPreview(null);
    router.setParams({
      notificationPostId: undefined,
      notificationCommentId: undefined,
      notificationParentCommentId: undefined,
      notificationTarget: undefined,
      notificationPreviewTitle: undefined,
      notificationPreviewMessage: undefined,
      notificationPreviewPost: undefined,
      notificationActorId: undefined,
      notificationActorName: undefined,
    });
  }, []);

  const scrollToFocusedComment = useCallback(() => {
    const focusedComment = focusedCommentRowRef.current;
    const viewport = commentsListViewportRef.current;
    if (!focusedComment || !viewport) return;

    focusedComment.measureInWindow((_, commentY) => {
      viewport.measureInWindow((_, listY, _listWidth, listHeight) => {
        const targetOffset = commentsScrollOffsetRef.current + commentY - listY - Math.min(80, listHeight * 0.2);
        commentsListRef.current?.scrollToOffset({
          offset: Math.max(0, targetOffset),
          animated: true,
        });
      });
    });
  }, []);

  useEffect(() => {
    if (commentsLoading || notificationFocusedRootCommentId === null) return;
    const index = comments.findIndex((comment) => comment.id === notificationFocusedRootCommentId);
    if (index < 0 || index >= comments.length) return;

    const frame = requestAnimationFrame(() => {
      commentsListRef.current?.scrollToIndex({
        index,
        animated: true,
        viewPosition: 0.3,
      });
      requestAnimationFrame(scrollToFocusedComment);
    });
    return () => cancelAnimationFrame(frame);
  }, [comments, commentsLoading, notificationFocusedRootCommentId, scrollToFocusedComment]);

  const loadMoreComments = useCallback(async () => {
    if (!commentPost || !commentsNextCursor || commentsLoadingMore) return;
    const requestId = commentLoadRequestId.current;
    const postId = commentPost.id;
    setCommentsLoadingMore(true);
    try {
      const response = await socialAPI.getComments(postId, commentsNextCursor);
      if (commentLoadRequestId.current !== requestId) return;
      const page = response.data.data;
      setComments((current) => {
        const knownIds = new Set(current.map((comment) => comment.id));
        return sortCommentsNewestFirst([
          ...current,
          ...page.results.filter((comment) => !knownIds.has(comment.id) && !blockedIds.has(comment.author.id)),
        ]);
      });
      setCommentsNextCursor(page.next_cursor ?? null);
    } catch (error) {
      if (commentLoadRequestId.current === requestId) {
        Alert.alert("Unable to load more comments", getBackendErrorMessage(error));
      }
    } finally {
      if (commentLoadRequestId.current === requestId) setCommentsLoadingMore(false);
    }
  }, [blockedIds, commentPost, commentsLoadingMore, commentsNextCursor]);

  const loadCommentReplies = useCallback(async (commentId: number, cursor?: string | null) => {
    if (loadingReplyIdsRef.current.has(commentId)) return;
    const requestId = commentLoadRequestId.current;
    loadingReplyIdsRef.current.add(commentId);
    setLoadingReplyIds((current) => new Set(current).add(commentId));
    try {
      const response = await socialAPI.getCommentReplies(commentId, cursor);
      if (commentLoadRequestId.current !== requestId) return;
      const page = response.data.data;
      setCommentReplies((current) => {
        const existing = current[commentId] ?? [];
        const merged = new Map(existing.map((reply) => [reply.id, reply]));
        for (const reply of page.results) merged.set(reply.id, reply);
        return {
          ...current,
          [commentId]: sortCommentsOldestFirst([...merged.values()]),
        };
      });
      setReplyNextCursors((current) => ({ ...current, [commentId]: page.next_cursor ?? null }));
      setReplyErrors((current) => {
        const next = { ...current };
        delete next[commentId];
        return next;
      });
      setReplyErrorCursors((current) => {
        const next = { ...current };
        delete next[commentId];
        return next;
      });
    } catch (error) {
      if (commentLoadRequestId.current === requestId) {
        setReplyErrors((current) => ({
          ...current,
          [commentId]: getBackendErrorMessage(error, "Unable to load replies."),
        }));
        setReplyErrorCursors((current) => ({ ...current, [commentId]: cursor ?? null }));
      }
    } finally {
      loadingReplyIdsRef.current.delete(commentId);
      setLoadingReplyIds((current) => {
        const next = new Set(current);
        next.delete(commentId);
        return next;
      });
    }
  }, []);

  useEffect(() => {
    if (!notificationPostId) {
      notificationOpenRequestRef.current = null;
      return;
    }

    const postId = Number(notificationPostId);
    if (!Number.isSafeInteger(postId) || postId <= 0) return;

    const requestKey = `${postId}:${notificationTarget ?? 'post'}:${notificationCommentId ?? ''}:${notificationParentCommentId ?? ''}`;
    if (notificationOpenRequestRef.current === requestKey) return;
    notificationOpenRequestRef.current = requestKey;

    const commentId = Number(notificationCommentId);
    const parentCommentId = Number(notificationParentCommentId);
    const focusTarget = Number.isSafeInteger(commentId) && commentId > 0
      ? {
          commentId,
          ...(Number.isSafeInteger(parentCommentId) && parentCommentId > 0 ? { parentCommentId } : {}),
        }
      : undefined;

    const opensComments = notificationTarget === "comments";
    const cachedPrefetch = getCachedSocialNotification(postId, focusTarget?.commentId);
    if (opensComments && !cachedPrefetch) {
      setCommentPost(null);
      setNotificationOpenPending(true);
      setNotificationPreview({
        ...(typeof notificationPreviewTitle === "string" ? { title: notificationPreviewTitle } : {}),
        ...(typeof notificationPreviewMessage === "string" ? { message: notificationPreviewMessage } : {}),
        ...(typeof notificationPreviewPost === "string" ? { post: notificationPreviewPost } : {}),
        ...(typeof notificationActorName === "string" ? { author: notificationActorName } : {}),
      });
    }

    let active = true;
    const openPrefetchedTarget = (prefetch: SocialNotificationPrefetch) => {
      if (!active) return;
      const post = prefetch.post;
      notificationPostRef.current = post;
      setPosts((current) => [
        post,
        ...current.filter((currentPost) => currentPost.id !== post.id),
      ]);
      setMyPostsVisible(false);
      requestAnimationFrame(() => feedListRef.current?.scrollToOffset({ offset: 0, animated: false }));
      if (opensComments) {
        const resolvedFocusTarget = prefetch.targetComment && prefetch.targetComment.post_id === post.id
          ? {
              commentId: prefetch.targetComment.id,
              ...(prefetch.targetComment.parent_id === null
                ? {}
                : { parentCommentId: prefetch.targetComment.parent_id }),
            }
          : focusTarget;
        void openComments(post, resolvedFocusTarget, prefetch);
      } else {
        setCommentPost(null);
        setNotificationOpenPending(false);
        setNotificationPreview(null);
      }
    };

    const prefetchRequest = cachedPrefetch
      ? Promise.resolve(cachedPrefetch)
      : prefetchSocialNotification(postId, focusTarget?.commentId, parentCommentId);
    void prefetchRequest.then(openPrefetchedTarget).catch((error) => {
      if (active) {
        setNotificationOpenPending(false);
        setNotificationPreview(null);
        Alert.alert('Unable to open notification', getBackendErrorMessage(error, 'This post could not be opened.'));
      }
    }).finally(() => {
      if (active) {
        router.setParams({
          notificationPostId: undefined,
          notificationCommentId: undefined,
          notificationParentCommentId: undefined,
          notificationTarget: undefined,
          notificationPreviewTitle: undefined,
          notificationPreviewMessage: undefined,
          notificationPreviewPost: undefined,
          notificationActorId: undefined,
          notificationActorName: undefined,
        });
      }
    });

    return () => {
      active = false;
      if (notificationOpenRequestRef.current === requestKey) {
        notificationOpenRequestRef.current = null;
      }
    };
  }, [
    notificationCommentId,
    notificationParentCommentId,
    notificationPostId,
    notificationPreviewMessage,
    notificationPreviewPost,
    notificationPreviewTitle,
    notificationActorName,
    notificationTarget,
    openComments,
  ]);

  const handleCommentChange = useCallback((value: string) => {
    setCommentText(value);
    const cursor = commentSelection?.start ?? value.length;
    const beforeCursor = value.slice(0, cursor);
    const match = beforeCursor.match(/(^|\s)@([A-Za-z0-9_.+-]*)$/);
    if (match) {
      setMentionQuery(match[2]);
      setMentionStart(cursor - match[0].length + match[1].length);
    } else {
      setMentionQuery(null);
      setMentionStart(null);
    }
  }, [commentSelection]);

  const insertMention = useCallback((runner: ConnectionUser) => {
    if (mentionStart === null) return;
    const cursor = commentSelection?.start ?? commentText.length;
    const token = `@${runner.username} `;
    const nextText = `${commentText.slice(0, mentionStart)}${token}${commentText.slice(cursor)}`;
    const nextCursor = mentionStart + token.length;
    setCommentText(nextText);
    setCommentSelection({ start: nextCursor, end: nextCursor });
    setMentionQuery(null);
    setMentionStart(null);
    setMentionResults([]);
  }, [commentSelection, commentText, mentionStart]);

  const startEditingComment = useCallback((comment: SocialComment) => {
    setEditingComment(comment);
    setReplyTarget(null);
    setCommentText(comment.body);
    setCommentSelection({ start: comment.body.length, end: comment.body.length });
    setMentionQuery(null);
    setMentionStart(null);
    setMentionResults([]);
  }, []);

  const sendComment = useCallback(async () => {
    if (!commentPost || !commentText.trim() || sendingComment) return;
    if (!editingComment && commentPost.comments_enabled === false) return;
    setSendingComment(true);
    try {
      if (editingComment) {
        const response = await socialAPI.updateComment(editingComment.id, commentText.trim());
        const updatedComment = { ...response.data.data, is_edited: true };
        const updateComment = (comment: SocialComment) => comment.id === updatedComment.id ? updatedComment : comment;
        setComments((current) => current.map(updateComment));
        setCommentReplies((current) => Object.fromEntries(
          Object.entries(current).map(([rootId, replies]) => [
            Number(rootId),
            replies.map(updateComment),
          ]),
        ));
        setEditingComment(null);
        setCommentText("");
        setMentionQuery(null);
        setMentionStart(null);
        setMentionResults([]);
        setCommentSelection(undefined);
        return;
      }
      const parentComment = replyTarget?.root;
      const response = await socialAPI.addComment(commentPost.id, commentText.trim(), parentComment?.id);
      const createdComment = response.data.data;
      if (parentComment) {
        setComments((current) => current.map((comment) => comment.id === parentComment.id
          ? { ...comment, reply_count: comment.reply_count + 1 }
          : comment));
        setExpandedCommentIds((current) => new Set(current).add(parentComment.id));
        if (commentReplies[parentComment.id]) {
          setCommentReplies((current) => ({
            ...current,
            [parentComment.id]: current[parentComment.id].some((reply) => reply.id === createdComment.id)
              ? current[parentComment.id]
              : [...current[parentComment.id], createdComment],
          }));
        } else {
          void loadCommentReplies(parentComment.id);
        }
      } else {
        setComments((current) => [createdComment, ...current]);
      }
      setPosts((current) => current.map((post) => post.id === commentPost.id
        ? { ...post, comment_count: createdComment.comment_count ?? post.comment_count + 1 }
        : post));
      setMyPosts((current) => current.map((post) => post.id === commentPost.id
        ? { ...post, comment_count: createdComment.comment_count ?? post.comment_count + 1 }
        : post));
      publishSocialPostPatch(commentPost.id, {
        comment_count: createdComment.comment_count ?? commentPost.comment_count + 1,
      });
      setCommentText("");
      setReplyTarget(null);
      setMentionQuery(null);
      setCommentSelection(undefined);
    } catch (error) {
      Alert.alert(editingComment ? "Unable to update comment" : "Unable to add comment", getBackendErrorMessage(error));
    } finally {
      setSendingComment(false);
    }
  }, [commentPost, commentReplies, commentText, editingComment, loadCommentReplies, replyTarget, sendingComment]);

  const toggleRunnerFollow = useCallback(async (runner: ConnectionUser) => {
    const shouldUnfollow = runner.relationship === "FOLLOWING" || runner.relationship === "REQUESTED";
    setFollowingIds((current) => new Set(current).add(runner.id));
    try {
      const response = shouldUnfollow
        ? await connectionsAPI.unfollow(runner.id)
        : await connectionsAPI.follow(runner.id);
      const relationship = response.data.data.relationship || (shouldUnfollow ? "NONE" : "FOLLOWING");
      const update = (items: ConnectionUser[]) => items.map((item) => (
        item.id === runner.id ? { ...item, relationship } : item
      ));
      setSuggestions(update);
      setSearchResults(update);
    } catch (error) {
      Alert.alert(shouldUnfollow ? "Unable to unfollow runner" : "Unable to follow runner", getBackendErrorMessage(error));
    } finally {
      setFollowingIds((current) => {
        const next = new Set(current);
        next.delete(runner.id);
        return next;
      });
    }
  }, []);

  const blockRunnerFromSearch = useCallback((runner: ConnectionUser) => {
    closeModeration(() => Alert.alert("Block runner?", `You and ${runner.full_name || runner.username} will no longer see each other in Connections.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Block",
        style: "destructive",
        onPress: () => {
          void connectionsAPI.blockAccount(runner.id).then(() => {
            setBlockedIds((current) => new Set(current).add(runner.id));
            setSuggestions((current) => current.filter((item) => item.id !== runner.id));
            setSearchResults((current) => current.filter((item) => item.id !== runner.id));
          }).catch((error) => Alert.alert("Unable to block runner", getBackendErrorMessage(error)));
        },
      },
    ]));
  }, [closeModeration]);

  const reportComment = useCallback((comment: SocialComment, anchor: { x: number; y: number; width: number; height: number }) => openModeration(comment.author, "comment", "COMMENT", comment.id, anchor), [openModeration]);
  const deleteComment = useCallback((comment: SocialComment) => {
    const previousPost = [...posts, ...myPosts].find((post) => post.id === comment.post_id)
      ?? (commentPost?.id === comment.post_id ? commentPost : undefined);
    if (!previousPost || !canDeleteSocialComment(comment, user?.id, previousPost.author.id)) return;
    const parentId = comment.parent_id;
    const removedCount = parentId === null ? 1 + comment.reply_count : 1;
    const nextCount = Math.max(0, previousPost.comment_count - removedCount);
    const updateCount = (items: SocialPost[], count: number) => items.map((post) => post.id === comment.post_id
      ? { ...post, comment_count: count }
      : post);
    if (parentId === null) {
      setComments((current) => current.filter((item) => item.id !== comment.id));
      setExpandedCommentIds((current) => {
        const next = new Set(current);
        next.delete(comment.id);
        return next;
      });
      setCommentReplies((current) => {
        const next = { ...current };
        delete next[comment.id];
        return next;
      });
      setReplyTarget((current) => current?.root.id === comment.id ? null : current);
    } else {
      setCommentReplies((current) => ({
        ...current,
        [parentId]: (current[parentId] ?? []).filter((item) => item.id !== comment.id),
      }));
      setComments((current) => current.map((item) => item.id === parentId
        ? { ...item, reply_count: Math.max(0, item.reply_count - 1) }
        : item));
    }
    setPosts((current) => updateCount(current, nextCount));
    setMyPosts((current) => updateCount(current, nextCount));
    publishSocialPostPatch(comment.post_id, { comment_count: nextCount });
    void (async () => {
      try {
        await socialAPI.deleteComment(comment.id);
      } catch (error) {
        if (parentId === null) {
          setComments((current) => current.some((item) => item.id === comment.id) ? current : [comment, ...current]);
        } else {
          setCommentReplies((current) => ({
            ...current,
            [parentId]: (current[parentId] ?? []).some((item) => item.id === comment.id)
              ? current[parentId]
              : [...(current[parentId] ?? []), comment],
          }));
          setComments((current) => current.map((item) => item.id === parentId
            ? { ...item, reply_count: item.reply_count + 1 }
            : item));
        }
        setPosts((current) => updateCount(current, previousPost.comment_count));
        setMyPosts((current) => updateCount(current, previousPost.comment_count));
        publishSocialPostPatch(comment.post_id, { comment_count: previousPost.comment_count });
        Alert.alert("Unable to delete comment", getBackendErrorMessage(error));
      }
    })();
  }, [commentPost, myPosts, posts, user?.id]);
  const openCommentActions = useCallback((
    comment: SocialComment,
    anchor: { x: number; y: number; width: number; height: number },
  ) => {
    const buttons: AlertButton[] = [{ text: "Cancel", style: "cancel" }];
    if (comment.can_edit) {
      buttons.push({ text: "Edit comment", onPress: () => startEditingComment(comment) });
    }
    if (String(comment.author.id) !== String(user?.id)) {
      buttons.push({ text: "Report comment", onPress: () => reportComment(comment, anchor) });
    }
    if (canDeleteSocialComment(comment, user?.id, commentPost?.author.id)) {
      buttons.push({ text: "Delete comment", style: "destructive", onPress: () => deleteComment(comment) });
    }
    Alert.alert("Comment options", "Choose an action for this comment.", buttons);
  }, [commentPost?.author.id, deleteComment, reportComment, startEditingComment, user?.id]);
  const openPostActions = useCallback((post: SocialPost, anchor: { x: number; y: number; width: number; height: number }) => openModeration(post.author, "workout", "POST", post.id, anchor, post.is_mine, post), [openModeration]);

  const startCommentReply = useCallback((comment: SocialComment, root: SocialComment = comment) => {
    setEditingComment(null);
    setReplyTarget({ root, username: comment.author.username });
    setCommentText(root.id === comment.id ? "" : `@${comment.author.username} `);
    setMentionQuery(null);
    setMentionStart(null);
    setCommentSelection(undefined);
  }, []);

  const handleCommentLikeChanged = useCallback((commentId: number, liked: boolean, likeCount: number) => {
    const updateLike = (comment: SocialComment) => comment.id === commentId
      ? { ...comment, liked_by_me: liked, like_count: likeCount }
      : comment;
    setComments((current) => current.map(updateLike));
    setCommentReplies((current) => Object.fromEntries(
      Object.entries(current).map(([rootId, replies]) => [
        Number(rootId),
        replies.map(updateLike),
      ]),
    ));
  }, []);

  const renderCommentRow = useCallback((item: SocialComment, root?: SocialComment) => (
    <View
      ref={item.id === notificationFocusedCommentId ? focusedCommentRowRef : undefined}
      onLayout={item.id === notificationFocusedCommentId ? scrollToFocusedComment : undefined}
      style={[
        styles.commentRow,
        root && styles.replyCommentRow,
        item.id === notificationFocusedCommentId && {
          borderColor: colors.primary,
          borderRadius: 14,
          borderWidth: 2,
          padding: 6,
        },
      ]}
    >
      <Avatar name={item.author.full_name || item.author.username} imageUrl={item.author.avatar_url || undefined} size={34} />
      <View style={[styles.commentBubble, { backgroundColor: colors.surface }]}>
        <View style={styles.commentHeader}>
          <Text style={[styles.commentAuthor, { color: colors.text }]}>{item.author.full_name || item.author.username}</Text>
          <AnchoredMoreButton label="Comment options" size={16} color={colors.textTertiary} onPress={(anchor) => openCommentActions(item, anchor)} />
        </View>
        <Text style={[styles.commentBody, { color: colors.textSecondary }]}>
          {item.body.split(/(@[A-Za-z0-9_.+-]+)/g).map((part, index) => {
            const mention = item.mentions?.find((entry) => part.toLowerCase() === `@${entry.username}`.toLowerCase());
            const mentionedRunnerId = mention?.user_id ?? mentionProfiles.get(part.slice(1).toLowerCase());
            return mentionedRunnerId ? (
              <Text
                key={`${mentionedRunnerId}-${index}`}
                accessibilityRole="link"
                accessibilityLabel={`Open ${part.slice(1)}'s runner profile`}
                onPress={() => router.push({ pathname: "/(app)/runner/[id]", params: { id: String(mentionedRunnerId) } })}
                style={[styles.commentBodyText, { color: colors.primary, fontWeight: "700" }]}
              >
                {part}
              </Text>
            ) : <Text key={`body-${index}`} style={styles.commentBodyText}>{part}</Text>;
          })}
          {isCommentEdited(item) ? (
            <Text style={[styles.commentBodyText, { color: colors.textTertiary }]}> (edited)</Text>
          ) : null}
        </Text>
        <View style={styles.commentActions}>
          {commentPost?.comments_enabled !== false ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={`Reply to ${item.author.username}`}
              onPress={() => startCommentReply(item, root ?? item)}
              style={styles.commentActionButton}
            >
              <Text style={[styles.commentActionText, { color: colors.textSecondary }]}>Reply</Text>
            </TouchableOpacity>
          ) : null}
          {item.can_edit ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Edit comment"
              onPress={() => startEditingComment(item)}
              style={styles.commentActionButton}
            >
              <Text style={[styles.commentActionText, { color: colors.textSecondary }]}>Edit</Text>
            </TouchableOpacity>
          ) : String(item.author.id) !== String(user?.id) && !reportedCommentIds.has(item.id) ? (
            <AnchoredCommentReportButton colors={colors} onPress={(anchor) => reportComment(item, anchor)} />
          ) : null}
        </View>
      </View>
      <CommentLikeButton comment={item} colors={colors} onChanged={handleCommentLikeChanged} />
    </View>
  ), [colors, commentPost?.comments_enabled, focusedCommentRowRef, handleCommentLikeChanged, mentionProfiles, notificationFocusedCommentId, openCommentActions, reportedCommentIds, reportComment, scrollToFocusedComment, startCommentReply, startEditingComment, user?.id]);

  const renderRunner = useCallback(({ item }: { item: ConnectionUser }) => {
    const isFollowing = item.relationship === "FOLLOWING";
    const isRequested = item.relationship === "REQUESTED";
    const isBusy = followingIds.has(item.id);
    return (
      <View style={[styles.runnerRow, { borderBottomColor: colors.border }]}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={`Open ${item.full_name || item.username}'s runner profile`}
          onPress={() => router.push({ pathname: "/(app)/runner/[id]", params: { id: String(item.id) } })}
          style={styles.runnerIdentity}
        >
          <Avatar name={item.full_name || item.username} imageUrl={item.avatar_url || undefined} size={42} />
          <View style={styles.runnerInfo}>
            <Text style={[styles.authorName, { color: colors.text }]}>{item.full_name || item.username}</Text>
            <Text style={[styles.username, { color: colors.textSecondary }]}>@{item.username}</Text>
            {item.mutual_count ? <Text style={[styles.mutualText, { color: colors.textTertiary }]}>{item.mutual_count} mutual connections</Text> : null}
          </View>
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={isFollowing ? `Unfollow ${item.username}` : isRequested ? `Cancel follow request to ${item.username}` : `Follow ${item.username}`}
          accessibilityState={{ disabled: isBusy, busy: isBusy }}
          disabled={isBusy}
          onPress={() => void toggleRunnerFollow(item)}
          style={[styles.followButton, { backgroundColor: isFollowing || isRequested ? colors.background : colors.primary }]}
        >
          {isBusy ? <ActivityIndicator size="small" color={colors.primaryText} /> : (
            <Text style={[styles.followButtonText, { color: isFollowing || isRequested ? colors.textSecondary : colors.primaryText }]}>
              {isFollowing ? "Following" : isRequested ? "Requested" : "Follow"}
            </Text>
          )}
        </TouchableOpacity>
        <AnchoredMoreButton label={`More options for ${item.username}`} size={20} color={colors.textSecondary} style={styles.moreButton} onPress={(anchor) => openRunnerActions(item, anchor)} />
      </View>
    );
  }, [colors, followingIds, openRunnerActions, toggleRunnerFollow]);

  const renderPost = useCallback(({ item }: { item: SocialPost }) => (
    <FeedPostCard
      post={item}
      colors={colors}
      isLiking={likingPostIds.has(item.id)}
      onLike={() => void handleLike(item)}
      onComments={() => void openComments(item)}
      onDetails={(anchor) => void openWorkoutDetails(item, anchor)}
      onShare={() => void sharePost(item)}
      onMore={(anchor) => openPostActions(item, anchor)}
      onAuthorPress={() => router.push({ pathname: "/(app)/runner/[id]", params: { id: String(item.author.id) } })}
    />
  ), [colors, handleLike, likingPostIds, openComments, openPostActions, openWorkoutDetails, sharePost]);

  return (
    <SafeAreaView edges={["top", "left", "right"]} style={[styles.screen, { backgroundColor: colors.background }]}>
      <FlatList
        ref={feedListRef}
        data={posts}
        keyExtractor={(item) => String(item.id)}
        renderItem={renderPost}
        contentContainerStyle={styles.connectionsFeedContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void loadFeed(true)}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
        ListHeaderComponent={
          <View style={styles.feedHeader}>
            <Text style={[styles.feedTitle, { color: colors.text }]}>Connections</Text>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="My posts"
              onPress={() => setMyPostsVisible(true)}
              style={[styles.findButton, { backgroundColor: colors.surface, borderColor: colors.border }]}
            >
              <Feather name="file-text" size={20} color={colors.primary} />
            </TouchableOpacity>
          </View>
        }
        ListEmptyComponent={
          loading ? (
            <View style={styles.emptyState}>
              <RunningLoader size={64} label="Loading your connections..." />
            </View>
          ) : (
            <View style={styles.emptyState}>
              <Feather name={loadError ? "wifi-off" : "users"} size={34} color={colors.textTertiary} />
              <Text style={[styles.emptyTitle, { color: colors.text }]}>
                {loadError ? "Feed unavailable" : "Your feed starts here"}
              </Text>
              <Text style={[styles.emptyCopy, { color: colors.textSecondary }]}>
                {loadError || "Follow runners to see their workouts and updates."}
              </Text>
              <TouchableOpacity onPress={() => setFindRunnersVisible(true)} style={[styles.primaryButton, { backgroundColor: colors.primary }]}>
                <Text style={[styles.primaryButtonText, { color: colors.primaryText }]}>Find runners</Text>
              </TouchableOpacity>
              {loadError ? (
                <TouchableOpacity onPress={() => void loadFeed()} style={styles.retryButton}>
                  <Text style={[styles.actionLinkText, { color: colors.primary }]}>Try again</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          )
        }
        ListFooterComponent={<View style={styles.feedFooter} />}
      />

      <Modal
        visible={myPostsVisible}
        animationType="slide"
        onRequestClose={() => setMyPostsVisible(false)}
      >
        <SafeAreaView edges={["top", "left", "right"]} style={[styles.modalScreen, { backgroundColor: colors.background }]}>
          <View style={[styles.modalHeader, { borderBottomColor: colors.border }]}>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Back to Connections" onPress={() => setMyPostsVisible(false)} style={styles.modalBack}>
              <Feather name="chevron-left" size={25} color={colors.text} />
            </TouchableOpacity>
            <Text style={[styles.modalTitle, { color: colors.text }]}>My posts</Text>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Refresh my posts" onPress={() => void loadMyPosts()} style={styles.modalBack}>
              <Feather name="refresh-cw" size={17} color={colors.primary} />
            </TouchableOpacity>
          </View>
          <FlatList
            data={myPosts}
            keyExtractor={(item) => String(item.id)}
            renderItem={renderPost}
            contentContainerStyle={styles.feedContent}
            showsVerticalScrollIndicator={false}
            refreshControl={
              <RefreshControl
                refreshing={myPostsLoading}
                onRefresh={() => void loadMyPosts()}
                tintColor={colors.primary}
                colors={[colors.primary]}
              />
            }
            ListEmptyComponent={myPostsLoading ? (
              <View style={styles.emptyState}>
                <ActivityIndicator size="large" color={colors.primary} />
                <Text style={[styles.emptyCopy, { color: colors.textSecondary }]}>Loading your posts...</Text>
              </View>
            ) : (
              <View style={styles.emptyState}>
                <Feather name={myPostsError ? "wifi-off" : "file-text"} size={32} color={colors.textTertiary} />
                <Text style={[styles.emptyTitle, { color: colors.text }]}>{myPostsError ? "Posts unavailable" : "No posts yet"}</Text>
                <Text style={[styles.emptyCopy, { color: colors.textSecondary }]}>
                  {myPostsError || "Your shared workouts will appear here."}
                </Text>
                {myPostsError ? (
                  <TouchableOpacity onPress={() => void loadMyPosts()} style={styles.retryButton}>
                    <Text style={[styles.actionLinkText, { color: colors.primary }]}>Try again</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            )}
            ListFooterComponent={<View style={styles.feedFooter} />}
          />
        </SafeAreaView>
      </Modal>

      <Modal
        visible={findRunnersVisible}
        animationType="slide"
        onRequestClose={closeRunnerSearch}
      >
        <SafeAreaView edges={["top", "left", "right"]} style={[styles.modalScreen, { backgroundColor: colors.background }]}>
          <View style={[styles.modalHeader, { borderBottomColor: colors.border }]}>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Back to Connections" onPress={closeRunnerSearch} style={styles.modalBack}>
              <Feather name="chevron-left" size={25} color={colors.text} />
            </TouchableOpacity>
            <Text style={[styles.modalTitle, { color: colors.text }]}>Find runners</Text>
            <View style={styles.modalBack} />
          </View>
          <View style={[styles.searchBox, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Feather name="search" size={18} color={colors.textTertiary} />
            <TextInput
              value={searchText}
              onChangeText={(value) => {
                setSearchLoading(true);
                setSearchText(value);
              }}
              placeholder="Search by username"
              placeholderTextColor={colors.textTertiary}
              autoCapitalize="none"
              autoCorrect={false}
              style={[styles.searchInput, { color: colors.text }]}
              returnKeyType="search"
            />
            {searchText ? (
              <Pressable onPress={() => setSearchText("")} accessibilityRole="button" accessibilityLabel="Clear search">
                <Feather name="x-circle" size={18} color={colors.textTertiary} />
              </Pressable>
            ) : null}
          </View>
          <Text style={[styles.searchSectionTitle, { color: colors.textSecondary }]}>
            {searchText.trim().length >= 2 ? "SEARCH RESULTS" : "SUGGESTED RUNNERS"}
          </Text>
          {searchLoading ? <ActivityIndicator style={styles.searchLoader} color={colors.primary} /> : null}
          <FlatList
            data={visibleRunners}
            keyExtractor={(item) => String(item.id)}
            renderItem={renderRunner}
            contentContainerStyle={styles.runnerList}
            ListEmptyComponent={!searchLoading ? (
              <Text style={[styles.emptyCopy, { color: colors.textSecondary }]}>
                {searchText.trim().length < 2 ? "No suggestions right now." : "No runners found."}
              </Text>
            ) : null}
          />
        </SafeAreaView>
      </Modal>

      <OriginZoomModal
        visible={detailsPost !== null}
        transparent
        launchOrigin={detailsLaunchOrigin}
        onExitComplete={() => setDetailsLaunchOrigin(undefined)}
        onRequestClose={closeWorkoutDetails}
      >
        <SafeAreaView edges={["top", "left", "right", "bottom"]} style={[styles.modalScreen, { backgroundColor: colors.background }]}>
          <View style={[styles.modalHeader, { borderBottomColor: colors.border }]}>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close workout details" onPress={closeWorkoutDetails} style={styles.modalBack}>
              <Feather name="chevron-left" size={25} color={colors.text} />
            </TouchableOpacity>
            <Text style={[styles.modalTitle, { color: colors.text }]}>Workout details</Text>
            {workoutDetailSegments.length > 0 ? (
              <TouchableOpacity
                ref={workoutBreakdownButtonRef}
                accessibilityRole="button"
                accessibilityLabel="Open split details"
                onPress={() => launchFromView(workoutBreakdownButtonRef.current, (launchOrigin) => {
                  setWorkoutBreakdownLaunchOrigin(launchOrigin);
                  setWorkoutBreakdownVisible(true);
                })}
                style={styles.modalBack}
              >
                <Feather name="list" size={19} color={colors.primary} />
              </TouchableOpacity>
            ) : <View style={styles.modalBack} />}
          </View>
          {detailsPost ? (
            <ScrollView contentContainerStyle={styles.detailsContent} showsVerticalScrollIndicator={false}>
              <View style={[styles.detailsHero, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <View style={styles.detailsHeroTop}>
                  <View style={[styles.detailsActivityIcon, { backgroundColor: colors.background }]}>
                    <Feather name="activity" size={20} color={colors.primary} />
                  </View>
                  <View style={styles.detailsHeroCopy}>
                    <Text style={[styles.detailsActivityName, { color: colors.text }]}>
                      {detailsPost.activity.activity_type
                        ? `${detailsPost.activity.activity_type.charAt(0).toUpperCase()}${detailsPost.activity.activity_type.slice(1).toLowerCase()}`
                        : "Workout"}
                    </Text>
                    <Text style={[styles.detailsByline, { color: colors.textSecondary }]}>
                      {detailsPost.author.full_name || detailsPost.author.username} · {formatRelativeTime(detailsPost.created_at)}
                    </Text>
                  </View>
                </View>
                <Text style={[styles.detailsDistance, { color: colors.text }]}>{formatActivityDistanceFromMeters(detailsPost.activity.distance != null ? detailsPost.activity.distance : detailsPost.activity.distance_km * 1000, distanceUnit)}</Text>
                <Text style={[styles.detailsDistanceLabel, { color: colors.textSecondary }]}>Total distance</Text>
              </View>

              <Text style={[styles.detailsSectionTitle, { color: colors.textSecondary }]}>ACTIVITY SUMMARY</Text>
              <View style={styles.detailsStatsGrid}>
                <View style={[styles.detailsStatCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <Feather name="clock" size={17} color={colors.primary} />
                  <Text style={[styles.detailsStatValue, { color: colors.text }]}>{detailsLoading ? "Loading…" : formatDurationHhMmSs(detailsPost.activity.moving_time)}</Text>
                  <Text style={[styles.detailsStatLabel, { color: colors.textSecondary }]}>Moving time</Text>
                </View>
                <View style={[styles.detailsStatCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <Feather name="compass" size={17} color={colors.primary} />
                  <Text style={[styles.detailsStatValue, { color: colors.text }]}>{formatPace(detailsPost.activity.avg_pace)}</Text>
                  <Text style={[styles.detailsStatLabel, { color: colors.textSecondary }]}>Average pace</Text>
                </View>
                <View style={[styles.detailsStatCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <Feather name="trending-up" size={17} color={colors.primary} />
                  <Text style={[styles.detailsStatValue, { color: colors.text }]}>{Math.round(detailsPost.activity.elevation_gain || 0)} m</Text>
                  <Text style={[styles.detailsStatLabel, { color: colors.textSecondary }]}>Elevation gain</Text>
                </View>
                <View style={[styles.detailsStatCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <Feather name="zap" size={17} color={colors.primary} />
                  <Text style={[styles.detailsStatValue, { color: colors.text }]}>{Math.round(detailsPost.activity.calories || 0)}</Text>
                  <Text style={[styles.detailsStatLabel, { color: colors.textSecondary }]}>Calories</Text>
                </View>
                {detailsPost.activity.elapsed_time !== undefined ? (
                  <View style={[styles.detailsStatCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                    <Feather name="clock" size={17} color={colors.primary} />
                    <Text style={[styles.detailsStatValue, { color: colors.text }]}>{formatDurationHhMmSs(detailsPost.activity.elapsed_time)}</Text>
                    <Text style={[styles.detailsStatLabel, { color: colors.textSecondary }]}>Elapsed time</Text>
                  </View>
                ) : null}
                {detailsPost.activity.elevation_loss !== undefined ? (
                  <View style={[styles.detailsStatCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                    <Feather name="trending-down" size={17} color={colors.primary} />
                    <Text style={[styles.detailsStatValue, { color: colors.text }]}>{Math.round(detailsPost.activity.elevation_loss || 0)} m</Text>
                    <Text style={[styles.detailsStatLabel, { color: colors.textSecondary }]}>Elevation loss</Text>
                  </View>
                ) : null}
                {detailsPost.activity.total_steps != null ? (
                  <View style={[styles.detailsStatCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                    <Feather name="activity" size={17} color={colors.primary} />
                    <Text style={[styles.detailsStatValue, { color: colors.text }]}>{detailsPost.activity.total_steps.toLocaleString()}</Text>
                    <Text style={[styles.detailsStatLabel, { color: colors.textSecondary }]}>Steps</Text>
                  </View>
                ) : null}
              </View>

              {detailsLoading ? <ActivityIndicator color={colors.primary} /> : null}
              {detailsError ? <Text style={[styles.detailsLoadError, { color: colors.textSecondary }]}>{detailsError}</Text> : null}

              {detailsPost.caption ? (
                <View style={[styles.detailsCaptionCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <Text style={[styles.detailsSectionTitle, { color: colors.textSecondary, marginTop: 0 }]}>NOTE</Text>
                  <Text style={[styles.detailsCaption, { color: colors.text }]}>{detailsPost.caption}</Text>
                </View>
              ) : null}
            </ScrollView>
          ) : null}
        </SafeAreaView>
      </OriginZoomModal>
      <ActivitySplitsModal
        visible={workoutBreakdownVisible}
        loading={false}
        error={null}
        segments={workoutDetailSegments}
        laps={[]}
        extraSplits={[]}
        distanceUnit={distanceUnit}
        transparent
        launchOrigin={workoutBreakdownLaunchOrigin}
        onClose={() => setWorkoutBreakdownVisible(false)}
        onRetry={() => {}}
        onExitComplete={() => setWorkoutBreakdownLaunchOrigin(undefined)}
      />

      <CommentsBottomSheet
        visible={commentPost !== null || notificationOpenPending}
        initialExpanded={notificationOpenPending || notificationFocusedCommentId !== null}
        backgroundColor={colors.background}
        onClose={closeComments}
      >
        {(expandSheet, closeSheet) => (
        <SafeAreaView edges={["top", "left", "right", "bottom"]} style={[styles.modalScreen, { backgroundColor: colors.background }]}>
          <KeyboardAvoidingView
            style={styles.keyboardAvoiding}
            behavior={Platform.OS === "ios" ? "padding" : "height"}
            keyboardVerticalOffset={0}
          >
          <View style={[styles.modalHeader, { borderBottomColor: colors.border }]}>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close comments" onPress={closeSheet} style={styles.modalBack}>
              <Feather name="chevron-left" size={25} color={colors.text} />
            </TouchableOpacity>
            <Text style={[styles.modalTitle, { color: colors.text }]}>Comments</Text>
            <View style={styles.modalBack} />
          </View>
          <View ref={commentsListViewportRef} style={{ flex: 1 }}>
            {commentPost === null ? (
              <View style={styles.notificationOpening}>
                <View style={[styles.notificationPreviewCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  {notificationPreview?.title ? (
                    <Text style={[styles.notificationPreviewTitle, { color: colors.primary }]} numberOfLines={2}>
                      {notificationPreview.title}
                    </Text>
                  ) : null}
                  {notificationPreview?.author ? (
                    <Text style={[styles.notificationPreviewAuthor, { color: colors.textSecondary }]} numberOfLines={1}>
                      {notificationPreview.author}
                    </Text>
                  ) : null}
                  {notificationPreview?.post ? (
                    <Text style={[styles.notificationPreviewPost, { color: colors.textSecondary }]} numberOfLines={3}>
                      {notificationPreview.post}
                    </Text>
                  ) : null}
                  {notificationPreview?.message ? (
                    <Text style={[styles.notificationPreviewMessage, { color: colors.text }]} numberOfLines={5}>
                      {notificationPreview.message}
                    </Text>
                  ) : !notificationPreview?.post ? (
                    <Text style={[styles.notificationPreviewMessage, { color: colors.textSecondary }]}>
                      The notification preview is unavailable.
                    </Text>
                  ) : null}
                </View>
              </View>
            ) : (
              <>
            {commentsLoading && notificationFocusedCommentId === null
              ? <ActivityIndicator style={styles.searchLoader} color={colors.primary} />
              : null}
            <FlatList
              ref={commentsListRef}
              style={styles.commentsList}
              data={comments}
              keyExtractor={(item) => String(item.id)}
              onScrollToIndexFailed={({ index, averageItemLength }) => {
                commentsListRef.current?.scrollToOffset({
                  offset: averageItemLength * index,
                  animated: false,
                });
              }}
              onScroll={(event) => {
                const offset = event.nativeEvent.contentOffset.y;
                commentsScrollOffsetRef.current = offset;
                if (offset > 8) expandSheet();
              }}
              scrollEventThrottle={16}
              contentContainerStyle={styles.commentList}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
              automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
              renderItem={({ item }) => {
                const expanded = expandedCommentIds.has(item.id);
                const replies = commentReplies[item.id] ?? [];
                const replyCount = item.reply_count;
                return (
                  <View style={styles.commentThread}>
                    {renderCommentRow(item)}
                    {replyCount > 0 || expanded ? (
                      <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityState={{ expanded }}
                        onPress={() => {
                          if (expanded) {
                            setExpandedCommentIds((current) => {
                              const next = new Set(current);
                              next.delete(item.id);
                              return next;
                            });
                          } else {
                            setExpandedCommentIds((current) => new Set(current).add(item.id));
                            if (commentReplies[item.id] === undefined) void loadCommentReplies(item.id);
                          }
                        }}
                        style={styles.replyToggle}
                      >
                        <Text style={[styles.commentActionText, { color: colors.primary }]}>
                          {expanded ? "Hide replies" : `View ${replyCount} ${replyCount === 1 ? "reply" : "replies"}`}
                        </Text>
                      </TouchableOpacity>
                    ) : null}
                    {expanded ? (
                      <View>
                        {replies.map((reply) => (
                          <View key={reply.id}>{renderCommentRow(reply, item)}</View>
                        ))}
                        {loadingReplyIds.has(item.id) ? (
                          <ActivityIndicator size="small" color={colors.primary} style={styles.replyLoader} />
                        ) : null}
                        {replyErrors[item.id] ? (
                          <TouchableOpacity onPress={() => void loadCommentReplies(item.id, replyErrorCursors[item.id])} style={styles.replyToggle}>
                            <Text style={[styles.commentActionText, { color: "#E5484D" }]}>
                              {replyErrors[item.id]} Tap to retry.
                            </Text>
                          </TouchableOpacity>
                        ) : null}
                        {replyNextCursors[item.id] ? (
                          <TouchableOpacity
                            disabled={loadingReplyIds.has(item.id)}
                            onPress={() => void loadCommentReplies(item.id, replyNextCursors[item.id])}
                            style={styles.replyToggle}
                          >
                            <Text style={[styles.commentActionText, { color: colors.primary }]}>View more replies</Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                );
              }}
              ListEmptyComponent={!commentsLoading ? (
                <Text style={[styles.emptyCopy, { color: colors.textSecondary }]}>No comments yet. Start the conversation.</Text>
              ) : null}
              ListFooterComponent={commentsLoadingMore ? (
                <ActivityIndicator size="small" color={colors.primary} style={styles.replyLoader} />
              ) : commentsNextCursor ? (
                <TouchableOpacity onPress={() => void loadMoreComments()} style={styles.replyToggle}>
                  <Text style={[styles.commentActionText, { color: colors.primary }]}>Load more comments</Text>
                </TouchableOpacity>
              ) : null}
            />
              </>
            )}
          </View>
          {commentPost ? (
          <>
          {mentionQuery !== null && mentionQuery.length > 0 ? (
            <View style={[styles.mentionSuggestions, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              {mentionLoading ? <ActivityIndicator size="small" color={colors.primary} style={styles.mentionLoader} /> : mentionResults.length ? mentionResults.slice(0, 5).map((runner) => (
                <View key={runner.id} style={[styles.mentionSuggestion, { borderBottomColor: colors.border }]}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={`Insert @${runner.username} in comment`}
                    onPress={() => insertMention(runner)}
                    style={styles.mentionSuggestionIdentity}
                  >
                    <Avatar name={runner.full_name || runner.username} imageUrl={runner.avatar_url || undefined} size={30} />
                    <View style={styles.mentionSuggestionCopy}>
                      <Text style={[styles.mentionSuggestionName, { color: colors.text }]} numberOfLines={1}>{runner.full_name || runner.username}</Text>
                      <Text style={[styles.mentionSuggestionUsername, { color: colors.textSecondary }]} numberOfLines={1}>@{runner.username}</Text>
                    </View>
                  </TouchableOpacity>
                </View>
              )) : <Text style={[styles.mentionEmpty, { color: colors.textSecondary }]}>No runners found.</Text>}
            </View>
          ) : null}
          {editingComment ? (
            <View style={[styles.replyingContext, { borderTopColor: colors.border }]}>
              <Text style={[styles.replyingText, { color: colors.textSecondary }]}>Editing your comment</Text>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Cancel comment edit"
                onPress={() => {
                  setEditingComment(null);
                  setCommentText("");
                  setMentionQuery(null);
                  setMentionStart(null);
                  setMentionResults([]);
                  setCommentSelection(undefined);
                }}
              >
                <Feather name="x-circle" size={18} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
          ) : replyTarget ? (
            <View style={[styles.replyingContext, { borderTopColor: colors.border }]}>
              <Text style={[styles.replyingText, { color: colors.textSecondary }]}>Replying to @{replyTarget.username}</Text>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Cancel reply"
                onPress={() => setReplyTarget(null)}
              >
                <Feather name="x-circle" size={18} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
          ) : null}
          <View style={[styles.commentComposer, { borderTopColor: colors.border, paddingBottom: 8 }]}>
            <TextInput
              value={commentText}
              onFocus={expandSheet}
              onChangeText={handleCommentChange}
              onSelectionChange={(event) => setCommentSelection(event.nativeEvent.selection)}
              selection={commentSelection}
              placeholder={editingComment
                ? "Edit your comment..."
                : commentPost?.comments_enabled === false
                ? "Comments are turned off for this post."
                : replyTarget ? "Write a reply..." : "Write a comment..."}
              placeholderTextColor={colors.textTertiary}
              style={[styles.commentInput, { color: colors.text, backgroundColor: colors.surface, borderColor: colors.border }]}
              maxLength={2200}
              multiline
              editable={editingComment !== null || commentPost?.comments_enabled !== false}
            />
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={editingComment ? "Save comment" : replyTarget ? "Send reply" : "Send comment"}
              disabled={!commentText.trim() || sendingComment || (commentPost?.comments_enabled === false && editingComment === null)}
              onPress={() => void sendComment()}
              style={[styles.sendButton, { backgroundColor: colors.primary, opacity: !commentText.trim() || sendingComment || (commentPost?.comments_enabled === false && editingComment === null) ? 0.55 : 1 }]}
            >
              {sendingComment ? <ActivityIndicator size="small" color={colors.primaryText} /> : <Feather name={editingComment ? "check" : "send"} size={17} color={colors.primaryText} />}
            </TouchableOpacity>
          </View>
          </>
          ) : null}
          </KeyboardAvoidingView>
        </SafeAreaView>
        )}
      </CommentsBottomSheet>

      <OriginZoomModal
        visible={editingPost !== null}
        transparent
        launchOrigin={editPostLaunchOrigin}
        onExitComplete={() => setEditPostLaunchOrigin(undefined)}
        onRequestClose={() => setEditingPost(null)}
      >
        <SafeAreaView edges={["top", "left", "right", "bottom"]} style={[styles.modalScreen, { backgroundColor: colors.background }]}>
          <KeyboardAvoidingView
            style={styles.keyboardAvoiding}
            behavior={Platform.OS === "ios" ? "padding" : "height"}
            keyboardVerticalOffset={0}
          >
          <View style={[styles.modalHeader, { borderBottomColor: colors.border }]}>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Cancel editing" onPress={() => setEditingPost(null)} style={styles.modalBack}>
              <Feather name="x" size={22} color={colors.text} />
            </TouchableOpacity>
            <Text style={[styles.modalTitle, { color: colors.text }]}>Edit post</Text>
            <View style={styles.modalBack} />
          </View>
          <ScrollView
            style={styles.editPostScroll}
            contentContainerStyle={styles.editPostContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
            automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
          >
            <Text style={[styles.editPostLabel, { color: colors.text }]}>Caption</Text>
            <TextInput
              value={editCaption}
              onChangeText={setEditCaption}
              placeholder="Add a caption..."
              placeholderTextColor={colors.textTertiary}
              maxLength={2200}
              multiline
              style={[styles.editPostCaptionInput, { color: colors.text, backgroundColor: colors.surface, borderColor: colors.border }]}
            />
            <Text style={[styles.editPostLabel, { color: colors.text, marginTop: 20 }]}>Who can see this workout?</Text>
            {([
              ["PUBLIC", "Everyone"],
              ["FOLLOWERS", "Followers"],
              ["ONLY_ME", "Only me"],
            ] as const).map(([visibility, label]) => {
              const selected = editVisibility === visibility;
              return (
                <TouchableOpacity
                  key={visibility}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  onPress={() => setEditVisibility(visibility)}
                  style={[styles.editPostOption, { borderColor: selected ? colors.primary : colors.border, backgroundColor: colors.surface }]}
                >
                  <Text style={[styles.editPostOptionText, { color: colors.text }]}>{label}</Text>
                  <Feather name={selected ? "check-circle" : "circle"} size={19} color={selected ? colors.primary : colors.textTertiary} />
                </TouchableOpacity>
              );
            })}
            <Text style={[styles.editPostLabel, { color: colors.text, marginTop: 20 }]}>Post options</Text>
            <TouchableOpacity onPress={() => setEditCommentsEnabled((value) => !value)} style={[styles.editPostToggle, { borderColor: colors.border }]}>
              <View style={styles.editPostToggleCopy}>
                <Text style={[styles.editPostOptionText, { color: colors.text }]}>Allow comments</Text>
                <Text style={[styles.editPostHint, { color: colors.textSecondary }]}>Let people comment on this workout.</Text>
              </View>
              <Feather name={editCommentsEnabled ? "toggle-right" : "toggle-left"} size={25} color={editCommentsEnabled ? colors.primary : colors.textTertiary} />
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setEditHideMap((value) => !value)} style={[styles.editPostToggle, { borderColor: colors.border }]}>
              <View style={styles.editPostToggleCopy}>
                <Text style={[styles.editPostOptionText, { color: colors.text }]}>Hide route map</Text>
                <Text style={[styles.editPostHint, { color: colors.textSecondary }]}>Hide the map on this post.</Text>
              </View>
              <Feather name={editHideMap ? "toggle-right" : "toggle-left"} size={25} color={editHideMap ? colors.primary : colors.textTertiary} />
            </TouchableOpacity>
            {editPostError ? <Text style={[styles.editPostError, { color: "#E5484D" }]}>{editPostError}</Text> : null}
            <TouchableOpacity
              accessibilityRole="button"
              disabled={editPostBusy}
              onPress={() => void savePostEdits()}
              style={[styles.editPostSave, { backgroundColor: colors.primary, opacity: editPostBusy ? 0.6 : 1 }]}
            >
              {editPostBusy ? <ActivityIndicator size="small" color={colors.primaryText} /> : <Text style={[styles.editPostSaveText, { color: colors.primaryText }]}>Save changes</Text>}
            </TouchableOpacity>
          </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </OriginZoomModal>

      <OriginZoomModal
        visible={deleteConfirmationVisible}
        transparent
        launchOrigin={pendingDeletePost?.launchOrigin}
        onExitComplete={() => setPendingDeletePost(null)}
        onRequestClose={() => setDeleteConfirmationVisible(false)}
      >
        <SafeAreaView edges={["top", "bottom", "left", "right"]} style={[styles.deleteConfirmationOverlay, { backgroundColor: "rgba(0,0,0,0.58)" }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cancel delete confirmation"
            onPress={() => setDeleteConfirmationVisible(false)}
            style={StyleSheet.absoluteFill}
          />
          <View style={[styles.deleteConfirmationCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.deleteConfirmationTitle, { color: colors.text }]}>Delete post?</Text>
            <Text style={[styles.deleteConfirmationMessage, { color: colors.textSecondary }]}>
              This removes the post from Connections and My Posts. The workout will remain in your history.
            </Text>
            <TouchableOpacity
              accessibilityRole="button"
              disabled={deletePostBusy}
              onPress={() => void confirmDeleteOwnPost()}
              style={[styles.deleteConfirmationAction, { backgroundColor: "#E5484D", opacity: deletePostBusy ? 0.6 : 1 }]}
            >
              {deletePostBusy
                ? <ActivityIndicator size="small" color="#FFFFFF" />
                : <Text style={styles.deleteConfirmationActionText}>Delete post</Text>}
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityRole="button"
              disabled={deletePostBusy}
              onPress={() => setDeleteConfirmationVisible(false)}
              style={[styles.deleteConfirmationCancel, { backgroundColor: colors.background, borderColor: colors.border }]}
            >
              <Text style={[styles.deleteConfirmationCancelText, { color: colors.text }]}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </OriginZoomModal>

      <Modal
        visible={moderationTarget !== null}
        transparent
        animationType="none"
        statusBarTranslucent
        onShow={() => {
          moderationModalShownRef.current = true;
          animateModerationIn();
        }}
        onRequestClose={() => closeModeration()}
      >
        <KeyboardAvoidingView
          style={styles.moderationKeyboardAvoiding}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          keyboardVerticalOffset={0}
        >
        <Reanimated.View
          style={[styles.moderationOverlay, moderationBackdropStyle]}
        >
          <Pressable
            style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }]}
            onPress={() => closeModeration()}
            accessibilityLabel="Close options"
          />
          {moderationTarget ? (
            <Reanimated.View
              onLayout={(event) => {
                moderationPopoverBoundsRef.current = {
                  width: event.nativeEvent.layout.width,
                  height: event.nativeEvent.layout.height,
                };
                if (moderationModalShownRef.current) animateModerationIn();
              }}
              style={[
                styles.moderationPopover,
                {
                  left: moderationPopoverPosition.left,
                  top: moderationPopoverPosition.top,
                  width: moderationPopoverPosition.width,
                  maxHeight: moderationPopoverPosition.maxHeight,
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
                moderationAnimatedStyle,
              ]}
            >
              <View style={styles.moderationHeading}>
                <View style={styles.moderationHeadingText}>
                  {moderationTarget.step !== "actions" ? (
                    <Text style={[styles.moderationTitle, { color: colors.text }]}>
                      {moderationTarget.step === "report" ? `Report ${moderationTarget.kind}` : "Report sent"}
                    </Text>
                  ) : null}
                  <Text style={[styles.moderationSubtitle, { color: colors.textSecondary }]} numberOfLines={1}>
                    {moderationTarget.user.full_name || moderationTarget.user.username}
                  </Text>
                </View>
              </View>

              <ScrollView
                style={styles.moderationContentScroll}
                contentContainerStyle={styles.moderationContent}
                nestedScrollEnabled
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
                automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
                showsVerticalScrollIndicator={false}
              >
              {moderationTarget.step === "actions" ? (
                <>
                  {moderationTarget.post ? (
                    <>
                      <TouchableOpacity
                        ref={postDetailsActionRef}
                        style={styles.moderationAction}
                        onPress={() => {
                          const post = moderationTarget.post;
                          if (!post) return;
                          launchFromView(postDetailsActionRef.current, (launchOrigin) => {
                            pendingMenuTransitionRef.current = { kind: "details", post, launchOrigin };
                            closeModeration(handleModerationExitComplete);
                          });
                        }}
                      >
                        <Feather name="activity" size={17} color={colors.textSecondary} />
                        <Text style={[styles.moderationActionText, { color: colors.text }]}>Post details</Text>
                      </TouchableOpacity>
                      <View style={[styles.moderationDivider, { backgroundColor: colors.border }]} />
                    </>
                  ) : null}
                  {moderationTarget.isOwnPost ? (
                    <>
                      {moderationTarget.post ? (
                        <>
                          <TouchableOpacity
                            ref={editPostActionRef}
                            style={styles.moderationAction}
                            onPress={() => {
                              const post = moderationTarget.post;
                              if (!post) return;
                              launchFromView(editPostActionRef.current, (launchOrigin) => {
                                pendingMenuTransitionRef.current = { kind: "edit", post, launchOrigin };
                                closeModeration(handleModerationExitComplete);
                              });
                            }}
                          >
                            <Feather name="edit-2" size={17} color={colors.textSecondary} />
                            <Text style={[styles.moderationActionText, { color: colors.text }]}>Edit post</Text>
                          </TouchableOpacity>
                          <View style={[styles.moderationDivider, { backgroundColor: colors.border }]} />
                        </>
                      ) : null}
                      <TouchableOpacity
                        style={styles.moderationAction}
                        onPress={() => {
                          if (moderationTarget.post) void updateWorkoutAudience(moderationTarget.post);
                        }}
                      >
                        <Feather name="share" size={17} color={colors.textSecondary} />
                        <Text style={[styles.moderationActionText, { color: colors.text }]}>Share the workout</Text>
                      </TouchableOpacity>
                      <View style={[styles.moderationDivider, { backgroundColor: colors.border }]} />
                      <TouchableOpacity
                        ref={deletePostActionRef}
                        style={styles.moderationAction}
                        onPress={() => launchFromView(deletePostActionRef.current, (launchOrigin) => {
                          pendingMenuTransitionRef.current = {
                            kind: "delete",
                            postId: moderationTarget.targetId,
                            launchOrigin,
                          };
                          closeModeration(handleModerationExitComplete);
                        })}
                      >
                        <Feather name="trash-2" size={17} color="#E5484D" />
                        <Text style={[styles.moderationActionText, { color: "#E5484D" }]}>Delete post</Text>
                      </TouchableOpacity>
                    </>
                  ) : (
                    <>
                      {moderationTarget.kind === "runner" ? (
                        <>
                          <TouchableOpacity
                            style={styles.moderationAction}
                            onPress={() => blockRunnerFromSearch(moderationTarget.user)}
                          >
                            <Feather name="user-x" size={17} color="#E5484D" />
                            <Text style={[styles.moderationActionText, { color: "#E5484D" }]}>Block runner</Text>
                          </TouchableOpacity>
                          <View style={[styles.moderationDivider, { backgroundColor: colors.border }]} />
                        </>
                      ) : null}
                      {moderationTarget.kind === "workout" && !moderationTarget.post?.is_mine ? (
                        <>
                          <TouchableOpacity
                            style={styles.moderationAction}
                            onPress={() => {
                              const post = moderationTarget.post;
                              if (!post) return;
                              pendingMenuTransitionRef.current = { kind: "share", post };
                              closeModeration(handleModerationExitComplete);
                            }}
                          >
                            <Feather name="share" size={17} color={colors.textSecondary} />
                            <Text style={[styles.moderationActionText, { color: colors.text }]}>Share the workout</Text>
                          </TouchableOpacity>
                          <View style={[styles.moderationDivider, { backgroundColor: colors.border }]} />
                        </>
                      ) : null}
                      <TouchableOpacity
                        ref={reportPostActionRef}
                        style={styles.moderationAction}
                        onPress={() => launchFromView(reportPostActionRef.current, (launchOrigin) => {
                          setModerationError(null);
                          setModerationSuccessMessage(null);
                          pendingMenuTransitionRef.current = {
                            kind: "report",
                            target: moderationTarget,
                            launchOrigin,
                          };
                          closeModeration(handleModerationExitComplete);
                        })}
                      >
                        <Feather name="flag" size={17} color={colors.textSecondary} />
                        <Text style={[styles.moderationActionText, { color: colors.text }]}>Report {moderationTarget.kind === "runner" ? "runner" : moderationTarget.kind}</Text>
                      </TouchableOpacity>
                    </>
                  )}
                </>
              ) : moderationTarget.step === "report" ? (
                <>
                  <Text style={[styles.moderationSectionLabel, { color: colors.textSecondary }]}>Choose a reason</Text>
                  <ScrollView style={styles.moderationReasonList} nestedScrollEnabled showsVerticalScrollIndicator={false}>
                    {REPORT_REASONS.map((reason) => {
                      const selected = reportReason === reason.value;
                      return (
                        <TouchableOpacity key={reason.value} onPress={() => setReportReason(reason.value)} style={[styles.moderationReasonRow, { borderBottomColor: colors.border }]}>
                          <Text style={[styles.moderationReasonText, { color: colors.text }]}>{reason.label}</Text>
                          <Feather name={selected ? "check-circle" : "circle"} size={17} color={selected ? colors.primary : colors.textTertiary} />
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                  <TextInput
                    value={reportDetails}
                    onChangeText={setReportDetails}
                    placeholder="Add details (optional)"
                    placeholderTextColor={colors.textTertiary}
                    maxLength={1000}
                    multiline
                    style={[styles.moderationDetails, { color: colors.text, backgroundColor: colors.background, borderColor: colors.border }]}
                  />
                  {moderationError ? <Text style={[styles.moderationError, { color: "#E5484D" }]}>{moderationError}</Text> : null}
                  <TouchableOpacity disabled={!reportReason || moderationBusy} onPress={() => void submitContentReport()} style={[styles.moderationPrimary, { backgroundColor: colors.primary, opacity: !reportReason || moderationBusy ? 0.55 : 1 }]}>
                    {moderationBusy ? <ActivityIndicator size="small" color={colors.primaryText} /> : <Text style={[styles.moderationPrimaryText, { color: colors.primaryText }]}>Send report</Text>}
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  <Text style={[styles.moderationBody, { color: colors.textSecondary }]}>{moderationSuccessMessage || "Thanks. Your report was sent privately to the moderation team."}</Text>
                  <TouchableOpacity onPress={() => closeModeration()} style={[styles.moderationPrimary, { backgroundColor: colors.primary }]}>
                    <Text style={[styles.moderationPrimaryText, { color: colors.primaryText }]}>Done</Text>
                  </TouchableOpacity>
                </>
              )}
              </ScrollView>
            </Reanimated.View>
          ) : null}
        </Reanimated.View>
        </KeyboardAvoidingView>
      </Modal>
      <Modal
        visible={themedMessage !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setThemedMessage(null)}
      >
        <View style={styles.messageOverlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setThemedMessage(null)} accessibilityLabel="Dismiss message" />
          <View style={[styles.messageCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.messageTitle, { color: colors.text }]}>{themedMessage?.title}</Text>
            <Text style={[styles.messageBody, { color: colors.textSecondary }]}>{themedMessage?.message}</Text>
            <TouchableOpacity onPress={() => setThemedMessage(null)} style={[styles.messageButton, { backgroundColor: colors.primary }]}>
              <Text style={[styles.messageButtonText, { color: colors.primaryText }]}>OK</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  connectionsFeedContent: { paddingHorizontal: 4, paddingBottom: 120, flexGrow: 1 },
  feedContent: { paddingHorizontal: 16, paddingBottom: 12, flexGrow: 1 },
  feedHeader: { minHeight: 66, flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
  feedTitle: { fontSize: 28, lineHeight: 34, fontWeight: "800" },
  findButton: { width: 44, height: 44, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  authorName: { flexShrink: 1, minWidth: 0, fontSize: 13, fontWeight: "700" },
  username: { flexShrink: 1, minWidth: 0, fontSize: 10, marginTop: 1 },
  actionLinkText: { fontSize: 10, fontWeight: "500" },
  emptyState: { flex: 1, minHeight: 310, alignItems: "center", justifyContent: "center", paddingHorizontal: 24 },
  emptyTitle: { fontSize: 17, fontWeight: "700", marginTop: 14, textAlign: "center" },
  emptyCopy: { fontSize: 13, lineHeight: 19, textAlign: "center", marginTop: 8, paddingHorizontal: 12 },
  primaryButton: { minHeight: 42, borderRadius: 22, paddingHorizontal: 20, alignItems: "center", justifyContent: "center", marginTop: 18 },
  primaryButtonText: { fontSize: 14, fontWeight: "700" },
  retryButton: { padding: 12 },
  feedFooter: { height: 92 },
  modalScreen: { flex: 1 },
  keyboardAvoiding: { flex: 1 },
  modalHeader: { height: 54, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12 },
  modalBack: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  modalTitle: { fontSize: 17, fontWeight: "700" },
  editPostScroll: { flex: 1 },
  editPostContent: { padding: 16, paddingBottom: 30 },
  editPostLabel: { fontSize: 14, fontWeight: "700", marginBottom: 9 },
  editPostCaptionInput: { minHeight: 104, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, padding: 12, fontSize: 14, textAlignVertical: "top" },
  editPostOption: { minHeight: 48, borderWidth: StyleSheet.hairlineWidth, borderRadius: 11, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 7 },
  editPostOptionText: { fontSize: 13, fontWeight: "600" },
  editPostToggle: { minHeight: 58, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  editPostToggleCopy: { flex: 1 },
  editPostHint: { fontSize: 11, marginTop: 3 },
  editPostError: { fontSize: 12, lineHeight: 17, marginTop: 12 },
  editPostSave: { minHeight: 46, borderRadius: 12, alignItems: "center", justifyContent: "center", marginTop: 22 },
  editPostSaveText: { fontSize: 14, fontWeight: "700" },
  searchBox: { minHeight: 44, marginHorizontal: 16, marginTop: 14, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 8 },
  searchInput: { flex: 1, minHeight: 42, fontSize: 14 },
  searchSectionTitle: { fontSize: 10, fontWeight: "700", letterSpacing: 0.8, marginHorizontal: 18, marginTop: 20, marginBottom: 4 },
  searchLoader: { margin: 18 },
  notificationOpening: { paddingHorizontal: 16, paddingTop: 16 },
  notificationPreviewCard: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, padding: 14, gap: 6 },
  notificationPreviewTitle: { fontSize: 13, fontWeight: "700" },
  notificationPreviewAuthor: { fontSize: 12, fontWeight: "600" },
  notificationPreviewPost: { fontSize: 13, lineHeight: 18 },
  notificationPreviewMessage: { fontSize: 14, lineHeight: 20 },
  runnerList: { paddingHorizontal: 16, paddingBottom: 24 },
  runnerRow: { minHeight: 70, flexDirection: "row", alignItems: "center", gap: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  runnerIdentity: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10 },
  moreButton: { minWidth: 28, minHeight: 30, alignItems: "center", justifyContent: "center" },
  runnerInfo: { flex: 1, minWidth: 0 },
  mutualText: { fontSize: 10, marginTop: 3 },
  followButton: { minWidth: 78, minHeight: 34, borderRadius: 17, paddingHorizontal: 12, alignItems: "center", justifyContent: "center" },
  followButtonText: { fontSize: 12, fontWeight: "700" },
  commentList: { padding: 16, flexGrow: 1 },
  commentsList: { flex: 1 },
  commentThread: { width: "100%" },
  commentRow: { width: "100%", flexDirection: "row", alignItems: "flex-start", gap: 9, marginBottom: 12 },
  replyCommentRow: { width: "auto", marginLeft: 40 },
  commentBubble: { flex: 1, flexShrink: 1, minWidth: 0, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 9 },
  commentHeader: { minWidth: 0, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  commentAuthor: { flex: 1, flexShrink: 1, minWidth: 0, fontSize: 12, fontWeight: "700" },
  commentBody: { flexShrink: 1, minWidth: 0, fontSize: 13, lineHeight: 18, marginTop: 3 },
  commentBodyText: { fontSize: 13, lineHeight: 18 },
  commentActions: { flexDirection: "row", alignItems: "center", gap: 14, marginTop: 4 },
  commentActionButton: { minHeight: 24, justifyContent: "center", paddingHorizontal: 2 },
  commentActionText: { fontSize: 12, fontWeight: "600" },
  replyToggle: { alignSelf: "flex-start", marginLeft: 46, paddingVertical: 4 },
  replyLoader: { alignSelf: "flex-start", marginVertical: 8, marginLeft: 46 },
  replyingContext: { minHeight: 36, paddingHorizontal: 16, paddingTop: 8, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderTopWidth: StyleSheet.hairlineWidth },
  replyingText: { flexShrink: 1, fontSize: 12 },
  commentComposer: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingTop: 10, flexDirection: "row", alignItems: "flex-end", gap: 8 },
  mentionSuggestions: { marginHorizontal: 12, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, overflow: "hidden", maxHeight: 220 },
  mentionLoader: { padding: 14 },
  mentionSuggestion: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  mentionSuggestionIdentity: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 9 },
  mentionSuggestionCopy: { flex: 1, minWidth: 0 },
  mentionSuggestionName: { fontSize: 12, fontWeight: "700" },
  mentionSuggestionUsername: { fontSize: 10, marginTop: 2 },
  mentionEmpty: { padding: 12, fontSize: 12 },
  detailsContent: { padding: 12, paddingBottom: 24, gap: 10 },
  detailsHero: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 15, padding: 11 },
  detailsHeroTop: { flexDirection: "row", alignItems: "center", gap: 9 },
  detailsActivityIcon: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  detailsHeroCopy: { flex: 1, minWidth: 0 },
  detailsActivityName: { fontSize: 16, fontWeight: "800" },
  detailsByline: { fontSize: 11, marginTop: 3 },
  detailsDistance: { fontSize: 25, lineHeight: 30, fontWeight: "800", marginTop: 11 },
  detailsDistanceLabel: { fontSize: 11, marginTop: 2 },
  workoutMap: { marginTop: 8, borderWidth: StyleSheet.hairlineWidth, borderRadius: 13, overflow: "hidden" },
  detailsSectionTitle: { fontSize: 10, fontWeight: "800", letterSpacing: 0.9, marginTop: 4 },
  detailsStatsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  detailsStatCard: { width: "48%", minHeight: 82, borderWidth: StyleSheet.hairlineWidth, borderRadius: 13, padding: 9, justifyContent: "center" },
  detailsStatValue: { fontSize: 15, fontWeight: "800", marginTop: 6 },
  detailsStatLabel: { fontSize: 10, marginTop: 1 },
  detailsCaptionCard: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 13, padding: 11, gap: 7 },
  detailsCaption: { fontSize: 14, lineHeight: 20 },
  detailsLoadError: { fontSize: 12, lineHeight: 17 },
  moderationKeyboardAvoiding: { flex: 1 },
  moderationOverlay: { flex: 1 },
  moderationPopover: { position: "absolute", minHeight: 0, borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, padding: 6, shadowColor: "#000000", shadowOpacity: 0.2, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 18 },
  moderationContentScroll: { flexGrow: 0, flexShrink: 1, maxHeight: "100%" },
  moderationContent: { flexGrow: 0 },
  moderationHeading: { flexDirection: "row", alignItems: "center", marginBottom: 10, gap: 9 },
  moderationIcon: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  moderationHeadingText: { flex: 1 },
  moderationTitle: { fontSize: 14, fontWeight: "800" },
  moderationSubtitle: { fontSize: 11, marginTop: 2 },
  moderationAction: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 10, borderRadius: 9 },
  moderationActionText: { flex: 1, fontSize: 14, fontWeight: "600" },
  moderationDivider: { height: StyleSheet.hairlineWidth, marginHorizontal: 8, marginVertical: 4 },
  moderationSectionLabel: { fontSize: 11, fontWeight: "600", marginBottom: 4 },
  moderationReasonList: { maxHeight: 206 },
  moderationReasonRow: { minHeight: 34, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  moderationReasonText: { flex: 1, fontSize: 11 },
  moderationDetails: { minHeight: 44, maxHeight: 72, borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, paddingHorizontal: 9, paddingVertical: 7, fontSize: 11, marginTop: 8, textAlignVertical: "top" },
  moderationBody: { fontSize: 12, lineHeight: 17, marginBottom: 12 },
  moderationError: { fontSize: 11, lineHeight: 15, marginTop: -4, marginBottom: 8 },
  moderationPrimary: { minHeight: 40, borderRadius: 11, alignItems: "center", justifyContent: "center", marginTop: 9 },
  moderationPrimaryText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  moderationCancel: { minHeight: 32, alignItems: "center", justifyContent: "center" },
  moderationCancelText: { fontSize: 12, fontWeight: "600" },
  deleteConfirmationOverlay: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 24 },
  deleteConfirmationCard: { width: "100%", maxWidth: 380, borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 18, shadowColor: "#000", shadowOpacity: 0.24, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 14 },
  deleteConfirmationTitle: { fontSize: 16, fontWeight: "800" },
  deleteConfirmationMessage: { fontSize: 13, lineHeight: 19, marginTop: 8 },
  deleteConfirmationAction: { minHeight: 44, borderRadius: 11, alignItems: "center", justifyContent: "center", marginTop: 16 },
  deleteConfirmationActionText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  deleteConfirmationCancel: { minHeight: 42, borderWidth: StyleSheet.hairlineWidth, borderRadius: 11, alignItems: "center", justifyContent: "center", marginTop: 8 },
  deleteConfirmationCancelText: { fontSize: 13, fontWeight: "600" },
  messageOverlay: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, backgroundColor: "rgba(0,0,0,0.58)" },
  messageCard: { width: "100%", maxWidth: 380, borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 18, shadowColor: "#000", shadowOpacity: 0.24, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 14 },
  messageTitle: { fontSize: 16, fontWeight: "800" },
  messageBody: { fontSize: 14, lineHeight: 20, marginTop: 9 },
  messageButton: { minHeight: 40, minWidth: 72, alignSelf: "flex-end", alignItems: "center", justifyContent: "center", borderRadius: 10, paddingHorizontal: 18, marginTop: 18 },
  messageButtonText: { fontSize: 13, fontWeight: "700" },
  commentInput: { flex: 1, minHeight: 40, maxHeight: 100, borderWidth: StyleSheet.hairlineWidth, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 9, fontSize: 14 },
  sendButton: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
});
