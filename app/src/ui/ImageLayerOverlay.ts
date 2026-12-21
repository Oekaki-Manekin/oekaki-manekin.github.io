import type { CanvasFrameOverlay, CanvasFrameRect } from "./CanvasFrameOverlay";

/**
 * 画像レイヤー(2026-12-21、ユーザー要望)。ビューポートに重ねる「画面に固定の画像」を前面・背面の2枚まで持つ。
 *  - 前面(front): 3Dの上に重ねる。自作ゲームのUI画像などを枠として使い、空いた部分にキャラが収まるかを見る。
 *  - 背面(back) : 3Dの後ろ(背景色の代わり)に敷く。写真やラフを下絵にしてポーズを合わせる。
 *
 * CanvasFrameOverlayと同じく3Dシーンではなくビューポート上のHTML要素(<img>)として実装する。
 * カメラを回しても動かない「画面に固定」の表示で、作画枠が出ているときは枠に、出ていないときは
 * ビューポート全体に、画像の縦横比を保ったまま収める(はみ出さず、余白は透ける)。
 * PNG書き出しへの合成はpngExporter.tsがgetExportDraws()で受け取って行う。
 */

export type ImageLayerSlot = "front" | "back";

export const IMAGE_LAYER_SLOTS: readonly ImageLayerSlot[] = ["front", "back"];

/** 環境ファイルに保存する1枚分の情報。画像本体はdataURLで埋め込む。 */
export interface ImageLayerData {
  /** "data:image/png;base64,..." */
  dataUrl: string;
  fileName: string;
  /** 不透明度 0〜1 */
  opacity: number;
}

/** 書き出し画像の座標系(レンダラーの内部ピクセル)で描く1枚分。 */
export interface ImageLayerDraw {
  image: HTMLImageElement;
  opacity: number;
  rect: CanvasFrameRect;
}

interface LayerState {
  img: HTMLImageElement;
  data: ImageLayerData | null;
  opacity: number;
}

const DEFAULT_OPACITY = 1;

export class ImageLayerOverlay {
  private layers: Record<ImageLayerSlot, LayerState>;
  private resizeObserver: ResizeObserver;

  constructor(
    private container: HTMLElement,
    canvasElement: HTMLElement,
    private canvasFrame: CanvasFrameOverlay,
    /** 背面の画像の有無が変わったときに呼ぶ(SceneManager.setBackdropActiveへつなぐ)。 */
    private onBackdropChange: (active: boolean) => void,
  ) {
    const makeImg = (slot: ImageLayerSlot): HTMLImageElement => {
      const img = document.createElement("img");
      img.className = `image-layer image-layer--${slot}`;
      img.alt = "";
      img.draggable = false;
      return img;
    };
    this.layers = {
      front: { img: makeImg("front"), data: null, opacity: DEFAULT_OPACITY },
      back: { img: makeImg("back"), data: null, opacity: DEFAULT_OPACITY },
    };
    // 前面はキャンバスの直後に置く。作画枠の暗幕・アイレベル線・座標ラベル等の補助表示は
    // それより後ろに追加されているため、それらは画像の上に見え続ける。
    canvasElement.after(this.layers.front.img);
    // 背面はz-index:-1(style.css)で3Dキャンバスの下に描かれるので、置き場所はどこでもよい。
    container.appendChild(this.layers.back.img);
    this.resizeObserver = new ResizeObserver(() => this.updateLayout());
    this.resizeObserver.observe(container);
  }

  /** 画像を差し替える。読み込めない画像ならfalseを返し、元の状態のまま残す。 */
  async setImage(slot: ImageLayerSlot, data: ImageLayerData): Promise<boolean> {
    const probe = new Image();
    probe.src = data.dataUrl;
    try {
      await probe.decode();
    } catch {
      return false;
    }
    if (probe.naturalWidth === 0 || probe.naturalHeight === 0) return false;
    const layer = this.layers[slot];
    layer.img.src = data.dataUrl;
    // 表示用<img>のデコード完了を待ってから配置する(naturalWidthが0のまま計算しないため)。
    try {
      await layer.img.decode();
    } catch {
      return false;
    }
    layer.data = { ...data, opacity: clampOpacity(data.opacity) };
    layer.opacity = layer.data.opacity;
    layer.img.style.opacity = String(layer.opacity);
    layer.img.style.display = "block";
    this.updateLayout();
    if (slot === "back") this.onBackdropChange(true);
    return true;
  }

  clear(slot: ImageLayerSlot): void {
    const layer = this.layers[slot];
    layer.data = null;
    layer.img.removeAttribute("src");
    layer.img.style.display = "none";
    if (slot === "back") this.onBackdropChange(false);
  }

  /** 不透明度(0〜1)。画像が無いときも値は保持し、次に読み込んだ画像に使う。 */
  setOpacity(slot: ImageLayerSlot, opacity: number): void {
    const layer = this.layers[slot];
    layer.opacity = clampOpacity(opacity);
    if (layer.data) layer.data.opacity = layer.opacity;
    layer.img.style.opacity = String(layer.opacity);
  }

  getOpacity(slot: ImageLayerSlot): number {
    return this.layers[slot].opacity;
  }

  /** 保存用の情報(画像が無ければnull)。 */
  getData(slot: ImageLayerSlot): ImageLayerData | null {
    const data = this.layers[slot].data;
    return data ? { ...data } : null;
  }

  /** 画像の元の大きさ(px)。画像が無ければnull。作画枠を画像の縦横比に合わせるのに使う。 */
  getNaturalSize(slot: ImageLayerSlot): { width: number; height: number } | null {
    const layer = this.layers[slot];
    if (!layer.data) return null;
    return { width: layer.img.naturalWidth, height: layer.img.naturalHeight };
  }

  /** 作画枠の表示・比率が変わったら呼ぶ(枠に合わせて画像を置き直す)。 */
  updateLayout(): void {
    for (const slot of IMAGE_LAYER_SLOTS) {
      const layer = this.layers[slot];
      if (!layer.data) continue;
      const rect = this.computeRect(slot);
      if (!rect) continue;
      layer.img.style.left = `${rect.x}px`;
      layer.img.style.top = `${rect.y}px`;
      layer.img.style.width = `${rect.width}px`;
      layer.img.style.height = `${rect.height}px`;
    }
  }

  /**
   * 画像を置く矩形(コンテナ基準のCSS px)。作画枠が出ていれば枠の中、出ていなければビューポート全体に、
   * 画像の縦横比を保って中央に収める。
   */
  private computeRect(slot: ImageLayerSlot): CanvasFrameRect | null {
    const cw = this.container.clientWidth;
    const ch = this.container.clientHeight;
    if (cw === 0 || ch === 0) return null;
    const img = this.layers[slot].img;
    if (img.naturalWidth === 0 || img.naturalHeight === 0) return null;
    const area = this.canvasFrame.getRect() ?? { x: 0, y: 0, width: cw, height: ch };
    const imageRatio = img.naturalWidth / img.naturalHeight;
    let width: number;
    let height: number;
    if (area.width / area.height > imageRatio) {
      height = area.height;
      width = height * imageRatio;
    } else {
      width = area.width;
      height = width / imageRatio;
    }
    return {
      x: area.x + (area.width - width) / 2,
      y: area.y + (area.height - height) / 2,
      width,
      height,
    };
  }

  /**
   * PNG書き出しに合成する画像(書き出しキャンバスのピクセル座標)。含める指定がない・画像が無いものはnull。
   * 書き出しは画面に見えているとおりに合成する(座標はdevicePixelRatio分を掛けて揃える)。
   */
  getExportDraws(
    canvas: HTMLCanvasElement,
    include: { front: boolean; back: boolean },
  ): Record<ImageLayerSlot, ImageLayerDraw | null> {
    const cw = this.container.clientWidth;
    const ch = this.container.clientHeight;
    const result: Record<ImageLayerSlot, ImageLayerDraw | null> = { front: null, back: null };
    if (cw === 0 || ch === 0) return result;
    const scaleX = canvas.width / cw;
    const scaleY = canvas.height / ch;
    for (const slot of IMAGE_LAYER_SLOTS) {
      const layer = this.layers[slot];
      if (!include[slot] || !layer.data) continue;
      const rect = this.computeRect(slot);
      if (!rect) continue;
      result[slot] = {
        image: layer.img,
        opacity: layer.opacity,
        rect: { x: rect.x * scaleX, y: rect.y * scaleY, width: rect.width * scaleX, height: rect.height * scaleY },
      };
    }
    return result;
  }

  dispose(): void {
    this.resizeObserver.disconnect();
    for (const slot of IMAGE_LAYER_SLOTS) this.layers[slot].img.remove();
  }
}

/** ファイル名の拡張子から画像の種類を決める。対応外(PNG・JPG・WebP以外)はnull。 */
export function guessImageMime(fileName: string): string | null {
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  if (ext === "png") return "image/png";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "webp") return "image/webp";
  return null;
}

function clampOpacity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_OPACITY;
  return Math.min(1, Math.max(0, value));
}
