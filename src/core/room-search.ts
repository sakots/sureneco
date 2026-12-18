import { parseDat } from "./parser";
import { extractRoomIds, normalizeRoomId } from "./room-id";
import { boardUrl, validThreadId } from "./settings";

export interface RoomSearchResult {
  matches: { threadId: string; number: number; body: string }[];
  previous: "searched" | "unlinked" | "unavailable";
}

function previousThread(board: string, current: string, dat: string) {
  const firstBody = dat.split("\n", 1)[0].split("<>")[3] ?? "";
  const lines = firstBody.split(/<br\s*\/?\s*>/i);
  const path = `/test/read.cgi${new URL(boardUrl(board)).pathname}`;
  for (const [index, line] of lines.entries()) {
    if (!line.replace(/<[^>]*>/g, "").includes("前スレ")) continue;
    for (const [url] of `${line} ${lines[index + 1] ?? ""}`.matchAll(
      /https?:\/\/[\w.-]+\.5ch\.(?:io|net)\/test\/read\.cgi\/[^\s<>"']+/gi,
    )) {
      const pathname = new URL(url).pathname;
      if (!pathname.startsWith(path)) continue;
      const id = pathname.slice(path.length).split("/", 1)[0];
      if (validThreadId(id) && Number(id) < Number(current)) return id;
    }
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
  const collect = (threadId: string, raw: string) => {
    for (const { number, body } of parseDat(raw).reverse()) {
      if (extractRoomIds(body).includes(room))
        matches.push({ threadId, number, body });
    }
  };
  collect(current, text);
  const previous = previousThread(board, current, text);
  if (!previous) return { matches, previous: "unlinked" };
  try {
    collect(previous, await dat(previous));
    return { matches, previous: "searched" };
  } catch {
    return { matches, previous: "unavailable" };
  }
}
