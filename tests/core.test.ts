import { describe, expect, it } from "vitest";
import {
  defaults,
  validateSettings,
  boardUrl,
  threadUrl,
} from "../src/core/settings";
import { parseSubject, parseDat, candidates } from "../src/core/parser";
import { scanPosts, isBlocked, isRecent } from "../src/core/detection";

const now = Date.parse("2026-10-04T12:00:00+09:00");
const id = String(Math.floor(now / 1000) - 3600);
const line = (
  body: string,
  author = "abc",
  name = "名無しさん (ﾜｯﾁｮｲ abcd-1234)",
  time = "2026/10/04(日) 11:59:00.00",
) => `${name}<>sage<>${time} ID:${author}<>${body}<>タイトル`;

describe("設定", () => {
  it("整数、正規表現、板URLを検証する", () => {
    expect(defaults.update_sec).toBe(20);
    expect(validateSettings(defaults)).toEqual(defaults);
    for (const update_sec of [20, 30, 60]) {
      expect(validateSettings({ ...defaults, update_sec }).update_sec).toBe(
        update_sec,
      );
    }
    for (const change of [
      { update_sec: 19 },
      { update_sec: 20.5 },
      { elapsed_days: 0 },
      { emphasis_sec: NaN },
      { thread_title_regex: "[" },
      { yujinsen_regex: "" },
      { ng_words: "bad" },
      { url: "https://example.com/mj/" },
      { url: "https://egg.5ch.io/test/read.cgi/mj/1/" },
      { url: "https://egg.5ch.io/mj/?x=1" },
    ]) {
      expect(() => validateSettings({ ...defaults, ...change })).toThrow();
    }
    expect(boardUrl("https://egg.5ch.io/mj")).toBe("https://egg.5ch.io/mj/");
    expect(threadUrl(defaults.url, id, 12)).toBe(
      `https://egg.5ch.io/test/read.cgi/mj/${id}/12`,
    );
  });
  it("スレッド一覧の更新間隔を検証し、未設定のときだけ既定値を補う", () => {
    expect(defaults.thread_update_sec).toBe(300);
    for (const thread_update_sec of [20, 300, 600, 2147483]) {
      expect(
        validateSettings({ ...defaults, thread_update_sec }).thread_update_sec,
      ).toBe(thread_update_sec);
    }
    for (const thread_update_sec of [
      19,
      20.5,
      2147484,
      NaN,
      Infinity,
      null,
      "300",
    ]) {
      expect(() =>
        validateSettings({ ...defaults, thread_update_sec }),
      ).toThrow("thread_update_secは20以上2147483以下の整数にしてください。");
    }
    const { thread_update_sec: _interval, ...saved } = {
      ...defaults,
      update_sec: 35,
      thread_title_regex: "ユーザー設定",
      ng_ids: ["saved-id"],
    };
    expect(validateSettings(saved)).toEqual({
      ...saved,
      thread_update_sec: 300,
    });
    expect(
      validateSettings({ ...saved, thread_update_sec: undefined }),
    ).toEqual({ ...saved, thread_update_sec: 300 });
  });
});

describe("5ch解析", () => {
  it("タイトル内の括弧とHTMLエンティティを保持する", () => {
    const threads = parseSubject(
      `${id}.dat<>【雀魂】じゃんたま (三麻) &amp; 四麻 (123)\nwrong\n`,
    );
    expect(threads).toEqual([
      {
        id,
        title: "【雀魂】じゃんたま (三麻) & 四麻",
        count: 123,
        createdAt: Number(id) * 1000,
      },
    ]);
    expect(candidates(threads, defaults, now)).toHaveLength(1);
    expect(
      candidates(threads, { ...defaults, ng_thread_title_regex: "三麻" }, now),
    ).toHaveLength(0);
    expect(candidates(threads, defaults, now + 15 * 86400000)).toHaveLength(0);
    expect(() => parseSubject("<html>challenge</html>")).toThrow();
  });
  it("DATからID・ワッチョイ・日本時間とテキストを読む", () => {
    const [post] = parseDat(
      line('友人戦<br><a href="evil">&gt;&gt;12</a> &#x1f431;'),
    );
    expect(post).toMatchObject({
      number: 1,
      id: "abc",
      watchoi: "ﾜｯﾁｮｲ abcd-1234",
      body: "友人戦\n>>12 🐱",
      postedAt: now - 60000,
    });
    expect(() => parseDat("<html>blocked</html>")).toThrow();
    expect(() => parseDat(`${line("valid")}\nbroken`)).toThrow();
  });
});

describe("募集の判定", () => {
  it("初期値で四東・四南・三東・三南と5桁の番号を含む募集を検出する", () => {
    for (const mode of ["四東", "四南", "三東", "三南"]) {
      for (const body of [
        `${mode} 12345`,
        `${mode}\n部屋番号：０１２３４`,
        `01234\n${mode} お待ちしています`,
      ]) {
        expect(
          scanPosts(
            id,
            parseDat(line(body.replaceAll("\n", "<br>"))),
            [],
            defaults,
            now,
          ).notifications,
          body,
        ).toHaveLength(1);
      }
      for (const body of [
        mode,
        `${mode} 1234`,
        `${mode} 123456`,
        `${mode} ６12345`,
        `${mode} 12345６`,
      ]) {
        expect(
          scanPosts(
            id,
            parseDat(line(body.replaceAll("\n", "<br>"))),
            [],
            defaults,
            now,
          ).items,
          body,
        ).toHaveLength(0);
      }
    }
    expect(
      scanPosts(id, parseDat(line("12345 東風")), [], defaults, now).items,
    ).toHaveLength(0);
    expect(
      scanPosts(id, parseDat(line("四東 12345 〆")), [], defaults, now)
        .notifications,
    ).toHaveLength(0);
  });
  it("本文は部分一致、IDとワッチョイは完全一致でNGにする", () => {
    const [post] = parseDat(line("友人戦 荒らし"));
    expect(isBlocked(post, { ...defaults, ng_words: ["荒らし"] })).toBe(true);
    expect(isBlocked(post, { ...defaults, ng_ids: ["abc"] })).toBe(true);
    expect(isBlocked(post, { ...defaults, ng_ids: ["ab"] })).toBe(false);
    expect(
      isBlocked(post, { ...defaults, ng_watchois: ["ﾜｯﾁｮｲ abcd-1234"] }),
    ).toBe(true);
  });
  it("古い募集を通知せず、新規募集と締めを区別する", () => {
    const posts = parseDat(
      [
        line("友人戦 12345"),
        line("友人戦 23456", "xyz"),
        line("&gt;&gt;1 〆", "other"),
      ].join("\n"),
    );
    const result = scanPosts(id, posts, [], defaults, now);
    expect(result.items.map((x) => x.closed)).toEqual([true, false]);
    expect(result.notifications.map((x) => x.number)).toEqual([2]);
    expect(
      scanPosts(
        id,
        parseDat(
          line("友人戦 12345", "old", undefined, "2026/10/04(日) 10:00:00.00"),
        ),
        [],
        defaults,
        now,
      ).notifications,
    ).toHaveLength(0);
  });
  it("参照なしの締めは同じ投稿者の募集だけに適用する", () => {
    const posts = parseDat(
      [
        line("友人戦 12345", "abc", "名無し"),
        line("友人戦 23456", "xyz", "名無し"),
        line("〆", "abc", "名無し"),
      ].join("\n"),
    );
    expect(
      scanPosts(id, posts, [], defaults, now).items.map((x) => x.closed),
    ).toEqual([true, false]);
  });
});

describe("ルームIDが必須の募集判定", () => {
  it("募集語句だけ、6桁の番号、5桁のレス参照番号は募集にしない", () => {
    for (const body of [
      "友人戦",
      "友人部屋 あと2人",
      "友人戦 123456",
      "友人戦 >>12345",
    ]) {
      expect(
        scanPosts(id, parseDat(line(body)), [], defaults, now).items,
        body,
      ).toHaveLength(0);
    }
  });
  it("過去レスへの参照と連鎖からIDを取得し、返信も募集にする", () => {
    const posts = parseDat(
      [
        line("四南 ０１２３４"),
        line("&gt;&gt;1 あと2人"),
        line("&gt;&gt;2 お待ちしています"),
      ].join("\n"),
    );
    const result = scanPosts(id, posts.slice(1), [], defaults, now, posts);
    expect(result.items.map((x) => x.roomIds)).toEqual([["01234"], ["01234"]]);
    expect(result.notifications.map((x) => x.number)).toEqual([2, 3]);
  });
  it("複数参照を重複なく解決し、本文にIDがあれば本文を優先する", () => {
    const posts = parseDat(
      [
        line("友人戦 12345"),
        line("友人戦 ５６７８９"),
        line("三東 &gt;&gt;1 &gt;&gt;2 &gt;&gt;1"),
        line("友人戦 01234 &gt;&gt;1"),
      ].join("\n"),
    );
    expect(
      scanPosts(id, posts.slice(2), [], defaults, now, posts).items.map(
        (x) => x.roomIds,
      ),
    ).toEqual([["12345", "56789"], ["01234"]]);
  });
  it("自己・未来・存在しない参照とNG参照先は募集にしない", () => {
    const posts = parseDat(
      [
        line("友人戦 &gt;&gt;1 &gt;&gt;2 &gt;&gt;99"),
        line("友人戦 12345"),
        line("友人戦 &gt;&gt;2"),
      ].join("\n"),
    );
    expect(
      scanPosts(id, [posts[0]], [], defaults, now, posts).items,
    ).toHaveLength(0);
    expect(
      scanPosts(
        id,
        [posts[2]],
        [],
        { ...defaults, ng_words: ["12345"] },
        now,
        posts,
      ).items,
    ).toHaveLength(0);
  });
});

describe("友人戦の戦を省略した募集", () => {
  it.each(["友人 13589", "友人戦 13589", "友人部屋 13589"])(
    "初期フィルタで通知する: %s",
    (body) => {
      const result = scanPosts(id, parseDat(line(body)), [], defaults, now);
      expect(result.notifications.map((item) => item.roomIds)).toEqual([
        ["13589"],
      ]);
    },
  );
  it("戦を省略してもルームIDのない投稿は通知しない", () => {
    const result = scanPosts(
      id,
      parseDat(line("友人 やりませんか")),
      [],
      defaults,
      now,
    );
    expect(result.notifications).toEqual([]);
  });
});

describe("緩めの募集フィルタ", () => {
  const loose = { ...defaults, recruitment_filter: "loose" as const };
  it.each([
    "3 人 東 13589",
    "13589 南 四",
    "三<br>東<br>１３５８９",
    "４人 13589 南",
    "３ 13589 東",
  ])("語句や並びに依存せず募集を検出する: %s", (body) => {
    const posts = parseDat(line(body));
    expect(
      scanPosts(id, posts, [], loose, now).notifications.map(
        (item) => item.roomIds,
      ),
    ).toEqual([["13589"]]);
  });
  it.each([
    "三麻半荘友人戦募集にゃ<br><br>24328",
    "四麻半荘 24328",
    "3人半荘 24328",
    "４人半荘 ２４３２８",
    "三麻半莊<br>24328",
    "24328<br>半荘<br>四",
  ])("東・南のない半荘募集も通知する: %s", (body) => {
    expect(
      scanPosts(id, parseDat(line(body)), [], loose, now).notifications.map(
        (item) => item.roomIds,
      ),
    ).toEqual([["24328"]]);
  });
  it.each([
    "3 東",
    "東 13589",
    "3 13589",
    "13人 東 13589",
    "5人 東 13589",
    "3 東 135890",
    "3 東 >>13589",
    "3 東 13589 〆",
    "半荘 24328",
    "三麻半荘",
    "五麻半荘 24328",
    "13人半荘 24328",
    "１４人半莊 24328",
    "三麻半荘 243280",
    "三麻半荘 >>24328",
    "三麻半荘 24328 満員",
  ])("条件不足・数字の部分一致・締めは通知しない: %s", (body) => {
    expect(
      scanPosts(id, parseDat(line(body)), [], loose, now).notifications,
    ).toEqual([]);
  });
  it("通常と緩めを切り替えても通常の独自正規表現を保持する", () => {
    const settings = { ...loose, yujinsen_regex: "独自条件" };
    const posts = parseDat(line("3 人 東 13589"));
    expect(
      scanPosts(id, posts, [], settings, now).notifications.map(
        (item) => item.roomIds,
      ),
    ).toEqual([["13589"]]);
    expect(
      scanPosts(
        id,
        posts,
        [],
        { ...settings, recruitment_filter: "regex" },
        now,
      ).notifications,
    ).toEqual([]);
    expect(validateSettings(settings).yujinsen_regex).toBe("独自条件");
  });
  it("緩めでもNG・期限・通知許可を適用する", () => {
    const posts = parseDat(line("3 東 13589"));
    for (const changes of [
      { ng_words: ["13589"] },
      { ng_ids: ["abc"] },
      { allowed_watchois: ["not-matching"] },
    ]) {
      expect(
        scanPosts(id, posts, [], { ...loose, ...changes }, now).notifications,
      ).toEqual([]);
    }
    expect(
      scanPosts(id, posts, [], loose, now + (loose.emphasis_sec + 1) * 1000)
        .notifications,
    ).toEqual([]);
  });
  it("未設定は通常に補完し、不正な切替値は拒否する", () => {
    const { recruitment_filter: _mode, ...saved } = loose;
    expect(validateSettings(saved).recruitment_filter).toBe("regex");
    for (const recruitment_filter of ["invalid", "", null, true]) {
      expect(() =>
        validateSettings({ ...defaults, recruitment_filter }),
      ).toThrow();
    }
  });
});

describe("数字表記の対局形式", () => {
  it.each([
    "3人半荘　13589<br>誰でも歓迎にゃ",
    "３人半荘 13589",
    "4人半荘 13589",
    "４人半莊　１３５８９",
  ])("初期フィルタで数字の人半荘募集を通知する: %s", (body) => {
    const posts = parseDat(
      line(
        body,
        "IjhfjCnR0",
        "焼き鳥名無しさん(ﾜｯﾁｮｲ cbaf-kvEO 1/3)",
        "2026/11/12(木) 21:37:54.23",
      ),
    );
    const result = scanPosts(
      id,
      posts,
      [],
      defaults,
      Date.parse("2026-11-12T21:38:00+09:00"),
    );
    expect(result.items.map((item) => item.roomIds)).toEqual([["13589"]]);
    expect(result.notifications.map((item) => item.roomIds)).toEqual([
      ["13589"],
    ]);
  });
  it.each(["三人半荘　29400", "三人半荘 29400", "三人半荘<br>29400"])(
    "初期フィルタで三人半荘の募集を通知する: %s",
    (body) => {
      const result = scanPosts(id, parseDat(line(body)), [], defaults, now);
      expect(result.items.map((item) => item.roomIds)).toEqual([["29400"]]);
      expect(result.notifications.map((item) => item.roomIds)).toEqual([
        ["29400"],
      ]);
    },
  );
  it.each([
    "四人半莊　29400",
    "四人半莊 29400",
    "四人半莊<br>29400",
    "四人半荘　29400",
  ])("初期フィルタで四人半荘の募集を通知する: %s", (body) => {
    const result = scanPosts(id, parseDat(line(body)), [], defaults, now);
    expect(result.items.map((item) => item.roomIds)).toEqual([["29400"]]);
    expect(result.notifications.map((item) => item.roomIds)).toEqual([
      ["29400"],
    ]);
  });
  it("3・4とローマ数字の東・南を初期フィルタで検出する", () => {
    for (const prefix of [
      "3",
      "4",
      "３",
      "４",
      "III",
      "IV",
      "iii",
      "iv",
      "Ⅲ",
      "Ⅳ",
      "ⅲ",
      "ⅳ",
    ]) {
      for (const wind of ["東", "南"]) {
        const body = `${prefix}${wind} 01234`;
        expect(
          scanPosts(id, parseDat(line(body)), [], defaults, now).notifications,
          body,
        ).toHaveLength(1);
      }
    }
  });
  it("別の数値やIDのないレスを募集扱いしない", () => {
    for (const body of [
      "13東 12345",
      "１４南 12345",
      "VIII東 12345",
      "XIV南 12345",
      "2東 12345",
      "V南 12345",
      "3東",
      "IV南 123456",
      "三人半荘",
      "三人半荘 294000",
      "四人半莊",
      "四人半莊 294000",
      "13人半荘 13589",
      "１４人半荘 13589",
      "5人半荘 13589",
      "3人半荘",
      "3人半荘 135890",
    ]) {
      expect(
        scanPosts(id, parseDat(line(body)), [], defaults, now).items,
        body,
      ).toHaveLength(0);
    }
  });
});

describe("終了した募集への返信", () => {
  it("期限切れの参照先を、連鎖やIDの再掲で復活させない", () => {
    for (const body of ["&gt;&gt;1 あと1人", "友人戦 12345 &gt;&gt;1"]) {
      const posts = parseDat(
        [
          line("友人戦 12345", "host", undefined, "2026/10/04(日) 10:00:00.00"),
          line(body, "reply"),
          line("&gt;&gt;2 あと1人", "other"),
        ].join("\n"),
      );
      const result = scanPosts(id, posts.slice(1), [], defaults, now, posts);
      expect(result.items).toHaveLength(0);
      expect(result.notifications).toHaveLength(0);
    }
  });
  it("全レスから締めを判定し、過去・同一取得内の締めへの返信を抑止する", () => {
    for (const closing of ["&gt;&gt;1 〆", "〆"]) {
      for (const body of ["&gt;&gt;1 あと1人", "友人戦 12345 &gt;&gt;1"]) {
        const posts = parseDat(
          [
            line("友人戦 12345", "host", "名無し"),
            line(closing, "host", "名無し"),
            line(body, "reply", "名無し"),
            line("&gt;&gt;3 あと1人", "other", "名無し"),
          ].join("\n"),
        );
        expect(
          scanPosts(id, posts.slice(2), [], defaults, now, posts).notifications,
        ).toHaveLength(0);
        expect(
          scanPosts(id, posts, [], defaults, now).notifications,
        ).toHaveLength(0);
      }
    }
  });
  it("返信の後の締めも通知に反映し、別の新規募集は通知する", () => {
    const posts = parseDat(
      [
        line("友人戦 12345", "host", "名無し"),
        line("&gt;&gt;1 あと1人", "reply", "名無し"),
        line("&gt;&gt;1 〆", "host", "名無し"),
        line("友人戦 56789", "host", "名無し"),
        line("&gt;&gt;4 あと1人", "reply", "名無し"),
      ].join("\n"),
    );
    expect(
      scanPosts(id, posts, [], defaults, now).notifications.map(
        (x) => x.number,
      ),
    ).toEqual([4, 5]);
  });
  it("保存済み履歴の締め状態と期限の境界を反映する", () => {
    const posts = parseDat(
      [line("友人戦 12345"), line("&gt;&gt;1 あと1人")].join("\n"),
    );
    const previous = scanPosts(id, [posts[0]], [], defaults, now).items;
    previous[0].closed = true;
    expect(
      scanPosts(id, [posts[1]], previous, defaults, now, posts).notifications,
    ).toHaveLength(0);
    const boundary = posts[0].postedAt + defaults.emphasis_sec * 1000;
    posts[1].postedAt = boundary;
    expect(
      scanPosts(id, [posts[1]], [], defaults, boundary, posts).notifications,
    ).toHaveLength(1);
    expect(
      scanPosts(id, [posts[1]], [], defaults, boundary + 1, posts)
        .notifications,
    ).toHaveLength(0);
  });
});

describe("取得済み返信の状態", () => {
  const source = parseDat(
    [
      line(
        "友人戦 12345",
        "host",
        "名無し (ﾜｯﾁｮｲ host)",
        "2026/10/04(日) 11:51:00",
      ),
      line("友人戦 23456", "other", "名無し", "2026/10/04(日) 11:55:00"),
      line("&gt;&gt;1 あと1人", "reply", "名無し"),
      line("&gt;&gt;3 あと1人", "chain", "名無し"),
      line("友人戦 34567 &gt;&gt;1", "direct", "名無し"),
      line("&gt;&gt;2 &gt;&gt;1 あと1人", "multiple", "名無し"),
    ].join("\n"),
  );

  it("返信・連鎖・複数参照・ID再掲も最も古い参照先の期限で失効し、投稿時刻は保持する", () => {
    const initial = scanPosts(id, source, [], defaults, now);
    const boundary = source[0].postedAt + defaults.emphasis_sec * 1000;
    expect(
      initial.items.every((item) => isRecent(item, defaults, boundary)),
    ).toBe(true);
    expect(
      initial.items
        .filter((item) => isRecent(item, defaults, boundary + 1))
        .map((item) => item.number),
    ).toEqual([2]);
    const updated = scanPosts(
      id,
      [],
      initial.items,
      defaults,
      boundary + 1,
      source,
    );
    expect(updated.items.map((item) => item.number)).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);
    expect(updated.items[3].postedAt).toBe(source[3].postedAt);
    expect(
      updated.items
        .filter((item) => isRecent(item, defaults, boundary + 1))
        .map((item) => item.number),
    ).toEqual([2]);
    expect(updated.notifications).toEqual([]);
  });

  it("参照元が有効でも未来時刻の返信は通知しない", () => {
    const future = parseDat(
      line("&gt;&gt;1 あと1人", "future", "名無し", "2026/10/04(日) 12:01:00"),
    )[0];
    future.number = source.length + 1;
    const result = scanPosts(id, [future], [], defaults, now, [
      ...source,
      future,
    ]);
    expect(result.notifications).toEqual([]);
    expect(isRecent(result.items[0], defaults, now)).toBe(false);
  });

  it.each(["&gt;&gt;5 満員", "満員"])(
    "追記への締めを元募集・連鎖・既存の別返信へ反映する: %s",
    (body) => {
      const posts = parseDat(
        [
          line("友人戦 12345", "original", "名無し"),
          line("友人戦 12345", "unrelated", "名無し"),
          line("&gt;&gt;1 あと2人", "reply", "名無し"),
          line("&gt;&gt;1 あと1人", "sibling", "名無し"),
          line("&gt;&gt;3 あと1人", "latest", "名無し"),
        ].join("\n"),
      );
      const initial = scanPosts(id, posts, [], defaults, now).items;
      const otherThread = initial.map((item) => ({
        ...item,
        threadId: "1791034503",
      }));
      const closing = parseDat(line(body, "latest", "名無し"))[0];
      closing.number = 6;
      for (const sourcePosts of [[...posts, closing], [closing]]) {
        const updated = scanPosts(
          id,
          [closing],
          [...initial, ...otherThread],
          defaults,
          now,
          sourcePosts,
        );
        expect(
          updated.items
            .filter((item) => item.threadId === id)
            .map((item) => [item.number, item.closed]),
        ).toEqual([
          [1, true],
          [2, false],
          [3, true],
          [4, true],
          [5, true],
        ]);
        expect(
          updated.items
            .filter((item) => item.threadId !== id)
            .some((item) => item.closed),
        ).toBe(false);
        expect(updated.notifications).toEqual([]);
      }
    },
  );

  it("同一取得で追記が締まった元募集を通知せず、後の独立募集は閉じない", () => {
    const posts = parseDat(
      [
        line("友人戦 12345", "original", "名無し"),
        line("&gt;&gt;1 あと1人", "latest", "名無し"),
        line("&gt;&gt;2 満員", "latest", "名無し"),
        line("友人戦 23456", "latest", "名無し"),
      ].join("\n"),
    );
    const updated = scanPosts(id, posts, [], defaults, now);
    expect(updated.items.find((item) => item.number === 1)?.closed).toBe(true);
    expect(updated.notifications.map((item) => item.number)).toEqual([4]);
  });

  it("締めた追記の未来参照をたどって独立募集を閉じない", () => {
    const posts = parseDat(
      [
        line("友人戦 12345 &gt;&gt;3", "latest", "名無し"),
        line("&gt;&gt;1 満員", "latest", "名無し"),
        line("友人戦 23456", "other", "名無し"),
      ].join("\n"),
    );
    const updated = scanPosts(id, posts, [], defaults, now);
    expect(updated.notifications.map((item) => item.number)).toEqual([3]);
  });

  it.each([
    "&gt;&gt;1 〆",
    "〆",
    "&gt;&gt;1 しまり",
    "しまり",
    "&gt;&gt;1 爆破",
    "爆破",
  ])(
    "後から取得した締めを既存の返信・連鎖・複数参照・ID再掲へ反映する: %s",
    (body) => {
      const initial = scanPosts(id, source, [], defaults, now);
      const otherThread = scanPosts(
        "1791034503",
        source,
        [],
        defaults,
        now,
      ).items;
      const closing = parseDat(line(body, "host", "名無し (ﾜｯﾁｮｲ host)"))[0];
      closing.number = source.length + 1;
      const updated = scanPosts(
        id,
        [closing],
        [...initial.items, ...otherThread],
        defaults,
        now,
        [...source, closing],
      );
      expect(
        updated.items
          .filter((item) => item.threadId === id)
          .map((item) => [item.number, item.closed]),
      ).toEqual([
        [1, true],
        [2, false],
        [3, true],
        [4, true],
        [5, true],
        [6, true],
      ]);
      expect(
        updated.items
          .filter((item) => item.threadId !== id)
          .some((item) => item.closed),
      ).toBe(false);
      expect(updated.notifications).toEqual([]);
    },
  );
});

describe("通知を許可するワッチョイ", () => {
  it("完全一致する投稿者だけを通知し、募集一覧は維持する", () => {
    const posts = parseDat(
      [
        line("友人戦 12345", "a", "名無し (ﾜｯﾁｮｲ allowed)"),
        line("友人戦 23456", "b", "名無し (ﾜｯﾁｮｲ other)"),
        line("友人戦 34567", "c", "名無し"),
        line("友人戦 45678", "d", "名無し (ﾜｯﾁｮｲ allowed-extra)"),
      ].join("\n"),
    );
    const result = scanPosts(
      id,
      posts,
      [],
      { ...defaults, allowed_watchois: ["ﾜｯﾁｮｲ allowed"] },
      now,
    );
    expect(result.notifications.map((x) => x.number)).toEqual([1]);
    expect(result.items).toHaveLength(4);
    expect(scanPosts(id, posts, [], defaults, now).notifications).toHaveLength(
      4,
    );
  });
  it("許可設定よりNGと締め・期限切れの判定を優先する", () => {
    const posts = parseDat(line("友人戦 12345"));
    const settings = { ...defaults, allowed_watchois: ["ﾜｯﾁｮｲ abcd-1234"] };
    for (const ng of [
      { ng_words: ["友人戦"] },
      { ng_ids: ["abc"] },
      { ng_watchois: ["ﾜｯﾁｮｲ abcd-1234"] },
    ]) {
      expect(
        scanPosts(id, posts, [], { ...settings, ...ng }, now).notifications,
      ).toHaveLength(0);
    }
    expect(
      scanPosts(
        id,
        posts,
        [],
        settings,
        now + (settings.emphasis_sec + 1) * 1000,
      ).notifications,
    ).toHaveLength(0);
    const closed = parseDat(
      [line("友人戦 12345"), line("&gt;&gt;1 〆", "other", "名無し")].join(
        "\n",
      ),
    );
    expect(scanPosts(id, closed, [], settings, now).notifications).toHaveLength(
      0,
    );
    expect(scanPosts(id, closed, [], settings, now).items[0].closed).toBe(true);
  });
  it("参照先ではなく返信した投稿者のワッチョイで通知を判定する", () => {
    const posts = parseDat(
      [
        line("友人戦 12345", "a", "名無し (ﾜｯﾁｮｲ other)"),
        line("&gt;&gt;1 あと1人", "b", "名無し (ﾜｯﾁｮｲ allowed)"),
        line("&gt;&gt;2 あと1人", "c", "名無し (ﾜｯﾁｮｲ other)"),
      ].join("\n"),
    );
    const result = scanPosts(
      id,
      posts,
      [],
      { ...defaults, allowed_watchois: ["ﾜｯﾁｮｲ allowed"] },
      now,
    );
    expect(result.notifications.map((x) => x.number)).toEqual([2]);
    expect(result.items).toHaveLength(3);
  });
  it("許可リストを検証し、既存設定では空として扱う", () => {
    const { allowed_watchois, ...existing } = defaults;
    expect(validateSettings(existing).allowed_watchois).toEqual([]);
    expect(
      validateSettings({
        ...defaults,
        allowed_watchois: [" ﾜｯﾁｮｲ allowed ", "", "ﾜｯﾁｮｲ allowed"],
      }).allowed_watchois,
    ).toEqual(["ﾜｯﾁｮｲ allowed"]);
    for (const value of [
      "ﾜｯﾁｮｲ allowed",
      null,
      [1],
      ["a".repeat(501)],
      Array(1001).fill("a"),
    ]) {
      expect(() =>
        validateSettings({ ...defaults, allowed_watchois: value }),
      ).toThrow();
    }
  });
});
