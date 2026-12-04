# Chrome Web Store: privacy practices

What to enter on the **Privacy** tab of the item in the Chrome Web Store developer dashboard. The text to paste is in English, like the rest of the listing; a Japanese translation follows each, for checking only.

This is a draft. Nothing here has been submitted.

[日本語の説明は下にあります](#日本語)

## Single purpose

> Clip captures the entire page in the current tab, including the parts below the fold, and copies it to the clipboard as one PNG image. It can also capture just the visible area. It does nothing else.

（訳）Clip は、いま開いているタブのページ全体を、スクロールしないと見えない部分も含めて撮り、1 枚の PNG 画像としてクリップボードにコピーします。表示中の範囲だけを撮ることもできます。ほかのことはしません。

## Permission justification

One field per permission. Each says what the permission is for.

### `activeTab`

> To capture the tab you are on, and only when you press the toolbar button, a keyboard shortcut or an item in Clip's menu. Clip has no access to any site until then.

（訳）いま開いているタブを撮るため。ツールバーのボタン、ショートカットキー、Clip のメニューを押したときだけです。それまでは、どのサイトにも触れません。

### `scripting`

> To scroll the captured tab from top to bottom while taking screens, and to put it back afterwards. It also shows a small notice in the page that says whether the image was copied.

（訳）撮っているタブを上から下までスクロールし、撮り終えたら元に戻すため。画像をコピーできたかどうかを、ページの中に小さく知らせるためにも使います。

### `clipboardWrite`

> To put the finished image on the clipboard. That is the only place the image goes.

（訳）できあがった画像をクリップボードに入れるため。画像が行く先は、そこだけです。

### `contextMenus`

> To offer "Capture the full page" and "Capture the visible area" in the menu that opens when you right-click Clip's toolbar button.

（訳）Clip のツールバーのボタンを右クリックしたメニューに、「ページ全体を撮る」と「表示中の範囲を撮る」を出すため。

### `tabCapture`

> To take video of the captured tab, without sound, for a few seconds while a long page is captured, because Chrome allows only two exact screenshots per second. Frames go straight into the image in memory; nothing is recorded or sent anywhere.

（訳）長いページを撮る数秒の間、撮っているタブを動画として取り込むため（音は取りません）。Chrome が正確なスクリーンショットを 1 秒に 2 回までしか許さないためです。フレームはメモリーの中でそのまま画像になり、録画も送信もしません。

### `offscreen`

> To receive that video. A service worker cannot receive video, so Clip opens an offscreen document for the few seconds of a long capture and closes it again.

（訳）その動画を受け取るため。サービスワーカーは動画を受け取れないので、長いページを撮る数秒の間だけ、画面に出ないページを開き、終わったら閉じます。

### Host permissions

None. Clip asks for no host permissions and has no content scripts; `activeTab` is all it needs.

（訳）ありません。Clip はホストの権限を求めず、コンテンツスクリプトも持ちません。`activeTab` だけで足ります。

## Remote code

**No, I am not using remote code.** Every script Clip runs is in the extension package.

（訳）「いいえ、リモートコードは使っていません」を選びます。Clip が動かすスクリプトは、すべて拡張機能のパッケージの中にあります。

## Data usage

Check **none** of the categories. Clip collects no user data: the images it takes and the contents of the pages it captures stay in the browser and go only to the clipboard. It makes no network requests and stores nothing.

（訳）どの項目にもチェックを入れません。Clip は利用者のデータを集めません。撮った画像もページの中身もブラウザーの中にとどまり、行く先はクリップボードだけです。通信をせず、何も保存しません。

Then check all three certifications:

- I do not sell or transfer user data to third parties, outside of the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

（訳）続いて、3 つの宣誓すべてにチェックを入れます（第三者に売ったり渡したりしない／単一の目的と関係のない目的に使わない／信用度の判定や貸し付けに使わない）。

## Privacy policy

The policy is [`PRIVACY.md`](../PRIVACY.md) in this repository, in English and Japanese. The dashboard wants a public URL. Enter the address of that file on the default branch of the public repository, for example `https://github.com/<owner>/clip/blob/main/PRIVACY.md`, and open it in a private window first to make sure it can be read without signing in.

（訳）ポリシーは、このリポジトリの [`PRIVACY.md`](../PRIVACY.md) です（英語と日本語）。ダッシュボードには、誰でも開ける URL を入れます。公開したリポジトリの既定のブランチにある、このファイルのアドレスを入れてください（例：`https://github.com/<owner>/clip/blob/main/PRIVACY.md`）。入れる前に、シークレットウィンドウで開いて、ログインしなくても読めることを確かめます。

## Keeping this in step

`test/privacy.test.mjs` fails if a permission in `extension/manifest.json` is missing from this page or from the README, if this page lists one the manifest does not ask for, or if the extension's code starts to use the network or storage. When that happens, update this page, the README and `PRIVACY.md` together.

---

## 日本語

Chrome ウェブストアのデベロッパー ダッシュボードで、アイテムの「プライバシー」タブに入れる内容です。貼り付ける文は、ストアの掲載情報のほかの部分に合わせて英語にしました。それぞれの下にある日本語の訳は、確かめるためのものです。

これは下書きです。まだ何も提出していません。

`extension/manifest.json` の権限がこのページか README から抜けているとき、このページに manifest にない権限があるとき、拡張機能のコードが通信や保存を使い始めたときは、`test/privacy.test.mjs` が失敗します。そのときは、このページと README と `PRIVACY.md` を一緒に直してください。
