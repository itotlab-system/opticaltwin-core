# OpticalTwin — Web クライアント（React + React Three Fiber）

[English](#opticaltwin--web-client-react--react-three-fiber)

OpticalTwin の画面側です。Python のバックエンド（`../server.py`）と JSON でやり取りします。
USD を読み書きするのはバックエンドだけで、このクライアントは USD に直接触れません。
USD が信頼できる唯一の情報源だからです（[`docs/dev/ARCHITECTURE.md`](../README.md)）。

## セットアップと起動

手順はリポジトリのルートの [README](../README.md#開発環境のセットアップ) にまとめています。
要点だけ書くと、`.venv` を作ったあと、このフォルダーで次を実行します。

```bash
npm install        # 初回のみ
npm run dev:all    # ビルドチェック → バックエンド（:8000）と Vite（:5173）を同時に起動
```

ブラウザーで **http://localhost:5173/** を開きます。
Vite は `/api` と `/model` へのリクエストをバックエンドに転送するので、CORS の設定は不要です。

## 研究室サーバー用のビルド

```bash
npm run build      # app/dist/ に出力
```

本番環境では、バックエンドが `app/dist/` を配信します。
サーバーへの反映手順は [`docs/dev/DEPLOYMENT.md`](../README.md) を参照してください。

## 主な機能

- **3D ビューポート：** React Three Fiber で描画します。Z 軸が上で、単位は USD と同じミリメートルです。
- **Outliner：** 部品を光学素子の種類ごとに折りたためるツリーで表示します。
- **Inspector：** X/Y/Z/rotZ の数値入力と、部品の属性を表示します。
- **グループ化：** `Ctrl`（Mac は `Cmd`）+ クリックで複数選択し、`Ctrl+G` でグループ化、`Ctrl+Shift+G` で解除します。グループ内の部品をクリックするとグループ全体が選ばれ、移動や回転をしても相対位置は保たれます。ダブルクリックでグループ内に入って個別に編集し、`Esc` で戻ります。グループの情報は USD（`optics:groups`）に保存します。
- **楽観的更新：** 移動はまず画面上の 3D に反映し、そのあとバックエンドに送ります。

<!-- textlint-disable -->

---

# OpticalTwin — web client (React + React Three Fiber)

The front end of OpticalTwin. It talks JSON to the Python backend (`../server.py`), which is the only thing that reads or writes USD — **USD stays the source of truth**.

## Set up and run

The full steps are in the [root README](../README.md#development-setup). In short, once `.venv` exists, from this folder:

```bash
npm install        # first time only
npm run dev:all    # build check, then backend (:8000) and Vite (:5173) together
```

Open **http://localhost:5173/**. Vite proxies `/api` and `/model` to the backend — no CORS issues.

## Build for the lab server

```bash
npm run build      # outputs app/dist/
```

The backend serves `app/dist/` in production. See `../README.md`.

## Features

- **3D viewport** — React Three Fiber, Z-up, millimetres to match USD
- **Outliner** — collapsible component tree grouped by optical-element type
- **Inspector** — numeric X/Y/Z/rotZ fields and component properties
- **Grouping** — Ctrl/Cmd+click to multi-select, `Ctrl+G` to group, `Ctrl+Shift+G`
  to ungroup. Clicking a grouped part selects the whole group and moving or
  rotating it keeps the members rigid; double-click drills in to edit one part,
  `Esc` steps back out. Membership is stored in the USD layer (`optics:groups`).
- **Optimistic editing** — moves update the 3D immediately, then POST to backend

<!-- textlint-enable -->
