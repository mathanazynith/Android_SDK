import { useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import React, { useCallback, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Avatar } from "../Avatar";
import ActivityRouteMap from "../ActivityRouteMap";
import { CommentsBottomSheet } from "./CommentsBottomSheet";
import { useTheme } from "../../contexts/ThemeContext";
import { Alert } from "../../src/components/ThemedAlert";
import { getBackendErrorMessage } from "../../service/api";
import {
  connectionsAPI,
  extractApiResults,
  isCommentEdited,
  socialAPI,
  type ConnectionUser,
  type SocialComment,
  type SocialPost,
} from "../../src/services/socialApi";
import { AnchoredMoreButton, formatDistance, formatDuration, formatPace, formatRelativeTime } from "./FeedPostCard";

type ThemeColors = ReturnType<typeof useTheme>["colors"];

export function CommentLikeButton({
  comment,
  colors,
  onChanged,
}: {
  comment: SocialComment;
  colors: ThemeColors;
  onChanged: (commentId: number, liked: boolean, likeCount: number) => void;
}) {
  const [loading, setLoading] = useState(false);

  const toggleLike = useCallback(async () => {
    if (loading) return;
    const previousLiked = comment.liked_by_me;
    const previousCount = comment.like_count;
    const nextLiked = !previousLiked;
    onChanged(comment.id, nextLiked, Math.max(0, previousCount + (nextLiked ? 1 : -1)));
    setLoading(true);
    try {
      const response = nextLiked
        ? await socialAPI.likeComment(comment.id)
        : await socialAPI.unlikeComment(comment.id);
      const { liked: serverLiked, like_count: serverCount } = response.data.data;
      onChanged(comment.id, serverLiked, serverCount);
    } catch (error) {
      onChanged(comment.id, previousLiked, previousCount);
      Alert.alert("Unable to update comment like", getBackendErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [comment.id, comment.like_count, comment.liked_by_me, loading, onChanged]);

  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={comment.liked_by_me ? "Unlike comment" : "Like comment"}
      accessibilityState={{ selected: comment.liked_by_me, disabled: loading }}
      disabled={loading}
      onPress={() => void toggleLike()}
      style={styles.commentLikeButton}
      hitSlop={8}
    >
      <Feather name="heart" size={18} color={comment.liked_by_me ? "#E5484D" : colors.textTertiary} />
      {comment.like_count > 0 ? (
        <Text style={[styles.commentLikeCount, { color: colors.textSecondary }]}>{comment.like_count}</Text>
      ) : null}
    </TouchableOpacity>
  );
}

export function AnchoredCommentReportButton({
  colors,
  onPress,
}: {
  colors: ThemeColors;
  onPress: (anchor: { x: number; y: number; width: number; height: number }) => void;
}) {
  const buttonRef = useRef<View>(null);

  return (
    <TouchableOpacity
      ref={buttonRef}
      accessibilityRole="button"
      accessibilityLabel="Report comment"
      onPress={() => buttonRef.current?.measureInWindow((x, y, width, height) => onPress({ x, y, width, height }))}
      style={styles.commentActionButton}
    >
      <Text style={[styles.commentActionText, { color: colors.textSecondary }]}>Report</Text>
    </TouchableOpacity>
  );
}

export function PostDetailsModal({
  post,
  colors,
  onClose,
}: {
  post: SocialPost | null;
  colors: ThemeColors;
  onClose: () => void;
}) {
  return (
    <Modal visible={post !== null} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView edges={["top", "left", "right", "bottom"]} style={[styles.modalScreen, { backgroundColor: colors.background }]}>
        <View style={[styles.modalHeader, { borderBottomColor: colors.border }]}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close workout details" onPress={onClose} style={styles.modalBack}>
            <Feather name="chevron-left" size={25} color={colors.text} />
          </TouchableOpacity>
          <Text style={[styles.modalTitle, { color: colors.text }]}>Workout details</Text>
          <View style={styles.modalBack} />
        </View>
        {post ? (
          <ScrollView contentContainerStyle={styles.detailsContent} showsVerticalScrollIndicator={false}>
            <View style={[styles.detailsHero, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <View style={styles.detailsHeroTop}>
                <View style={[styles.detailsActivityIcon, { backgroundColor: colors.background }]}>
                  <Feather name="activity" size={20} color={colors.primary} />
                </View>
                <View style={styles.detailsHeroCopy}>
                  <Text style={[styles.detailsActivityName, { color: colors.text }]}>
                    {post.activity.activity_type
                      ? `${post.activity.activity_type.charAt(0).toUpperCase()}${post.activity.activity_type.slice(1).toLowerCase()}`
                      : "Workout"}
                  </Text>
                  <Text style={[styles.detailsByline, { color: colors.textSecondary }]}>
                    {post.author.full_name || post.author.username} · {formatRelativeTime(post.created_at)}
                  </Text>
                </View>
              </View>
              <Text style={[styles.detailsDistance, { color: colors.text }]}>{formatDistance(post.activity.distance_km)}</Text>
              <Text style={[styles.detailsDistanceLabel, { color: colors.textSecondary }]}>Total distance</Text>
            </View>

            {!post.hide_map && post.activity.encoded_polyline ? (
              <View style={[styles.detailsMap, { borderColor: colors.border }]}>
                <ActivityRouteMap
                  encodedPolyline={post.activity.encoded_polyline}
                  variant="preview"
                  compactPreview
                  googleMapPreview
                />
              </View>
            ) : null}

            <Text style={[styles.detailsSectionTitle, { color: colors.textSecondary }]}>ACTIVITY SUMMARY</Text>
            <View style={styles.detailsStatsGrid}>
              <View style={[styles.detailsStatCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Feather name="clock" size={17} color={colors.primary} />
                <Text style={[styles.detailsStatValue, { color: colors.text }]}>{formatDuration(post.activity.moving_time)}</Text>
                <Text style={[styles.detailsStatLabel, { color: colors.textSecondary }]}>Moving time</Text>
              </View>
              <View style={[styles.detailsStatCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Feather name="navigation" size={17} color={colors.primary} />
                <Text style={[styles.detailsStatValue, { color: colors.text }]}>{formatPace(post.activity.avg_pace)}</Text>
                <Text style={[styles.detailsStatLabel, { color: colors.textSecondary }]}>Average pace</Text>
              </View>
              <View style={[styles.detailsStatCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Feather name="trending-up" size={17} color={colors.primary} />
                <Text style={[styles.detailsStatValue, { color: colors.text }]}>{Math.round(post.activity.elevation_gain || 0)} m</Text>
                <Text style={[styles.detailsStatLabel, { color: colors.textSecondary }]}>Elevation gain</Text>
              </View>
              <View style={[styles.detailsStatCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Feather name="zap" size={17} color={colors.primary} />
                <Text style={[styles.detailsStatValue, { color: colors.text }]}>{Math.round(post.activity.calories || 0)}</Text>
                <Text style={[styles.detailsStatLabel, { color: colors.textSecondary }]}>Calories</Text>
              </View>
            </View>

            {post.caption ? (
              <View style={[styles.detailsCaptionCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={[styles.detailsSectionTitle, { color: colors.textSecondary, marginTop: 0 }]}>NOTE</Text>
                <Text style={[styles.detailsCaption, { color: colors.text }]}>{post.caption}</Text>
              </View>
            ) : null}
          </ScrollView>
        ) : null}
      </SafeAreaView>
    </Modal>
  );
}

export function PostCommentsModal({
  post,
  comments,
  commentsNextCursor,
  loading,
  loadingMoreComments,
  sending,
  text,
  colors,
  onTextChange,
  onSend,
  onEditComment,
  onCommentEdited,
  onLikeChanged,
  onReportComment,
  onLoadMoreComments,
  onClose,
  onCommentOptions,
}: {
  post: SocialPost | null;
  comments: SocialComment[];
  commentsNextCursor: string | null;
  loading: boolean;
  loadingMoreComments: boolean;
  sending: boolean;
  text: string;
  colors: ThemeColors;
  onTextChange: (value: string) => void;
  onSend: (parentId?: number) => Promise<SocialComment | null>;
  onEditComment: (comment: SocialComment, body: string) => Promise<SocialComment | null>;
  onCommentEdited: (comment: SocialComment) => void;
  onLikeChanged: (commentId: number, liked: boolean, likeCount: number) => void;
  onReportComment: (comment: SocialComment) => void;
  onLoadMoreComments: () => void;
  onClose: () => void;
  onCommentOptions: (
    comment: SocialComment,
    anchor: { x: number; y: number; width: number; height: number },
    onDeleted: () => void,
  ) => void;
}) {
  const router = useRouter();
  const [replyTarget, setReplyTarget] = useState<{ root: SocialComment; username: string } | null>(null);
  const [editingComment, setEditingComment] = useState<SocialComment | null>(null);
  const [repliesByComment, setRepliesByComment] = useState<Record<number, SocialComment[]>>({});
  const [expandedCommentIds, setExpandedCommentIds] = useState<Set<number>>(() => new Set());
  const [replyCursors, setReplyCursors] = useState<Record<number, string | null>>({});
  const [replyErrorCursors, setReplyErrorCursors] = useState<Record<number, string | null>>({});
  const [loadingReplyIds, setLoadingReplyIds] = useState<Set<number>>(() => new Set());
  const [replyErrors, setReplyErrors] = useState<Record<number, string>>({});
  const loadingReplyIdsRef = React.useRef(new Set<number>());
  const [commentSelection, setCommentSelection] = useState<{ start: number; end: number }>();
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionStart, setMentionStart] = useState<number | null>(null);
  const [mentionResults, setMentionResults] = useState<ConnectionUser[]>([]);
  const [mentionLoading, setMentionLoading] = useState(false);
  const [mentionError, setMentionError] = useState<string | null>(null);

  React.useEffect(() => {
    setReplyTarget(null);
    setEditingComment(null);
    setRepliesByComment({});
    setExpandedCommentIds(new Set());
    setReplyCursors({});
    setReplyErrorCursors({});
    setReplyErrors({});
    setCommentSelection(undefined);
    setMentionQuery(null);
    setMentionStart(null);
    setMentionResults([]);
    setMentionError(null);
    onTextChange("");
  }, [onTextChange, post?.id]);

  React.useEffect(() => {
    if (mentionQuery === null || mentionQuery.length === 0) {
      setMentionResults([]);
      setMentionLoading(false);
      setMentionError(null);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      setMentionLoading(true);
      setMentionError(null);
      void connectionsAPI.search(mentionQuery)
        .then((response) => {
          if (active) setMentionResults(extractApiResults<ConnectionUser>(response.data));
        })
        .catch((error) => {
          if (!active) return;
          setMentionResults([]);
          setMentionError(getBackendErrorMessage(error, "Unable to search runners."));
        })
        .finally(() => {
          if (active) setMentionLoading(false);
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [mentionQuery]);

  const setComposerText = useCallback((value: string, cursor = value.length) => {
    onTextChange(value);
    setCommentSelection({ start: cursor, end: cursor });
    const match = value.slice(0, cursor).match(/(^|\s)@([A-Za-z0-9_.+-]*)$/);
    setMentionQuery(match ? match[2] : null);
    setMentionStart(match ? cursor - match[0].length + match[1].length : null);
  }, [onTextChange]);

  const handleTextChange = useCallback((value: string) => {
    setComposerText(value, commentSelection?.start ?? value.length);
  }, [commentSelection, setComposerText]);

  const handleSelectionChange = useCallback((selection: { start: number; end: number }) => {
    setCommentSelection(selection);
    const match = text.slice(0, selection.start).match(/(^|\s)@([A-Za-z0-9_.+-]*)$/);
    setMentionQuery(match ? match[2] : null);
    setMentionStart(match ? selection.start - match[0].length + match[1].length : null);
  }, [text]);

  const insertMention = useCallback((runner: ConnectionUser) => {
    if (mentionStart === null) return;
    const cursor = commentSelection?.start ?? text.length;
    const token = `@${runner.username} `;
    const nextText = `${text.slice(0, mentionStart)}${token}${text.slice(cursor)}`;
    setComposerText(nextText, mentionStart + token.length);
  }, [commentSelection, mentionStart, setComposerText, text]);

  const loadReplies = useCallback(async (commentId: number, cursor?: string | null) => {
    if (loadingReplyIdsRef.current.has(commentId)) return;
    loadingReplyIdsRef.current.add(commentId);
    setLoadingReplyIds((current) => new Set(current).add(commentId));
    try {
      const response = await socialAPI.getCommentReplies(commentId, cursor);
      const page = response.data.data;
      setRepliesByComment((current) => {
        const existing = current[commentId] ?? [];
        const merged = new Map(existing.map((reply) => [reply.id, reply]));
        for (const reply of page.results) merged.set(reply.id, reply);
        return {
          ...current,
          [commentId]: [...merged.values()].sort((a, b) => a.id - b.id),
        };
      });
      setReplyCursors((current) => ({ ...current, [commentId]: page.next_cursor ?? null }));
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
      setReplyErrors((current) => ({
        ...current,
        [commentId]: getBackendErrorMessage(error, "Unable to load replies."),
      }));
      setReplyErrorCursors((current) => ({ ...current, [commentId]: cursor ?? null }));
    } finally {
      loadingReplyIdsRef.current.delete(commentId);
      setLoadingReplyIds((current) => {
        const next = new Set(current);
        next.delete(commentId);
        return next;
      });
    }
  }, []);

  const send = useCallback(async () => {
    if (sending || !text.trim()) return;
    if (editingComment) {
      const savedComment = await onEditComment(editingComment, text.trim());
      if (!savedComment) return;
      const updatedComment = { ...savedComment, is_edited: true };
      onCommentEdited(updatedComment);
      const parentId = updatedComment.parent_id;
      if (parentId !== null) {
        setRepliesByComment((current) => ({
          ...current,
          [parentId]: (current[parentId] ?? [])
            .map((reply) => reply.id === updatedComment.id ? updatedComment : reply),
        }));
      }
      setEditingComment(null);
      setComposerText("");
      return;
    }
    const rootComment = replyTarget?.root;
    const createdComment = await onSend(rootComment?.id);
    if (rootComment && createdComment) {
      setExpandedCommentIds((current) => new Set(current).add(rootComment.id));
      if (repliesByComment[rootComment.id]) {
        setRepliesByComment((current) => ({
          ...current,
          [rootComment.id]: current[rootComment.id].some((reply) => reply.id === createdComment.id)
            ? current[rootComment.id]
            : [...current[rootComment.id], createdComment],
        }));
      } else {
        void loadReplies(rootComment.id);
      }
    }
    if (createdComment) {
      setReplyTarget(null);
      setComposerText("");
    }
  }, [editingComment, loadReplies, onCommentEdited, onEditComment, onSend, repliesByComment, replyTarget, sending, setComposerText, text]);

  const renderComment = (comment: SocialComment, root?: SocialComment) => (
    <View style={[styles.commentRow, root && styles.replyCommentRow]}>
      <Avatar name={comment.author.full_name || comment.author.username} imageUrl={comment.author.avatar_url || undefined} size={34} />
      <View style={[styles.commentBubble, { backgroundColor: colors.surface }]}>
        <View style={styles.commentHeader}>
          <Text style={[styles.commentAuthor, { color: colors.text }]}>{comment.author.full_name || comment.author.username}</Text>
          <AnchoredMoreButton
            label="Comment options"
            size={16}
            color={colors.textTertiary}
            onPress={(anchor) => onCommentOptions(comment, anchor, () => {
              const parentId = comment.parent_id;
              if (parentId === null) {
                if (replyTarget?.root.id === comment.id) setReplyTarget(null);
                setRepliesByComment((current) => {
                  const next = { ...current };
                  delete next[comment.id];
                  return next;
                });
                return;
              }
              setRepliesByComment((current) => ({
                ...current,
                [parentId]: (current[parentId] ?? []).filter((reply) => reply.id !== comment.id),
              }));
            })}
          />
        </View>
        <Text style={[styles.commentBody, { color: colors.textSecondary }]}>
          {comment.body.split(/(@[A-Za-z0-9_.+-]+)/g).map((part, index) => {
            const mention = comment.mentions?.find((entry) => part.toLowerCase() === `@${entry.username}`.toLowerCase());
            return mention ? (
              <Text
                key={`${mention.user_id}-${index}`}
                accessibilityRole="link"
                accessibilityLabel={`Open ${part.slice(1)}'s runner profile`}
                onPress={() => router.push({ pathname: "/(app)/runner/[id]", params: { id: String(mention.user_id) } })}
                style={[styles.commentBodyText, { color: colors.primary, fontWeight: "700" }]}
              >
                {part}
              </Text>
            ) : <Text key={`body-${index}`} style={styles.commentBodyText}>{part}</Text>;
          })}
          {isCommentEdited(comment) ? (
            <Text style={[styles.commentBodyText, { color: colors.textTertiary }]}> (edited)</Text>
          ) : null}
        </Text>
        <View style={styles.commentActions}>
          {post?.comments_enabled !== false ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={`Reply to ${comment.author.username}`}
              onPress={() => {
                const rootComment = root ?? comment;
                setEditingComment(null);
                setReplyTarget({ root: rootComment, username: comment.author.username });
                setComposerText(rootComment.id === comment.id ? "" : `@${comment.author.username} `);
              }}
              style={styles.commentActionButton}
            >
              <Text style={[styles.commentActionText, { color: colors.textSecondary }]}>Reply</Text>
            </TouchableOpacity>
          ) : null}
          {comment.can_edit ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Edit comment"
              onPress={() => {
                setReplyTarget(null);
                setEditingComment(comment);
                setComposerText(comment.body);
              }}
              style={styles.commentActionButton}
            >
              <Text style={[styles.commentActionText, { color: colors.textSecondary }]}>Edit</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Report comment"
              onPress={() => onReportComment(comment)}
              style={styles.commentActionButton}
            >
              <Text style={[styles.commentActionText, { color: colors.textSecondary }]}>Report</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
      <CommentLikeButton
        comment={comment}
        colors={colors}
        onChanged={(commentId, liked, likeCount) => {
          const parentId = comment.parent_id;
          if (parentId === null) {
            onLikeChanged(commentId, liked, likeCount);
            return;
          }
          setRepliesByComment((current) => ({
            ...current,
            [parentId]: (current[parentId] ?? []).map((reply) => reply.id === commentId
              ? { ...reply, liked_by_me: liked, like_count: likeCount }
              : reply),
          }));
        }}
      />
    </View>
  );

  return (
    <CommentsBottomSheet
      visible={post !== null}
      backgroundColor={colors.background}
      onClose={onClose}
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
          {loading ? <ActivityIndicator style={styles.searchLoader} color={colors.primary} /> : null}
          <FlatList
            style={styles.commentsList}
            data={comments}
            onScroll={(event) => {
              if (event.nativeEvent.contentOffset.y > 8) expandSheet();
            }}
            scrollEventThrottle={16}
            keyExtractor={(item) => String(item.id)}
            contentContainerStyle={styles.commentList}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
            automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
            renderItem={({ item }) => {
              const expanded = expandedCommentIds.has(item.id);
              const replies = repliesByComment[item.id] ?? [];
              return (
                <View style={styles.commentThread}>
                  {renderComment(item)}
                  {item.reply_count > 0 || expanded ? (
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
                          if (repliesByComment[item.id] === undefined) void loadReplies(item.id);
                        }
                      }}
                      style={styles.replyToggle}
                    >
                      <Text style={[styles.commentActionText, { color: colors.primary }]}>
                        {expanded ? "Hide replies" : `View ${item.reply_count} ${item.reply_count === 1 ? "reply" : "replies"}`}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                  {expanded ? (
                    <View>
                      {replies.map((reply) => (
                        <View key={reply.id}>{renderComment(reply, item)}</View>
                      ))}
                      {loadingReplyIds.has(item.id) ? (
                        <ActivityIndicator size="small" color={colors.primary} style={styles.replyLoader} />
                      ) : null}
                      {replyErrors[item.id] ? (
                        <TouchableOpacity onPress={() => void loadReplies(item.id, replyErrorCursors[item.id])} style={styles.replyToggle}>
                          <Text style={[styles.commentActionText, { color: "#E5484D" }]}>
                            {replyErrors[item.id]} Tap to retry.
                          </Text>
                        </TouchableOpacity>
                      ) : null}
                      {replyCursors[item.id] ? (
                        <TouchableOpacity
                          disabled={loadingReplyIds.has(item.id)}
                          onPress={() => void loadReplies(item.id, replyCursors[item.id])}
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
            ListEmptyComponent={!loading ? (
              <Text style={[styles.emptyCopy, { color: colors.textSecondary }]}>No comments yet. Start the conversation.</Text>
            ) : null}
            ListFooterComponent={loadingMoreComments ? (
              <ActivityIndicator size="small" color={colors.primary} style={styles.replyLoader} />
            ) : commentsNextCursor ? (
              <TouchableOpacity
                accessibilityRole="button"
                disabled={loadingMoreComments}
                onPress={onLoadMoreComments}
                style={styles.replyToggle}
              >
                <Text style={[styles.commentActionText, { color: colors.primary }]}>Load more comments</Text>
              </TouchableOpacity>
            ) : null}
          />
          {mentionQuery !== null && mentionQuery.length > 0 ? (
            <View style={[styles.mentionSuggestions, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              {mentionLoading ? <ActivityIndicator size="small" color={colors.primary} style={styles.mentionLoader} /> : mentionError ? (
                <Text style={[styles.mentionEmpty, { color: "#E5484D" }]}>{mentionError}</Text>
              ) : mentionResults.length ? mentionResults.slice(0, 5).map((runner) => (
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={`Insert @${runner.username} in comment`}
                  key={runner.id}
                  onPress={() => insertMention(runner)}
                  style={[styles.mentionSuggestion, { borderBottomColor: colors.border }]}
                >
                  <Avatar name={runner.full_name || runner.username} imageUrl={runner.avatar_url || undefined} size={30} />
                  <View style={styles.mentionSuggestionCopy}>
                    <Text style={[styles.mentionSuggestionName, { color: colors.text }]} numberOfLines={1}>
                      {runner.full_name || runner.username}
                    </Text>
                    <Text style={[styles.mentionSuggestionUsername, { color: colors.textSecondary }]} numberOfLines={1}>
                      @{runner.username}
                    </Text>
                  </View>
                </TouchableOpacity>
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
                  setComposerText("");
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
                onPress={() => {
                  setReplyTarget(null);
                  setComposerText("");
                }}
              >
                <Feather name="x-circle" size={18} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
          ) : null}
          <View style={[styles.commentComposer, { borderTopColor: colors.border, paddingBottom: 8 }]}>
            <TextInput
              value={text}
              onFocus={expandSheet}
              onChangeText={handleTextChange}
              onSelectionChange={(event) => handleSelectionChange(event.nativeEvent.selection)}
              selection={commentSelection}
              placeholder={editingComment
                ? "Edit your comment..."
                : post?.comments_enabled === false
                ? "Comments are turned off for this post."
                : replyTarget ? "Write a reply..." : "Write a comment..."}
              placeholderTextColor={colors.textTertiary}
              style={[styles.commentInput, { color: colors.text, backgroundColor: colors.surface, borderColor: colors.border }]}
              maxLength={2200}
              multiline
              editable={editingComment !== null || post?.comments_enabled !== false}
            />
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={editingComment ? "Save comment" : replyTarget ? "Send reply" : "Send comment"}
              disabled={!text.trim() || sending || (post?.comments_enabled === false && editingComment === null)}
              onPress={() => void send()}
              style={[styles.sendButton, { backgroundColor: colors.primary, opacity: !text.trim() || sending || (post?.comments_enabled === false && editingComment === null) ? 0.55 : 1 }]}
            >
              {sending ? <ActivityIndicator size="small" color={colors.primaryText} /> : <Feather name="send" size={17} color={colors.primaryText} />}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
      )}
    </CommentsBottomSheet>
  );
}

const styles = StyleSheet.create({
  modalScreen: { flex: 1 },
  keyboardAvoiding: { flex: 1 },
  modalHeader: { height: 54, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12 },
  modalBack: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  modalTitle: { fontSize: 17, fontWeight: "700" },
  detailsContent: { padding: 16, paddingBottom: 28, gap: 14 },
  detailsHero: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, padding: 16 },
  detailsHeroTop: { flexDirection: "row", alignItems: "center", gap: 11 },
  detailsActivityIcon: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
  detailsHeroCopy: { flex: 1, minWidth: 0 },
  detailsActivityName: { fontSize: 16, fontWeight: "800" },
  detailsByline: { fontSize: 11, marginTop: 3 },
  detailsDistance: { fontSize: 30, lineHeight: 36, fontWeight: "800", marginTop: 18 },
  detailsDistanceLabel: { fontSize: 12, marginTop: 2 },
  detailsMap: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, overflow: "hidden" },
  detailsSectionTitle: { fontSize: 10, fontWeight: "800", letterSpacing: 0.9, marginTop: 4 },
  detailsStatsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  detailsStatCard: { width: "48%", minHeight: 104, borderWidth: StyleSheet.hairlineWidth, borderRadius: 15, padding: 12, justifyContent: "center" },
  detailsStatValue: { fontSize: 17, fontWeight: "800", marginTop: 9 },
  detailsStatLabel: { fontSize: 11, marginTop: 2 },
  detailsCaptionCard: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 15, padding: 14, gap: 8 },
  detailsCaption: { fontSize: 14, lineHeight: 20 },
  searchLoader: { margin: 18 },
  commentList: { padding: 16, flexGrow: 1 },
  commentsList: { flex: 1 },
  commentThread: { width: "100%" },
  commentRow: { width: "100%", flexDirection: "row", alignItems: "flex-start", gap: 9, marginBottom: 12 },
  replyCommentRow: { width: "auto", marginLeft: 40 },
  commentBubble: { flex: 1, flexShrink: 1, minWidth: 0, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 9 },
  commentHeader: { minWidth: 0, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  commentAuthor: { flex: 1, flexShrink: 1, minWidth: 0, fontSize: 12, fontWeight: "700" },
  commentBody: { flexShrink: 1, minWidth: 0, fontSize: 13, lineHeight: 18, marginTop: 3 },
  commentActions: { flexDirection: "row", alignItems: "center", gap: 14, marginTop: 4 },
  commentActionText: { fontSize: 12, fontWeight: "600" },
  commentActionButton: { minHeight: 24, justifyContent: "center", paddingHorizontal: 2 },
  commentBodyText: { flexShrink: 1 },
  commentLikeButton: { width: 30, alignItems: "center", paddingTop: 6 },
  commentLikeCount: { fontSize: 10, lineHeight: 14, marginTop: 2 },
  replyToggle: { alignSelf: "flex-start", marginLeft: 46, paddingVertical: 4 },
  replyLoader: { alignSelf: "flex-start", marginVertical: 8, marginLeft: 46 },
  mentionSuggestions: { marginHorizontal: 12, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, overflow: "hidden", maxHeight: 220 },
  mentionLoader: { padding: 14 },
  mentionSuggestion: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  mentionSuggestionCopy: { flex: 1, minWidth: 0 },
  mentionSuggestionName: { fontSize: 12, fontWeight: "700" },
  mentionSuggestionUsername: { fontSize: 10, marginTop: 2 },
  mentionEmpty: { padding: 12, fontSize: 12 },
  replyingContext: { minHeight: 36, paddingHorizontal: 16, paddingTop: 8, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderTopWidth: StyleSheet.hairlineWidth },
  replyingText: { flexShrink: 1, fontSize: 12 },
  commentComposer: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingTop: 10, flexDirection: "row", alignItems: "flex-end", gap: 8 },
  commentInput: { flex: 1, minHeight: 40, maxHeight: 110, borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, paddingHorizontal: 13, paddingTop: 10, paddingBottom: 9, fontSize: 13, textAlignVertical: "center" },
  sendButton: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", marginBottom: 2 },
  emptyCopy: { fontSize: 13, lineHeight: 19, textAlign: "center", marginTop: 8, paddingHorizontal: 12 },
});
