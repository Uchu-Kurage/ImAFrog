# I'm A Frog

夕暮れの池のほとりを、アマガエルになって歩き回る 3D ゲーム（Three.js）。

## 起動

```sh
npm install
npm run dev      # http://localhost:5173 を開く
```

スマホではタッチ操作と軽量設定が自動で有効になります（左ドラッグで移動、右ドラッグで視点、ピンチで距離、画面右のボタンでジャンプなど）。

画質の切り替え: `?q=low` / `?q=high` ／ 光の筋を無効: `?rays=0`

## 操作

| キー | 動作 |
| --- | --- |
| WASD | 移動（岩・木・キノコなど、どんな面にもそのまま貼りついて登れる） |
| マウス / ホイール | 視点 / 距離 |
| Space | ジャンプ（長押しで溜めジャンプ。壁からは壁を蹴って跳ぶ） |
| Shift | ぴょんぴょん跳ねて移動・泳ぎを速く |
| C | 壁から手を離す |
| E / クリック | 舌をのばして虫を捕まえる |
| Q | ケロケロ鳴く（鳴き袋がふくらむ） |
| M | 音のオン・オフ |
| R | スタート地点へ戻る |

壁や天井ではスタミナ（画面中央右のリング）が減り、なくなると落ちます。地面で回復します。

## 構成

- `src/world/` 地形・草（GPUで配置される約24万本）・岩・木・池（反射＋屈折の水面）・エフェクト
- `src/frog/model.js` プロシージャルなカエルのモデルとIKによる手足アニメーション
- `src/frog/controller.js` 面への吸着移動・ジャンプ・泳ぎ
- `src/collision.js` 全オブジェクトを1つのBVHにまとめた当たり判定（three-mesh-bvh）

- `tools/build_frog.py` カエルのモデルを Blender で生成するスクリプト（`public/models/frog.glb` を出力）

  ```sh
  blender -b --python tools/build_frog.py -- public/models/frog.glb
  ```

  メタボールで体と手足を一体の皮膚にし、模様を頂点カラーで塗り、ボーンを自動ウェイトで入れて書き出します。
  ゲーム側（`src/frog/model.js`）は、このボーンを足の接地IK・姿勢・表情のプロシージャルアニメーションで動かします。

- `tools/build_plants.py` 蓮・ポトス・キノコのモデルと模様を Blender で生成（`public/models/plants.glb`, `public/textures/plants/`）

カエル以外のテクスチャはすべてコード内で手続き生成しています（画像ファイルなし）。

## 素材のクレジット

池のマップの地面・砂利・小道・池の底・樹皮・岩肌には、[Poly Haven](https://polyhaven.com/) の CC0 素材を使っています（`public/textures/`）。
池を囲む岩は 3D スキャンモデル rock_moss_set_01 / 02（Poly Haven, CC0）を `tools/build_rocks.py` で軽くしたもの（`public/models/rocks.glb`）。
forest_leaves_02 / forest_ground_04 / mossy_rock（Rob Tuytel）、ganges_river_pebbles（Amal Kumar）、mud_forest（eye-candy.xyz）、bark_willow_02（Charlotte Baglioni）。
木の葉は、ambientCG の葉のスキャン Leaf001（CC0）を `tools/build_leaf_atlas.py` で小枝に並べた画像（`public/textures/leaf_cluster/`）。

## 自動プレイテスト

`npm run dev` を起動した状態で `npm run playtest`（Chrome を使用）。決まった道順をカエルに自動で歩かせ、
引っかかり・地面の下へのすり抜け・目的地に届かない・エラー・FPS を記録し、決まった構図を撮影します。
結果は `tools/playtest/out/report.json` とスクリーンショット。シナリオ名を渡すと一部だけ実行できます（例: `npm run playtest -- slide,tunnel`）。

## ライセンス

- ソースコード（Blender のモデル生成スクリプトを含む）: [MIT](LICENSE)
- オリジナルの 3D モデル・テクスチャ（`frog.glb`・`plants.glb`・`street.glb`・`textures/plants/`）: [CC0 1.0](LICENSE-ASSETS.md)
- Poly Haven・ambientCG の素材（`rocks.glb`・写真テクスチャ・`leaf_cluster/`）: 元の作者による CC0。出典は [LICENSE-ASSETS.md](LICENSE-ASSETS.md) を参照
