import { useState } from "react";
import type { RoomSearchResult } from "../core/room-search";
import type { Api, Snapshot } from "../core/types";

export function RoomSearch({
  api,
  snapshot,
  act,
  busy,
  open,
  onToggle,
}: {
  api: Api;
  snapshot: Snapshot;
  act: (task: () => Promise<void>) => Promise<void>;
  busy: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const [result, setResult] = useState<
    (RoomSearchResult & { current: string }) | null
  >(null);
  return (
    <section className="recruitment" aria-label="部屋番号で元レスを検索">
      <h3>
        <button
          type="button"
          className="secondary"
          aria-expanded={open}
          aria-controls="room-search-content"
          onClick={onToggle}
        >
          部屋番号で元レスを検索{" "}
          <span aria-hidden="true">{open ? "▼" : "▶"}</span>
        </button>
      </h3>
      <div id="room-search-content" hidden={!open}>
        <form
          onChange={() => setResult(null)}
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const current = String(fields.get("thread"));
            setResult(null);
            void act(async () => {
              const found = await api.searchRoomPosts(
                current,
                String(fields.get("room")),
              );
              setResult({ ...found, current });
            });
          }}
        >
          <label>
            現行スレッド
            <select name="thread" disabled={busy || !snapshot.threads.length}>
              {!snapshot.threads.length && <option>候補スレッドなし</option>}
              {snapshot.threads.map((thread) => (
                <option key={thread.id} value={thread.id}>
                  {thread.title}
                </option>
              ))}
            </select>
          </label>
          <div className="room-search-row">
            <label>
              部屋番号
              <input
                name="room"
                placeholder="12345"
                inputMode="numeric"
                required
                disabled={busy}
              />
            </label>
            <button
              className="secondary"
              type="submit"
              disabled={busy || !snapshot.threads.length}
            >
              検索
            </button>
          </div>
        </form>
        {result && (
          <div aria-live="polite">
            {result.previous === "unlinked" && (
              <p>
                前スレのリンクが見つからなかったため、現行スレのみ検索しました。
              </p>
            )}
            {result.previous === "unavailable" && (
              <p>前スレを取得できなかったため、現行スレのみ検索しました。</p>
            )}
            {result.matches.length ? (
              <ul>
                {result.matches.map(({ threadId, number, body }) => (
                  <li key={`${threadId}:${number}`}>
                    <button
                      className="secondary"
                      disabled={busy}
                      onClick={() =>
                        void act(() => api.openThread(threadId, number))
                      }
                    >
                      {threadId === result.current ? "現行スレ" : "前スレ"}
                      のレス #{number}を開く
                    </button>
                    <p className="recruitment-body">{body}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p>該当するレスはありません。</p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
