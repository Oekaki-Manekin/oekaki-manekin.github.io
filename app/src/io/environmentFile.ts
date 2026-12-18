import type { PoseData, PropInstanceData } from "../posing/PoseSerializer";
import type { BodyShapeParams } from "../config/bodyShapeDefs";
import type { CameraState } from "../scene/SceneManager";
import type { ShadingMode } from "../scene/DisplayModeMaterials";
import type { CanvasFramePresetId } from "../ui/CanvasFrameOverlay";

// 「環境を保存」(2026-12-18、ユーザー要望)のファイル形式。
// ポーズファイル(PoseSerializer.ts、1キャラクター分)とは別に、作業中のシーン全体
// (全キャラクター・小物・ライティング・表示設定・カメラ)を1つのJSONにまとめる。
// VRMファイル本体は含めない(数十MBになるため)。ファイル名だけ記録し、読み込み時に選び直してもらう。

/** ポーズファイル等と取り違えたときに判別するための識別子。 */
export const ENVIRONMENT_FILE_KIND = "oekaki-manekin-environment";
export const ENVIRONMENT_FORMAT_VERSION = 1;

export type EnvironmentCharacterKind = "mannequin" | "vrm";

export interface EnvironmentCharacter {
  /** 保存時のスロットID。小物の持たせ先(attachedCharacterId)との対応づけにだけ使う。 */
  slotId: string;
  kind: EnvironmentCharacterKind;
  /** VRMのとき、読み込んだファイル名(選び直しの案内に使う)。 */
  vrmFileName?: string;
  visible: boolean;
  /** character.rootの位置(スロットの配置位置、マネキンは黄ハンドルの移動もここ)。 */
  rootPosition: [number, number, number];
  /** 向きスライダーの値(度)。 */
  rootRotationYDeg: number;
  /** VRMのみ。黄ハンドルで動かす体の実位置(character.matrixRoot)。 */
  matrixRootPosition?: [number, number, number];
  pose: PoseData;
  bodyShape: BodyShapeParams;
}

/** パネルの「カメラ・表示」「ライティング」の設定値。 */
export interface EnvironmentDisplaySettings {
  grid: boolean;
  /** "#rrggbb" */
  backgroundColor: string;
  outline: boolean;
  outlineSolid: boolean;
  outlineStrength: number;
  eyeLevel: boolean;
  groundContact: boolean;
  shadingMode: ShadingMode;
  canvasFrame: {
    visible: boolean;
    presetId: CanvasFramePresetId;
    swapped: boolean;
    customWidth: number;
    customHeight: number;
  };
  light: {
    azimuthDeg: number;
    elevationDeg: number;
    markerVisible: boolean;
    shadow: boolean;
  };
}

export interface EnvironmentFile {
  kind: typeof ENVIRONMENT_FILE_KIND;
  formatVersion: number;
  savedAt: string;
  /** 保存時に選択していたキャラクターのスロットID。 */
  activeSlotId: string;
  characters: EnvironmentCharacter[];
  props: PropInstanceData[];
  camera: CameraState;
  display: EnvironmentDisplaySettings;
}

function isVec3(v: unknown): v is [number, number, number] {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isFinite(n));
}

/**
 * 読み込んだJSONを検証して環境ファイルとして返す。形式が違えば理由つきで例外を投げる。
 * 表示設定は欠けた項目があっても読めるよう、ここでは「オブジェクトであること」だけを見て、
 * 不足分は読み込み側(PanelUI.applyDisplaySettings)が現在値で補う。
 */
export function parseEnvironmentFile(raw: unknown): EnvironmentFile {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("環境ファイルの形式が正しくありません");
  }
  const obj = raw as Partial<EnvironmentFile> & { pose?: unknown };
  if (obj.kind !== ENVIRONMENT_FILE_KIND) {
    if ("pose" in obj) {
      throw new Error("これはポーズファイルです。「ポーズを読込」から読み込んでください");
    }
    throw new Error("環境ファイルの形式が正しくありません");
  }
  const formatVersion = typeof obj.formatVersion === "number" ? obj.formatVersion : 1;
  if (formatVersion > ENVIRONMENT_FORMAT_VERSION) {
    throw new Error(`この環境ファイルは新しい形式(v${formatVersion})です。アプリを更新してください。`);
  }
  if (!Array.isArray(obj.characters) || obj.characters.length === 0) {
    throw new Error("環境ファイルにキャラクターの情報がありません");
  }
  for (const c of obj.characters) {
    if (
      typeof c !== "object" ||
      c === null ||
      typeof c.slotId !== "string" ||
      (c.kind !== "mannequin" && c.kind !== "vrm") ||
      typeof c.pose !== "object" ||
      c.pose === null ||
      !isVec3(c.rootPosition)
    ) {
      throw new Error("環境ファイルのキャラクター情報が壊れています");
    }
  }
  const camera = obj.camera;
  if (!camera || !isVec3(camera.position) || !isVec3(camera.target) || typeof camera.focalLength !== "number") {
    throw new Error("環境ファイルのカメラ情報が壊れています");
  }
  return {
    kind: ENVIRONMENT_FILE_KIND,
    formatVersion: ENVIRONMENT_FORMAT_VERSION,
    savedAt: typeof obj.savedAt === "string" ? obj.savedAt : "",
    activeSlotId: typeof obj.activeSlotId === "string" ? obj.activeSlotId : obj.characters[0].slotId,
    characters: obj.characters,
    props: Array.isArray(obj.props) ? obj.props : [],
    camera,
    display: (typeof obj.display === "object" && obj.display !== null ? obj.display : {}) as EnvironmentDisplaySettings,
  };
}
