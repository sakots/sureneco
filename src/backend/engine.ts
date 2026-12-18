import { Monitor } from "../core/monitor";
import { boardUrl, defaults, threadUrl, validThreadId } from "../core/settings";
import { loadState } from "../core/state";
import { normalizeRoomId } from "../core/room-id";
import { searchRoomPosts } from "../core/room-search";
import type { Settings } from "../core/types";

declare const nativeFetch: (url: string) => string;
declare const nativeSave: (text: string) => void;
declare const nativeEmit: (text: string) => void;
declare const nativeNotify: (text: string) => void;
declare const nativeURL: (text: string) => string;

// バックエンドで扱う値はJSON形式の設定・スナップショットのみ。
globalThis.structuredClone = (value) => JSON.parse(JSON.stringify(value));
Object.assign(globalThis, {
  URL: class {
    constructor(value: string) {
      Object.assign(this, JSON.parse(nativeURL(value)));
    }
  },
});
let monitor: Monitor;
let state: ReturnType<typeof loadState>;

async function fetchDat(url: string, id: unknown) {
  if (!validThreadId(id)) throw new Error("スレッド番号が不正です。");
  return nativeFetch(`${boardUrl(url)}dat/${id}.dat`);
}

export function init(
  text: string | null = null,
  notificationAvailable: boolean,
  mobile = false,
) {
  state = loadState(text);
  if (mobile) {
    state.settings.update_sec = Math.max(60, state.settings.update_sec);
    state.settings.thread_update_sec = Math.max(
      60,
      state.settings.thread_update_sec,
    );
  }
  monitor = new Monitor(
    state,
    {
      subject: async (url) => nativeFetch(`${boardUrl(url)}subject.txt`),
      dat: fetchDat,
    },
    async (next) => nativeSave(JSON.stringify(next)),
    (event) => {
      const notification =
        event.type === "new_thread"
          ? {
              title: `新しいスレッド · ${event.thread.title}`,
              body: "スレッド候補に追加されました。友人戦募集の通知はスレッド一覧で設定できます。",
            }
          : {
              title: `友人戦募集 · ${event.thread?.title ?? event.recruitment.threadId}`,
              body: Array.from(event.recruitment.body).slice(0, 220).join(""),
            };
      nativeNotify(JSON.stringify(notification));
    },
    () => Date.now(),
  );
  monitor.notificationAvailable = notificationAvailable;
  monitor.onChange = (snapshot) => nativeEmit(JSON.stringify(snapshot));
  return JSON.stringify(monitor.snapshot());
}

export async function request(text: string): Promise<string> {
  const { command, payload = {} } = JSON.parse(text);
  let result: unknown = null;
  switch (command) {
    case "default_settings":
      result = defaults;
      break;
    case "notification_status":
      monitor.notificationAvailable = !!payload.available;
      result = monitor.snapshot();
      break;
    case "snapshot":
      result = monitor.snapshot();
      break;
    case "saved_state":
      result = state;
      break;
    case "refresh":
      await monitor.refresh(!payload.automatic, !!payload.automatic);
      break;
    case "watch":
      await monitor.watch(payload.id, payload.enabled);
      await monitor.refresh();
      break;
    case "settings":
      await monitor.saveSettings(payload.settings as Settings);
      await monitor.refresh(true);
      break;
    case "open_thread":
      result = threadUrl(state.settings.url, payload.id, payload.post);
      break;
    case "search_room_posts": {
      const { url } = state.settings;
      const id: unknown = payload.threadId;
      if (!validThreadId(id)) throw new Error("スレッド番号が不正です。");
      result = await searchRoomPosts(url, id, payload.room, (target) =>
        fetchDat(url, target),
      );
      break;
    }
    case "copy_room_id":
      result = normalizeRoomId(payload.id);
      break;
    case "launch":
      result = { id: normalizeRoomId(payload.id), settings: state.settings };
      break;
    default:
      throw new Error("未対応の操作です。");
  }
  return JSON.stringify(result);
}

export function interval(): number {
  return Math.min(state.settings.update_sec, state.settings.thread_update_sec);
}
