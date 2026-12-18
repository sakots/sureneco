import { parseDat } from "./parser";
import { extractRoomIds, normalizeRoomId } from "./room-id";
import { boardUrl, validThreadId } from "./settings";
import type { Post } from "./types";

export interface RoomSearchResult {
  matches: { threadId: string; number: number; body: string }[];
  previous: "searched" | "unlinked" | "unavailable";
}

export function findPreviousThread(
  dat: string,
  current: string,
  threadIdFromLink: (url: string, path: string) => string | undefined,
): string | null {
  const firstBody = dat.split("\n", 1)[0].split("<>")[3] ?? "";
  const lines = firstBody.split(/<br\s*\/?\s*>/i);
  const currentId = Number(current);
  for (const [index, line] of lines.entries()) {
    if (!line.replace(/<[^>]*>/g, "").includes("前スレ")) continue;
    for (const [url, path] of `${line} ${lines[index + 1] ?? ""}`.matchAll(
      /https?:\/\/[\w.-]+\.5ch\.(?:io|net)(\/test\/read\.cgi\/[^\s<>"']+)/gi,
    )) {
      const id = threadIdFromLink(url, path);
      if (validThreadId(id) && Number(id) < currentId) return id;
    }
  }
  return null;
}

export function collectRoomPosts(
  matches: RoomSearchResult["matches"],
  posts: readonly Post[],
  threadId: string,
  room: string,
): void {
  for (let i = posts.length - 1; i >= 0; i--) {
    const { number, body } = posts[i];
    if (extractRoomIds(body).includes(room))
      matches.push({ threadId, number, body });
  }
}

export async function searchRoomPosts(
  board: string,
  current: string,
  input: unknown,
  dat: (id: string) => Promise<string>,
): Promise<RoomSearchResult> {
  const room = normalizeRoomId(
    typeof input === "string" ? input.trim() : input,
  );
  const text = await dat(current);
  const matches: RoomSearchResult["matches"] = [];
  collectRoomPosts(matches, parseDat(text), current, room);
  const path = `/test/read.cgi${new URL(boardUrl(board)).pathname}`;
  const previous = findPreviousThread(text, current, (url) => {
    const pathname = new URL(url).pathname;
    if (pathname.startsWith(path))
      return pathname.slice(path.length).split("/", 1)[0];
  });
  if (!previous) return { matches, previous: "unlinked" };
  try {
    collectRoomPosts(matches, parseDat(await dat(previous)), previous, room);
    return { matches, previous: "searched" };
  } catch {
    return { matches, previous: "unavailable" };
  }
}
