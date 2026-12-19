import type { RoomSearchResult } from "./room-search";

export interface Settings {
  update_sec: number;
  thread_update_sec: number;
  elapsed_days: number;
  emphasis_sec: number;
  thread_title_regex: string;
  ng_thread_title_regex: string;
  yujinsen_regex: string;
  recruitment_filter: "regex" | "loose";
  closed_yujinsen_regex: string;
  recruitment_deadline_regex: string;
  url: string;
  ng_words: string[];
  ng_ids: string[];
  ng_watchois: string[];
  allowed_watchois: string[];
  launcher_mode: "default" | "browser" | "application";
  launcher_path: string;
  launcher_args: string[];
  launcher_profile: string;
  launcher_user_data_dir: string;
}
export interface Thread {
  id: string;
  title: string;
  count: number;
  createdAt: number;
}
export interface Post {
  number: number;
  name: string;
  id: string;
  watchoi: string;
  body: string;
  postedAt: number;
}
export interface Recruitment extends Post {
  roomIds: string[];
  threadId: string;
  closed: boolean;
  /** 投稿自身と参照連鎖で最も古い投稿時刻。表示用のpostedAtは変更しない。 */
  effectivePostedAt: number;
  /** 本文指定と参照元の制約を反映した締切。未指定時は有効期間を使う。 */
  deadlineAt?: number;
}
export interface SavedState {
  settings: Settings;
  watched: string[];
  cursors: Record<string, number>;
}
export interface Snapshot {
  settings: Settings;
  watched: string[];
  threads: Thread[];
  recruitments: Recruitment[];
  errors: string[];
  notices: string[];
  refreshing: boolean;
  updatedAt: number | null;
  notificationAvailable: boolean;
}
export interface UpdateState {
  version: string;
  mode: "auto" | "manual" | "disabled";
  status:
    | "idle"
    | "checking"
    | "available"
    | "current"
    | "downloading"
    | "downloaded"
    | "installing"
    | "error"
    | "disabled";
  latestVersion: string | null;
  progress: number;
  error: string | null;
}
export interface Api {
  mobile?: PushApi;
  desktop?: DesktopApi;
  getUpdateState(): Promise<UpdateState>;
  checkUpdate(): Promise<void>;
  downloadUpdate(): Promise<void>;
  installUpdate(): Promise<void>;
  openRelease(): Promise<void>;
  subscribeUpdate(callback: (state: UpdateState) => void): () => void;
  getSnapshot(): Promise<Snapshot>;
  refresh(): Promise<void>;
  watch(id: string, enabled: boolean): Promise<void>;
  saveSettings(settings: Settings): Promise<void>;
  getConfigDirectory(): Promise<string>;
  getDefaultConfigDirectory(): Promise<string>;
  chooseConfigDirectory(): Promise<string | null>;
  chooseLauncherPath(currentPath: string): Promise<string | null>;
  changeConfigDirectory(path: string): Promise<string>;
  openThread(id: string, post?: number): Promise<void>;
  searchRoomPosts(threadId: string, room: string): Promise<RoomSearchResult>;
  copyRoomId(id: string): Promise<void>;
  launchMahjongSoul(id: string): Promise<void>;
  subscribe(callback: (snapshot: Snapshot) => void): () => void;
}

export interface DesktopApi {
  getAutostart(): Promise<boolean>;
  setAutostart(enabled: boolean): Promise<boolean>;
}

export interface PushState {
  enabled: boolean;
  status: string;
  permission: boolean;
  ntfyOrigin?: string;
  registration?: {
    topic: string;
    username: string;
    password: string;
    state: "pending" | "ready" | "stopped";
    error: string | null;
  } | null;
  pendingAction?: "stop" | "delete" | null;
  server?: {
    lastFetchSuccessAt: number | null;
    error: string | null;
    delivery?: { error?: string } | null;
  } | null;
}
export type NotificationTarget = "threads" | "recruitments";
export interface PushApi {
  openPhpMigration?(): Promise<void>;
  consumeNotificationTarget?(): Promise<NotificationTarget | null>;
  getPushState(): Promise<PushState>;
  startPush(consent: boolean): Promise<PushState>;
  stopPush(): Promise<PushState>;
  deletePush(): Promise<PushState>;
  syncPush(): Promise<PushState>;
  requestPushPermission(): Promise<void>;
  copyPushLogin(field: "server" | "username" | "password"): Promise<void>;
}
