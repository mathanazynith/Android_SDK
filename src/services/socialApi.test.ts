import { describe, expect, it, vi } from "vitest";
import { canDeleteSocialComment, isCommentEdited, socialAPI, type SocialComment } from "./socialApi";

const apiMock = vi.hoisted(() => ({ delete: vi.fn() }));
vi.mock("../../service/api", () => ({ default: apiMock }));
vi.mock("../../service/storage", () => ({ storage: {} }));

const makeComment = (overrides: Partial<SocialComment> = {}): SocialComment => ({
  id: 1,
  post_id: 2,
  parent_id: null,
  author: {
    id: 3,
    username: "runner",
    full_name: "Runner",
    avatar_url: null,
  },
  body: "Nice run",
  like_count: 0,
  reply_count: 0,
  liked_by_me: false,
  can_delete: true,
  can_edit: true,
  created_at: "2026-12-01T10:00:00Z",
  ...overrides,
});

describe("isCommentEdited", () => {
  it("recognizes the edit marker returned or set after a successful edit", () => {
    expect(isCommentEdited(makeComment({ is_edited: true }))).toBe(true);
  });

  it("recognizes a changed update timestamp", () => {
    expect(isCommentEdited(makeComment({ updated_at: "2026-12-01T10:05:00Z" }))).toBe(true);
  });

  it("does not mark unchanged or unavailable timestamps as edited", () => {
    expect(isCommentEdited(makeComment({ updated_at: "2026-12-01T10:00:00Z" }))).toBe(false);
    expect(isCommentEdited(makeComment())).toBe(false);
  });
});

describe("canDeleteSocialComment", () => {
  it("allows the comment author or post author even if the API permission flag is false", () => {
    const comment = makeComment({ can_delete: false });
    expect(canDeleteSocialComment(comment, 3, 10)).toBe(true);
    expect(canDeleteSocialComment(comment, 10, 10)).toBe(true);
  });

  it("does not allow another user when the API permission flag is false", () => {
    expect(canDeleteSocialComment(makeComment({ can_delete: false }), 20, 10)).toBe(false);
  });

  it("respects an affirmative API permission flag", () => {
    expect(canDeleteSocialComment(makeComment(), 20, 10)).toBe(true);
  });
});

describe("socialAPI.deleteComment", () => {
  it("deletes through the comment detail API route", () => {
    socialAPI.deleteComment(42);
    expect(apiMock.delete).toHaveBeenCalledWith("/social/comments/42/");
  });
});
