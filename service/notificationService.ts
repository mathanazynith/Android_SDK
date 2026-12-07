import Constants from 'expo-constants';
import { randomUUID } from 'expo-crypto';
import { Platform } from 'react-native';
import { API_BASE_URL, notificationsAPI, type NotificationDeviceRegistration } from './api';
import { storage } from './storage';

export interface AppNotification {
  id: number | string;
  type: string;
  title: string;
  message: string;
  data: Record<string, unknown>;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
}

export interface NotificationPage {
  count: number;
  next: string | null;
  previous: string | null;
  results: AppNotification[];
}

const normalizeNotificationType = (type: unknown): string =>
  typeof type === 'string'
    ? type.trim().toUpperCase().replace(/[\s-]+/g, '_')
    : '';

const getPositiveId = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    const parsed = Number(value);
    if (Number.isSafeInteger(parsed) && parsed > 0) return parsed;
  }
  return null;
};

export const isCommentDeletedNotification = (
  data: Record<string, unknown>,
): boolean => (
  data.comment_deleted === true
  || data.commentDeleted === true
  || data.comment_deleted === 'true'
  || data.commentDeleted === 'true'
);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const getIdFromPayload = (
  data: Record<string, unknown>,
  keys: string[],
  nestedObjectKeys: string[] = [],
): number | null => {
  for (const key of keys) {
    const id = getPositiveId(data[key]);
    if (id !== null) return id;
  }

  for (const nestedObjectKey of nestedObjectKeys) {
    const record = data[nestedObjectKey];
    if (!isObject(record)) continue;
    for (const key of keys) {
      const nestedId = getPositiveId(record[key]);
      if (nestedId !== null) return nestedId;
    }
    const nestedId = getPositiveId(record.id);
    if (nestedId !== null) return nestedId;
  }
  return null;
};

const FOLLOW_NOTIFICATION_TYPES = new Set([
  'FOLLOW',
  'FOLLOWED',
  'FOLLOWER',
  'NEW_FOLLOWER',
  'STARTED_FOLLOWING',
  'STARTED_FOLLOWING_YOU',
  'USER_FOLLOWED',
  'NEW_FOLLOWER_NOTIFICATION',
  'FOLLOW_REQUEST',
  'NEW_FOLLOW_REQUEST',
  'FOLLOW_REQUEST_RECEIVED',
  'FOLLOW_REQUESTED',
  'FOLLOW_REQUEST_ACCEPTED',
  'ACCEPTED_FOLLOW_REQUEST',
  'FOLLOW_ACCEPTED',
]);

const COMMENT_NOTIFICATION_TYPES = new Set([
  'COMMENT',
  'NEW_COMMENT',
  'POST_COMMENT',
  'NEW_POST_COMMENT',
  'COMMENT_ON_POST',
  'COMMENTED_ON_POST',
  'POST_COMMENTED',
  'COMMENT_REPLIED',
]);

const LIKE_NOTIFICATION_TYPES = new Set([
  'LIKE',
  'NEW_LIKE',
  'POST_LIKE',
  'POST_LIKED',
  'NEW_POST_LIKE',
  'LIKE_ON_POST',
]);

const COMMENT_LIKE_NOTIFICATION_TYPES = new Set(['COMMENT_LIKED']);

const MENTION_NOTIFICATION_TYPES = new Set([
  'MENTION',
  'MENTIONED',
  'POST_MENTION',
  'COMMENT_MENTION',
  'COMMENT_MENTIONED',
]);

const SHARE_NOTIFICATION_TYPES = new Set(['POST_SHARED']);

const getSocialNotificationKind = (
  type: string,
  data: Record<string, unknown>,
): 'follow' | 'comment' | 'comment_like' | 'like' | 'mention' | 'share' | null => {
  if (FOLLOW_NOTIFICATION_TYPES.has(type)) return 'follow';
  if (COMMENT_NOTIFICATION_TYPES.has(type)) return 'comment';
  if (COMMENT_LIKE_NOTIFICATION_TYPES.has(type)) return 'comment_like';
  if (LIKE_NOTIFICATION_TYPES.has(type)) return 'like';
  if (MENTION_NOTIFICATION_TYPES.has(type)) return 'mention';
  if (SHARE_NOTIFICATION_TYPES.has(type)) return 'share';

  const message = [type, data.title, data.body, data.message]
    .filter((value): value is string => typeof value === 'string')
    .join(' ')
    .toLowerCase();

  if (/\baccepted your follow request\b|\bfollow request accepted\b/.test(message)) return 'follow';
  if (/\bnew follow request\b|\bsent you a follow request\b|\brequested to follow you\b/.test(message)) return 'follow';
  if (/\bstarted following you\b|\bnew follower\b|\bfollowed you\b/.test(message)) return 'follow';
  if (/\bmentioned you\b|\byou were mentioned\b|\btagged you\b/.test(message)) return 'mention';
  if (/\bcommented on\b|\bnew comment\b|\breplied to your comment\b/.test(message)) return 'comment';
  if (/\bliked your\b|\bnew like\b/.test(message)) return 'like';
  return null;
};

export interface NotificationSocialTarget {
  postId: number;
  commentId: number | null;
  parentCommentId: number | null;
  target: 'comments' | 'feed';
}

export const getNotificationSocialTarget = (
  rawType: unknown,
  data: Record<string, unknown> = {},
): NotificationSocialTarget | null => {
  if (isCommentDeletedNotification(data)) return null;

  const socialKind = getSocialNotificationKind(normalizeNotificationType(rawType), data);
  if (
    socialKind !== 'comment'
    && socialKind !== 'comment_like'
    && socialKind !== 'like'
    && socialKind !== 'mention'
    && socialKind !== 'share'
  ) {
    return null;
  }

  const postId = getIdFromPayload(data, [
    'post_id',
    'postId',
    'social_post_id',
    'socialPostId',
    'target_post_id',
    'targetPostId',
  ]);
  if (postId === null) return null;

  const commentId = getIdFromPayload(data, [
    'comment_id',
    'commentId',
    'social_comment_id',
    'socialCommentId',
    'target_comment_id',
    'targetCommentId',
  ]);
  const parentCommentId = getIdFromPayload(data, [
    'parent_id',
    'parentId',
    'parent_comment_id',
    'parentCommentId',
  ]);
  const target = socialKind === 'comment'
    || socialKind === 'comment_like'
    || (socialKind === 'mention' && commentId !== null)
    ? 'comments'
    : 'feed';

  return { postId, commentId, parentCommentId, target };
};

export const getNotificationDestination = (
  rawType: unknown,
  data: Record<string, unknown> = {},
): string | null => {
  if (isCommentDeletedNotification(data)) return null;

  const type = normalizeNotificationType(rawType);
  const socialKind = getSocialNotificationKind(type, data);

  if (socialKind === 'follow') {
    const userId = getIdFromPayload(data, [
      'user_id',
      'userId',
      'follower_id',
      'followerId',
      'follower_user_id',
      'followerUserId',
      'actor_id',
      'actorId',
      'sender_id',
      'senderId',
      'requester_id',
      'requesterId',
      'from_user_id',
      'fromUserId',
      'profile_id',
      'profileId',
    ], ['actor', 'follower', 'requester', 'sender', 'user', 'profile', 'initiator']);
    return userId === null ? null : `/(app)/runner/${userId}`;
  }

  const socialTarget = getNotificationSocialTarget(rawType, data);
  if (socialTarget) {
    const commentParam = socialTarget.commentId === null
      ? ''
      : `&notificationCommentId=${socialTarget.commentId}`;
    const parentCommentParam = socialTarget.parentCommentId === null
      ? ''
      : `&notificationParentCommentId=${socialTarget.parentCommentId}`;
    const previewTitle = typeof data.title === 'string' ? data.title.trim().slice(0, 120) : '';
    const previewMessageValue = [
      data.comment_preview,
      data.commentPreview,
      data.comment_text,
      data.commentText,
      data.message,
      data.body,
    ].find((value): value is string => typeof value === 'string' && value.trim().length > 0);
    const previewMessage = previewMessageValue?.trim().slice(0, 240) ?? '';
    const previewPostValue = [
      data.post_preview,
      data.postPreview,
      data.post_text,
      data.postText,
    ].find((value): value is string => typeof value === 'string' && value.trim().length > 0);
    const previewPost = previewPostValue?.trim().slice(0, 240) ?? '';
    const actorId = getIdFromPayload(
      data,
      ['actor_id', 'actorId', 'author_id', 'authorId'],
      ['actor', 'author', 'sender'],
    );
    const actorObject = [data.actor, data.author, data.sender].find(
      (value): value is Record<string, unknown> => typeof value === 'object' && value !== null,
    );
    const actorNameValue = [
      data.actor_name,
      data.actorName,
      data.author_name,
      data.authorName,
      actorObject?.display_name,
      actorObject?.full_name,
      actorObject?.name,
      actorObject?.username,
    ].find((value): value is string => typeof value === 'string' && value.trim().length > 0);
    const actorName = actorNameValue?.trim().slice(0, 80) ?? '';
    const previewParams = [
      previewTitle ? `&notificationPreviewTitle=${encodeURIComponent(previewTitle)}` : '',
      previewMessage ? `&notificationPreviewMessage=${encodeURIComponent(previewMessage)}` : '',
      previewPost ? `&notificationPreviewPost=${encodeURIComponent(previewPost)}` : '',
      actorId === null ? '' : `&notificationActorId=${actorId}`,
      actorName ? `&notificationActorName=${encodeURIComponent(actorName)}` : '',
    ].join('');
    return `/(app)/social?notificationPostId=${socialTarget.postId}&notificationTarget=${socialTarget.target}${commentParam}${parentCommentParam}${previewParams}`;
  }

  switch (type) {
    case 'PLAN_ENDING':
    case 'PLAN_UPDATED_BY_ADMIN':
      return '/(app)/running-plan';
    case 'WORKOUT_TODAY':
    case 'WORKOUT_TOMORROW':
    case 'BENCHMARK_WORKOUT_TODAY':
    case 'BENCHMARK_WORKOUT_TOMORROW':
      return '/(app)/calendar';
    case 'NEW_DEVICE_LOGIN':
    case 'PASSWORD_CHANGED':
      return '/(app)/dashboard';
    case 'RUN_SAVED_OTHER_DEVICE': {
      const activityId = getIdFromPayload(data, ['activity_id', 'activityId']);
      if (activityId !== null) return `/(app)/activity/${activityId}`;
      return '/(app)/activity';
    }
    case 'GENERAL':
      return '/(app)/screens/notifications';
    default:
      return null;
  }
};

let deviceIdRequest: Promise<string> | null = null;
let registeredDeviceKey: string | null = null;
const pendingRegistrations = new Map<string, Promise<void>>();

const parseNotification = (value: unknown): AppNotification => {
  if (!isObject(value)) throw new Error('Invalid notification item received.');

  const { id, type, title, message, data, is_read, read_at, created_at } = value;
  if (
    (typeof id !== 'number' && typeof id !== 'string') ||
    typeof type !== 'string' ||
    typeof title !== 'string' ||
    typeof message !== 'string' ||
    typeof is_read !== 'boolean' ||
    typeof created_at !== 'string'
  ) {
    throw new Error('Notification response does not match the documented item fields.');
  }

  return {
    id,
    type,
    title,
    message,
    data: isObject(data) ? data : {},
    is_read,
    read_at: typeof read_at === 'string' ? read_at : null,
    created_at,
  };
};

const validateNextPageUrl = (url: string): string => {
  const apiBase = new URL(`${API_BASE_URL}/`);
  const nextUrl = new URL(url, apiBase);
  if (
    nextUrl.origin !== apiBase.origin ||
    !nextUrl.pathname.startsWith(`${apiBase.pathname.replace(/\/$/, '')}/notifications/`)
  ) {
    throw new Error('The notification page link is not a trusted API URL.');
  }
  return nextUrl.toString();
};

export const getNotificationPage = async (nextUrl?: string | null): Promise<NotificationPage> => {
  const response = await notificationsAPI.list(nextUrl ? validateNextPageUrl(nextUrl) : undefined);
  const payload = response.data;
  if (!isObject(payload) || !Array.isArray(payload.results) || typeof payload.count !== 'number') {
    throw new Error('Notification list response does not match the documented paginated format.');
  }

  return {
    count: payload.count,
    next: typeof payload.next === 'string' ? payload.next : null,
    previous: typeof payload.previous === 'string' ? payload.previous : null,
    results: payload.results.map(parseNotification),
  };
};

export const getNotificationUnreadCount = async (): Promise<number> => {
  const response = await notificationsAPI.unreadCount();
  const payload = response.data;
  const count = typeof payload === 'number'
    ? payload
    : isObject(payload) && typeof payload.unread_count === 'number'
      ? payload.unread_count
      : isObject(payload) && typeof payload.count === 'number'
        ? payload.count
        : null;

  if (count === null || !Number.isInteger(count) || count < 0) {
    throw new Error('Unread count response must be a non-negative integer.');
  }
  return count;
};

export const markNotificationRead = (id: number | string): Promise<unknown> =>
  notificationsAPI.markRead(id).then((response) => response.data);

export const markAllNotificationsRead = (): Promise<unknown> =>
  notificationsAPI.markAllRead().then((response) => response.data);

const notificationDismissalKey = (userId: number): string =>
  `notification_dismissed_ids_${userId}`;

const pendingDismissalWrites = new Map<number, Promise<void>>();

export const getLocallyDismissedNotificationIds = async (userId: number): Promise<Set<string>> => {
  const storedIds = await storage.getItem(notificationDismissalKey(userId));
  if (storedIds === null) return new Set();

  let parsedIds: unknown;
  try {
    parsedIds = JSON.parse(storedIds);
  } catch (error) {
    throw new Error('Saved notification dismissals are corrupted and could not be read.', { cause: error });
  }
  if (!Array.isArray(parsedIds) || !parsedIds.every((id) => typeof id === 'string')) {
    throw new Error('Saved notification dismissals have an invalid format.');
  }
  return new Set(parsedIds);
};

export const saveLocallyDismissedNotification = async (
  userId: number,
  notificationId: number | string,
): Promise<void> => {
  const previousWrite = pendingDismissalWrites.get(userId);
  const write = (previousWrite ?? Promise.resolve()).catch(() => undefined).then(async () => {
    const dismissedIds = await getLocallyDismissedNotificationIds(userId);
    dismissedIds.add(String(notificationId));
    await storage.setItem(notificationDismissalKey(userId), JSON.stringify([...dismissedIds]));
  });
  pendingDismissalWrites.set(userId, write);
  try {
    await write;
  } finally {
    if (pendingDismissalWrites.get(userId) === write) pendingDismissalWrites.delete(userId);
  }
};

export const removeLocallyDismissedNotification = async (
  userId: number,
  notificationId: number | string,
): Promise<void> => {
  const previousWrite = pendingDismissalWrites.get(userId);
  const write = (previousWrite ?? Promise.resolve()).catch(() => undefined).then(async () => {
    const dismissedIds = await getLocallyDismissedNotificationIds(userId);
    dismissedIds.delete(String(notificationId));
    await storage.setItem(notificationDismissalKey(userId), JSON.stringify([...dismissedIds]));
  });
  pendingDismissalWrites.set(userId, write);
  try {
    await write;
  } finally {
    if (pendingDismissalWrites.get(userId) === write) pendingDismissalWrites.delete(userId);
  }
};

const getDeviceId = async (): Promise<string> => {
  if (!deviceIdRequest) {
    deviceIdRequest = (async () => {
      const storedId = await storage.getItem(storage.KEYS.NOTIFICATION_DEVICE_ID);
      if (storedId) return storedId;

      const deviceId = randomUUID();
      await storage.setItem(storage.KEYS.NOTIFICATION_DEVICE_ID, deviceId);
      return deviceId;
    })().catch((error) => {
      deviceIdRequest = null;
      throw error;
    });
  }
  return deviceIdRequest;
};

export const getNotificationDevicePayload = async (
  fcmToken: string | null,
): Promise<NotificationDeviceRegistration> => {
  if (typeof fcmToken !== 'string' || !fcmToken.trim()) {
    throw new Error('A Firebase notification token is required to sign in on Android. Enable notifications and try again.');
  }

  const appVersion = Constants.expoConfig?.version;
  if (!appVersion) {
    throw new Error('App version is unavailable for notification device registration.');
  }

  return {
    device_id: await getDeviceId(),
    platform: 'ANDROID',
    fcm_token: fcmToken,
    app_version: appVersion,
  };
};

export const registerNotificationDevice = async (userId: number, fcmToken: string): Promise<void> => {
  if (Platform.OS !== 'android' || !fcmToken) return;

  const payload = await getNotificationDevicePayload(fcmToken);
  const registrationKey = `${userId}:${payload.device_id}:${fcmToken}`;
  if (registeredDeviceKey === registrationKey) return;

  const pendingRegistration = pendingRegistrations.get(registrationKey);
  if (pendingRegistration) return pendingRegistration;

  const request = notificationsAPI.registerDevice(payload).then(() => {
    registeredDeviceKey = registrationKey;
  }).finally(() => {
    pendingRegistrations.delete(registrationKey);
  });

  pendingRegistrations.set(registrationKey, request);
  return request;
};

export const deactivateNotificationDevice = async (userId: number): Promise<void> => {
  if (Platform.OS !== 'android') return;

  const deviceId = await storage.getItem(storage.KEYS.NOTIFICATION_DEVICE_ID);
  if (!deviceId) return;

  try {
    await notificationsAPI.deactivateDevice(deviceId);
  } finally {
    if (registeredDeviceKey?.startsWith(`${userId}:${deviceId}:`)) {
      registeredDeviceKey = null;
    }
  }
};
