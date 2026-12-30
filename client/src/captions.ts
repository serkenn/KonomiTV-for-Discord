import { CanvasMainThreadRenderer, Controller, MPEGTSFeeder } from 'aribb24.js';
import { DRCS_REPLACEMENT } from './drcs-mapping';

const FONT_FAMILY = 'KTVD Maru';

/**
 * 字幕か文字スーパーのどちらか 1 系統。
 * aribb24.js v2 は、データを受けて解読する Feeder、描く Renderer、映像の時刻に合わせて両者を動かす Controller に分かれている。
 */
class Plane {
    private readonly controller = new Controller();
    private readonly feeder: MPEGTSFeeder;
    private readonly renderer: CanvasMainThreadRenderer;

    constructor(type: 'Caption' | 'Superimpose') {
        // 第 1 言語を受ける (既定)
        this.feeder = new MPEGTSFeeder({ receive: { type } });
        // フォントは document.fonts に足したものを使うので、Web Worker ではなくメインスレッドで描く
        this.renderer = new CanvasMainThreadRenderer({
            font: { normal: `"${FONT_FAMILY}", "Hiragino Maru Gothic ProN", "BIZ UDGothic", sans-serif` },
            // 外字 (DRCS) は、対応する Unicode の文字に置き換えて描く
            replace: { drcs: DRCS_REPLACEMENT },
            // 入れ物いっぱいに広げ、縦横比は保つ
            resize: { target: 'container', objectFit: 'contain' },
        });
        this.controller.attachFeeder(this.feeder);
        this.controller.attachRenderer(this.renderer);
    }

    attach(video: HTMLVideoElement, layer: HTMLElement): void {
        // attachMedia は画面を消すだけで、受け取り済みのデータは残す。時刻の基準が変わるので、ここで捨てる
        this.feeder.clear();
        this.controller.attachMedia(video, layer);
    }

    detach(): void {
        this.controller.detachMedia();
        this.feeder.clear();
    }

    /** @param pts 映像の時刻 (秒) */
    push(pts: number, data: Uint8Array): void {
        // mpegts.js から受け取った ID3 を自分で渡す。字幕か文字スーパーかは Feeder が見分ける
        this.feeder.feedID3(data, pts);
    }

    show(): void {
        this.controller.show();
    }

    hide(): void {
        this.controller.hide();
    }

    /** いま出ている字幕を描き直す。v2 には描き直しの入口がないので、Renderer をつなぎ直して描かせる */
    refresh(): void {
        this.controller.attachRenderer(this.renderer);
    }
}

/**
 * 字幕と文字スーパー (aribb24.js)。
 * 字幕は表示/非表示を切り替えられる。文字スーパー (地震速報などの割り込みの文字) は常に出す。
 */
export class Captions {
    private readonly caption = new Plane('Caption');
    private readonly superimpose = new Plane('Superimpose');
    private visible = false;
    private attached = false;
    private fontRequested = false;

    constructor(
        private readonly video: HTMLVideoElement,
        private readonly layer: HTMLElement,
        private readonly fontUrl: string,
    ) {}

    /** 新しいライブ映像を読み込むたびに呼ぶ。映像の時刻の基準が変わるので、前の映像の字幕を捨ててつなぎ直す */
    reset(): void {
        this.caption.attach(this.video, this.layer);
        this.superimpose.attach(this.video, this.layer);
        this.attached = true;
        this.loadFont();
        this.superimpose.show();
        this.applyVisibility();
    }

    /** 録画を見るあいだなど、字幕を使わないときは外しておく */
    detach(): void {
        if (!this.attached) return;
        this.caption.detach();
        this.superimpose.detach();
        this.attached = false;
    }

    /** @param pts 映像の時刻 (秒) */
    push(pts: number, data: Uint8Array): void {
        if (!this.attached) return;
        this.caption.push(pts, data);
        this.superimpose.push(pts, data);
    }

    setVisible(visible: boolean): void {
        this.visible = visible;
        this.applyVisibility();
    }

    private applyVisibility(): void {
        if (this.visible) this.caption.show();
        else this.caption.hide();
    }

    /** データ放送と同じ丸ゴシックを読み込み、読み込めたら描き直す */
    private loadFont(): void {
        if (this.fontRequested) return;
        this.fontRequested = true;
        const face = new FontFace(FONT_FAMILY, `url("${this.fontUrl}")`);
        document.fonts.add(face);
        face.load()
            .then(() => {
                this.caption.refresh();
                this.superimpose.refresh();
            })
            .catch(() => {
                // 読み込めなくても、ほかのフォントで描ける
            });
    }
}
