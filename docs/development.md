# 開発

[README](../README.md) / [配布物の作成](packaging.md) / [仕様と変更管理](specification.md)

## 構成

Tauri 2 + Rust + TypeScript + Reactで実装しています。募集検出と監視はRustの専用スレッド上のQuickJSで動かし、ウィンドウを隠しても監視を続けます。Node.js・Electron・Chromiumは配布物に同梱しません。

## 環境構築

Node.js 24 LTS、pnpm 12.15.0、Rust stableを用意してください。WindowsはMSVC版Rust、Visual Studio C++ Build Tools、WebView2が必要です。Ubuntuは以下をインストールします。

```sh
sudo apt install libwebkit2gtk-4.1-dev build-essential libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
pnpm install
pnpm dev
```

`pnpm dev`でViteとTauriを起動します。バックエンドのTypeScriptを変更した場合は開発コマンドを再起動してください。`pnpm check`でTypeScript・Rustのテスト、フロントエンドと監視エンジンのビルド、Rust整形、テーマ診断、差分チェックを行います。初回はRust依存の取得・コンパイルに時間がかかります。

`pnpm dev`のウィンドウには「開発版」と表示され、通常版と同時に起動できます。開発版の既定の設定・ウィンドウ状態は `io.github.sakots.sureneco.dev` の設定フォルダーに保存され、通常版からは引き継ぎません。同じ版の多重起動は防止します。

`pnpm test`と`pnpm check`はVPS向けNode.jsサーバーのテストも含み、先に`pnpm build:server`で分離ワーカーを生成します。PHP・サーバー用Rustワーカーは不要です。サーバーのみの確認は`pnpm test:server`、ローカル起動は`pnpm server:start`を使います。実装と検証にはNode.js 24以上が必要です。

`pnpm test`も`test:server`と同様にVitestを1ワーカーで実行します。多数のテストファイルと判定ワーカーの同時起動によるCPU・ディスク競合を抑えるためです。本番の判定ワーカーの1秒制限や各テストの期待値は変更しません。

サーバーとAndroidの実装を再開し、[UnifiedPush＋自前ntfy](unifiedpush-ntfy.md)へ置き換えました。Firebase SDKは削除済みです。[VPS準備](node-vps.md)と[進捗](server-progress.md)を参照してください。PC配布物にNode.jsサーバーは同梱しません。実配送・実端末とVPS配備はローカルテストとは別に確認します。

詳しい環境構築は[Tauriの前提条件](https://v2.tauri.app/start/prerequisites/)を参照してください。

`pnpm test:server`はVPSでのCPU・ディスク競合を抑えるため、テストファイルを1つずつ実行します。複数のSQLite更新・分離ワーカー起動を含むサーバー/API結合テストは1テスト30秒まで待ちます。実サービスの判定ワーカー1秒・HTTP取得15秒・監視回50秒の上限は維持します。5秒のテストタイムアウトだけが出る既存チェックアウトでは、`pnpm test:server --maxWorkers=1 --testTimeout=30000`でも再確認できます。30秒でも失敗する場合や、`execution_limit`・期待値の不一致が出る場合は、単なるテスト全体の制限超過とは分けて調査します。

## 仕様と変更管理（OpenSpec）

現行仕様は [`openspec/specs/`](../openspec/specs/) に機能別で管理しています。[仕様の目次](specification.md)から各仕様と検証手順を参照できます。`openspec/config.yaml` に日本語での記述と資料ファーストの開発ルールを設定しています。

OpenSpec CLIの確認コマンド、提案・実装・アーカイブの手順は[仕様の目次の変更手順](specification.md#openspecでの変更手順)を参照してください。アプリの動作確認には別途 `pnpm check` と変更した経路の実行が必要です。

## 開発時のファイル監視

Viteの監視から`.android-sdk/`、`src-tauri/`、`release/`を除外します。Android SDK・NDKやネイティブ生成物を再帰的に監視すると、Linuxの監視数上限に達して`file watcher error: ENOSPC`が大量に出るためです。フロントエンドの変更は引き続きViteが監視し、Rustの変更はTauriが監視します。この設定を更新した後は、起動中の`pnpm dev`を終了して再起動してください。[Vite公式の監視設定](https://vite.dev/config/server-options#server-watch)を参照してください。

通知サーバーの起動完了ログは、API待受・スケジューラー起動・終了ハンドラーの登録後に出します。起動完了直後のSIGTERMでも正常終了してDBの所有権を解放することを実プロセスのテストで確認します。
