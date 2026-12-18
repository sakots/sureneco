import { compileDeadlinePattern, recruitmentExpiresAt } from "../../../src/core/deadline";
import { scanPosts } from "../../../src/core/detection";
import { candidates, parseDat, parseSubject } from "../../../src/core/parser";
import { extractRoomIds, normalizeRoomId } from "../../../src/core/room-id";
import { defaults, validThreadId } from "../../../src/core/settings";
import type { Post, Thread } from "../../../src/core/types";

type ErrorCode =
  | "invalid_request"
  | "invalid_subject"
  | "invalid_dat"
  | "execution_limit"
  | "execution_failed";

function failure(error: ErrorCode): string {
  return JSON.stringify({ ok: false, error });
}

function isExecutionLimit(error: unknown): boolean {
  return (
    error === null ||
    error instanceof RangeError ||
    (error instanceof Error && error.name === "InternalError")
  );
}

function nonnegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function previousThread(threadId: string, text: string): string | null {
  // QuickJS has no URL API. Accept standard 5ch read.cgi links on the fixed mj
  // board only, and never pass the linked host or path to the fetcher.
  const firstBody = text.split("\n", 1)[0].split("<>")[3] ?? "";
  const lines = firstBody.split(/<br\s*\/?\s*>/i);
  for (const [index, line] of lines.entries()) {
    if (!line.replace(/<[^>]*>/g, "").includes("前スレ")) continue;
    for (const [, path] of `${line} ${lines[index + 1] ?? ""}`.matchAll(
      /https?:\/\/[\w.-]+\.5ch\.(?:io|net)(\/[^\s<>"']+)/gi,
    )) {
      const id = /^\/test\/read\.cgi\/mj\/(\d{9,11})(?:\/[a-z0-9,-]*)?(?:[?#]|$)/.exec(path)?.[1];
      if (id && Number(id) < Number(threadId)) return id;
    }
  }
  return null;
}

function searchDat(threadId: string, text: string, room: string, findPrevious: boolean): string {
  let posts: Post[];
  try {
    posts = parseDat(text);
  } catch (error) {
    return failure(isExecutionLimit(error) ? "execution_limit" : "invalid_dat");
  }
  if (!posts.length) return failure("invalid_dat");

  const matches = [];
  for (const { number, body } of posts.reverse()) {
    if (extractRoomIds(body).includes(room)) matches.push({ threadId, number, body });
  }
  return JSON.stringify({
    ok: true,
    result: { matches, previousThreadId: findPrevious ? previousThread(threadId, text) : null },
  });
}

// Invoked once by the isolated native worker. Request values are data, not code.
export function run(json: string): string {
  try {
    const input: unknown = JSON.parse(json);
    if (!input || typeof input !== "object" || Array.isArray(input))
      return failure("invalid_request");
    const { operation, text, now, threadId, after, filter, recruitment_deadline_regex } =
      input as Record<string, unknown>;
    if (operation === "search_room_posts") {
      const { room, findPrevious } = input as Record<string, unknown>;
      if (typeof text !== "string" || !validThreadId(threadId) || typeof findPrevious !== "boolean")
        return failure("invalid_request");
      let normalized: string;
      try {
        normalized = normalizeRoomId(room);
      } catch {
        return failure("invalid_request");
      }
      return searchDat(threadId, text, normalized, findPrevious);
    }
    const suffix = recruitment_deadline_regex === undefined
      ? defaults.recruitment_deadline_regex
      : recruitment_deadline_regex;
    if (operation === "validate_deadline" || operation === "scan") {
      if (typeof suffix !== "string" || !suffix.trim() || suffix.length > 1000)
        return failure("invalid_request");
      if (operation === "validate_deadline") {
        compileDeadlinePattern(suffix);
        return JSON.stringify({ ok: true, result: [] });
      }
    }
    if (typeof text !== "string" || !nonnegativeInteger(now))
      return failure("invalid_request");

    if (operation === "list") {
      let threads: Thread[];
      try {
        threads = parseSubject(text);
      } catch (error) {
        return failure(
          isExecutionLimit(error) ? "execution_limit" : "invalid_subject",
        );
      }
      return JSON.stringify({
        ok: true,
        result: { threads: candidates(threads, defaults, now) },
      });
    }

    if (
      operation !== "scan" ||
      !validThreadId(threadId) ||
      (after !== null && !nonnegativeInteger(after)) ||
      (filter !== "regex" && filter !== "loose")
    )
      return failure("invalid_request");

    let posts: Post[];
    try {
      posts = parseDat(text);
    } catch (error) {
      return failure(
        isExecutionLimit(error) ? "execution_limit" : "invalid_dat",
      );
    }
    const lastPost = posts.length;
    if (!lastPost) return failure("invalid_dat");
    if (typeof suffix !== "string") return failure("invalid_request");
    const deadlinePattern = compileDeadlinePattern(suffix);
    const settings = {
      ...defaults,
      recruitment_filter: filter,
      recruitment_deadline_regex: suffix,
    } as const;
    if (!("previous" in input) || !Array.isArray(input.previous))
      return failure("invalid_request");
    const previous = input.previous;
    const closed: number[] = [];
    const shortened: [number, number][] = [];
    // scanPosts caps its returned history at 200 items.
    for (let offset = 0; offset < previous.length; offset += 200) {
      const { items } = scanPosts(
        threadId,
        [],
        previous.slice(offset, offset + 200),
        settings,
        now,
        posts,
      );
      const savedExpiry = new Map<number, number>();
      for (let i = offset; i < Math.min(offset + 200, previous.length); i++) {
        savedExpiry.set(previous[i].number, previous[i].expiresAt);
      }
      for (const item of items) {
        const expiresAt = recruitmentExpiresAt(item, settings, deadlinePattern);
        if (item.closed || expiresAt <= now) {
          closed.push(item.number);
        } else if (expiresAt < (savedExpiry.get(item.number) ?? expiresAt)) {
          shortened.push([item.number, expiresAt]);
        }
      }
    }
    const recruitments =
      after === null || after >= lastPost
        ? []
        : scanPosts(
            threadId,
            posts.slice(after),
            [],
            settings,
            now,
            posts,
          ).notifications.map((item) => ({
            ...item,
            expiresAt: recruitmentExpiresAt(item, settings, deadlinePattern),
          }));
    return JSON.stringify({
      ok: true,
      result: { lastPost, recruitments, closed, shortened },
    });
  } catch (error) {
    return failure(
      isExecutionLimit(error)
        ? "execution_limit"
        : error instanceof SyntaxError
          ? "invalid_request"
          : "execution_failed",
    );
  }
}
