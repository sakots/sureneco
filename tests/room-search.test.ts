import { expect, it, vi } from "vitest";
import { searchRoomPosts } from "../src/core/room-search";

const board = "https://egg.5ch.io/mj/";
const current = "1790000003";
const previous = "1790000002";
const row = (body: string) => `name<><>date<>${body}<>title\n`;
const first = row(
  `前スレ<br><a href="https://egg.5ch.net/test/read.cgi/mj/${previous}/">前のタイトル</a>`,
);

it("全角の部屋番号で現行と前スレだけを検索し、レス番号を保つ", async () => {
  const dat = vi.fn(async (id: string) =>
    id === current
      ? first + row(">>13589 / 913589 / 135890") + row("３人半荘 １３５８９")
      : row("前スレ https://egg.5ch.io/test/read.cgi/mj/1790000001/") +
        row("誰でも歓迎 13589"),
  );
  const result = await searchRoomPosts(board, current, " １３５８９ ", dat);
  expect(
    result.matches.map(({ threadId, number }) => [threadId, number]),
  ).toEqual([
    [current, 3],
    [previous, 2],
  ]);
  expect(dat.mock.calls).toEqual([[current], [previous]]);
  expect(result.previous).toBe("searched");
});

it("前スレが取得できなくても現行の結果を返す", async () => {
  const result = await searchRoomPosts(board, current, "13589", async (id) => {
    if (id === previous) throw new Error("HTTP 404");
    return first + row("13589");
  });
  expect(result.previous).toBe("unavailable");
  expect(result.matches.map(({ number }) => number)).toEqual([2]);
});

it("前スレ欄が別の板を指している場合は検索せず、該当なしを返す", async () => {
  const dat = vi.fn(async () =>
    row(`前スレ https://egg.5ch.io/test/read.cgi/other/${previous}/`),
  );
  expect(await searchRoomPosts(board, current, "13589", dat)).toEqual({
    matches: [],
    previous: "unlinked",
  });
  expect(dat.mock.calls).toEqual([[current]]);
  dat.mockClear();
  await expect(searchRoomPosts(board, current, "135890", dat)).rejects.toThrow(
    "5桁",
  );
  expect(dat).not.toHaveBeenCalled();
});
