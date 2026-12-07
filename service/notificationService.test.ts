import { describe, expect, it, vi } from 'vitest';
import { getNotificationDestination, getNotificationSocialTarget } from './notificationService';

vi.mock('expo-constants', () => ({ default: { expoConfig: { version: 'test' } } }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'test-device-id' }));
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('./api', () => ({
  API_BASE_URL: 'https://example.test/api/v1',
  notificationsAPI: {},
}));
vi.mock('./storage', () => ({
  storage: {
    KEYS: { NOTIFICATION_DEVICE_ID: 'notification-device-id' },
    getItem: vi.fn(),
    setItem: vi.fn(),
  },
}));

describe('getNotificationDestination', () => {
  it('does not route or prefetch notifications for deleted comments', async () => {
    expect(getNotificationSocialTarget('COMMENT_REPLIED', {
      post_id: 56,
      comment_id: 505,
      parent_id: 504,
      comment_deleted: true,
    })).toBeNull();
    expect(getNotificationDestination('COMMENT_REPLIED', {
      post_id: 56,
      comment_id: 505,
      parent_id: 504,
      comment_deleted: true,
    })).toBeNull();
  });

  it('extracts IDs needed to prefetch a notification thread', () => {
    expect(getNotificationSocialTarget('COMMENT_REPLIED', {
      post_id: '56',
      comment_id: '505',
      parent_id: '504',
    })).toEqual({
      postId: 56,
      commentId: 505,
      parentCommentId: 504,
      target: 'comments',
    });
  });

  it.each([
    { type: 'NEW_FOLLOWER', data: { follower_id: '42' }, destination: '/(app)/runner/42' },
    { type: 'FOLLOW_REQUEST_ACCEPTED', data: { actor: { id: 43 } }, destination: '/(app)/runner/43' },
    { type: 'NEW_FOLLOW_REQUEST', data: { requesterId: 44 }, destination: '/(app)/runner/44' },
    { type: '', data: { title: 'Sam started following you', userId: 45 }, destination: '/(app)/runner/45' },
  ])('opens the actor profile for follow notifications ($type)', ({ type, data, destination }) => {
    expect(getNotificationDestination(type, data)).toBe(destination);
  });

  it('opens the source post comments for comment notifications', () => {
    expect(getNotificationDestination('NEW_COMMENT', {
      post_id: '50',
      comment_id: 501,
    })).toBe('/(app)/social?notificationPostId=50&notificationTarget=comments&notificationCommentId=501');
  });

  it('opens the source post for like notifications', () => {
    expect(getNotificationDestination('POST_LIKED', { postId: 51 }))
      .toBe('/(app)/social?notificationPostId=51&notificationTarget=feed');
  });

  it('opens the comment thread for comment-like notifications', () => {
    expect(getNotificationDestination('COMMENT_LIKED', {
      post_id: 52,
      comment_id: 503,
    })).toBe('/(app)/social?notificationPostId=52&notificationTarget=comments&notificationCommentId=503');
  });

  it('opens shared posts in the feed', () => {
    expect(getNotificationDestination('POST_SHARED', {
      post_id: 54,
      route: 'post',
    })).toBe('/(app)/social?notificationPostId=54&notificationTarget=feed');
  });

  it.each(['COMMENT_REPLIED', 'COMMENT_MENTIONED'])(
    'routes backend %s notifications without relying on message text',
    (type) => {
      expect(getNotificationDestination(type, {
        post_id: 55,
        comment_id: 504,
      })).toBe('/(app)/social?notificationPostId=55&notificationTarget=comments&notificationCommentId=504');
    },
  );

  it('passes the parent comment ID for reply notifications', () => {
    expect(getNotificationDestination('COMMENT_REPLIED', {
      post_id: 56,
      comment_id: 505,
      parent_id: 504,
    })).toBe('/(app)/social?notificationPostId=56&notificationTarget=comments&notificationCommentId=505&notificationParentCommentId=504');
  });

  it('passes an encoded notification preview to the comments screen', () => {
    expect(getNotificationDestination('COMMENT_REPLIED', {
      post_id: 57,
      comment_id: 506,
      title: 'New reply',
      message: 'Sam replied: nice run & great pace',
      post_preview: 'A rainy long run',
      actor: { id: 8, display_name: 'Sam' },
    })).toBe(
      '/(app)/social?notificationPostId=57&notificationTarget=comments&notificationCommentId=506&notificationPreviewTitle=New%20reply&notificationPreviewMessage=Sam%20replied%3A%20nice%20run%20%26%20great%20pace&notificationPreviewPost=A%20rainy%20long%20run&notificationActorId=8&notificationActorName=Sam',
    );
  });

  it('opens the mention comment when a comment ID is provided', () => {
    expect(getNotificationDestination('MENTION', {
      post_id: 52,
      comment_id: 502,
    })).toBe('/(app)/social?notificationPostId=52&notificationTarget=comments&notificationCommentId=502');
  });

  it('opens the mentioned post when there is no comment ID', () => {
    expect(getNotificationDestination('MENTION', { post_id: 53 }))
      .toBe('/(app)/social?notificationPostId=53&notificationTarget=feed');
  });

  it('does not navigate social notifications without the required destination ID', () => {
    expect(getNotificationDestination('NEW_FOLLOWER', {})).toBeNull();
    expect(getNotificationDestination('NEW_COMMENT', { comment_id: 503 })).toBeNull();
    expect(getNotificationDestination('MENTION', { user_id: 54 })).toBeNull();
  });

  it('does not mistake a nested actor ID for a post, comment, or activity ID', () => {
    expect(getNotificationDestination('NEW_COMMENT', { actor: { id: 77 } })).toBeNull();
    expect(getNotificationDestination('NEW_COMMENT', {
      actor: { id: 77 },
      post_id: 56,
    })).toBe('/(app)/social?notificationPostId=56&notificationTarget=comments&notificationActorId=77');
    expect(getNotificationDestination('MENTION', {
      actor: { id: 77 },
      post_id: 57,
    })).toBe('/(app)/social?notificationPostId=57&notificationTarget=feed&notificationActorId=77');
    expect(getNotificationDestination('RUN_SAVED_OTHER_DEVICE', { actor: { id: 77 } }))
      .toBe('/(app)/activity');
  });

  it('keeps existing system notification destinations', () => {
    expect(getNotificationDestination('PLAN_ENDING')).toBe('/(app)/running-plan');
    expect(getNotificationDestination('RUN_SAVED_OTHER_DEVICE', { activity_id: '55' }))
      .toBe('/(app)/activity/55');
  });
});
