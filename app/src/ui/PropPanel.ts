import { PROP_DEFS, PROP_ORDER, type PropTypeId } from "../config/propDefs";
import type { Side } from "../config/boneDefs";
import { getPropBaseSizeMeters, type PropInstance, type GizmoMode } from "../posing/PropController";

export interface PropPanelCallbacks {
  onAddProp(typeId: PropTypeId): void;
  onSelectProp(id: string | null): void;
  onDeleteProp(id: string): void;
  onAttachProp(id: string, side: Side): void;
  onDetachProp(id: string): void;
  onSetGizmoMode(mode: GizmoMode): void;
  /** "#rrggbb"形式のカラーピッカー値。小物の全パーツへ一括適用する。ドラッグ中も逐次呼ばれる。 */
  onSetPropColor(id: string, hexString: string): void;
  /** 寸法(cm)の確定値から求めた拡大率。入力確定(change)ごとに1回呼ばれる=Undo1回分。 */
  onSetPropScale(id: string, scale: [number, number, number]): void;
  /** 表示/非表示の切替(一覧の👁ボタン)。 */
  onSetPropHidden(id: string, hidden: boolean): void;
  /** ロックの切替(一覧の🔒ボタン)。 */
  onSetPropLocked(id: string, locked: boolean): void;
}

const SIZE_AXES: { label: string }[] = [{ label: "幅 cm" }, { label: "高さ cm" }, { label: "奥行 cm" }];
/** 入力できる最小寸法(cm)。0以下はメッシュが潰れる/裏返るため受け付けない。 */
const MIN_SIZE_CM = 0.1;

function formatCm(value: number): string {
  return value.toFixed(1);
}

const GIZMO_MODES: { mode: GizmoMode; label: string }[] = [
  { mode: "translate", label: "移動" },
  { mode: "rotate", label: "回転" },
  { mode: "scale", label: "拡大縮小" },
];

/** 小物(プロップ)の追加・一覧・持たせる/外す・自由配置ギズモモード切替UI。 */
export class PropPanel {
  readonly element: HTMLElement;
  private typeSelect: HTMLSelectElement;
  private listEl: HTMLElement;
  private actionsEl: HTMLElement;
  /** 寸法欄の「比率を固定」。小物を選び直しても保持する(既定ON)。 */
  private lockSizeRatio = true;
  /** 表示中の寸法欄(選択中の小物が無ければnull)。ギズモの拡大縮小に追従させるために保持する。 */
  private sizeFields: { instance: PropInstance; inputs: HTMLInputElement[] } | null = null;

  constructor(private callbacks: PropPanelCallbacks) {
    this.element = document.createElement("div");

    const addRow = document.createElement("div");
    addRow.className = "finger-panel__save";
    this.typeSelect = document.createElement("select");
    for (const typeId of PROP_ORDER) {
      const opt = document.createElement("option");
      opt.value = typeId;
      opt.textContent = PROP_DEFS[typeId].label;
      this.typeSelect.appendChild(opt);
    }
    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.textContent = "追加";
    addBtn.addEventListener("click", () => {
      callbacks.onAddProp(this.typeSelect.value as PropTypeId);
    });
    addRow.appendChild(this.typeSelect);
    addRow.appendChild(addBtn);
    this.element.appendChild(addRow);

    this.listEl = document.createElement("div");
    this.listEl.className = "prop-list";
    this.element.appendChild(this.listEl);

    this.actionsEl = document.createElement("div");
    this.element.appendChild(this.actionsEl);
  }

  refresh(instances: readonly PropInstance[], selectedId: string | null, gizmoMode: GizmoMode): void {
    this.listEl.replaceChildren();
    if (instances.length === 0) {
      const empty = document.createElement("div");
      empty.className = "model-status";
      empty.textContent = "配置した小物はありません。";
      this.listEl.appendChild(empty);
    } else {
      const typeSeq = new Map<PropTypeId, number>();
      for (const instance of instances) {
        const seq = (typeSeq.get(instance.typeId) ?? 0) + 1;
        typeSeq.set(instance.typeId, seq);

        const row = document.createElement("div");
        row.className = "prop-list__row";

        const selectBtn = document.createElement("button");
        selectBtn.type = "button";
        selectBtn.className = "joint-list__item" + (instance.id === selectedId ? " prop-list__item--active" : "");
        const stateLabel = instance.attachedTo === "left" ? "(左手)" : instance.attachedTo === "right" ? "(右手)" : "";
        selectBtn.textContent = `${PROP_DEFS[instance.typeId].label} ${seq} ${stateLabel}`.trim();
        selectBtn.addEventListener("click", () => this.callbacks.onSelectProp(instance.id));
        row.appendChild(selectBtn);

        // 表示/非表示・ロック(2026-12-21、ユーザー要望)。押すたびに切り替わるトグル。
        // 状態は「押されている(--on)=非表示/ロック中」で表し、ツールチップで現在の状態を言葉でも示す。
        const hideBtn = document.createElement("button");
        hideBtn.type = "button";
        hideBtn.className = "prop-list__toggle" + (instance.hidden ? " prop-list__toggle--on" : "");
        hideBtn.textContent = "👁";
        hideBtn.title = instance.hidden ? "非表示中(クリックで表示)" : "表示中(クリックで非表示)";
        hideBtn.setAttribute("aria-pressed", String(instance.hidden));
        hideBtn.addEventListener("click", () => this.callbacks.onSetPropHidden(instance.id, !instance.hidden));
        row.appendChild(hideBtn);

        const lockBtn = document.createElement("button");
        lockBtn.type = "button";
        lockBtn.className = "prop-list__toggle" + (instance.locked ? " prop-list__toggle--on" : "");
        lockBtn.textContent = "🔒";
        lockBtn.title = instance.locked ? "ロック中(クリックで解除)" : "ロックなし(クリックでロック)";
        lockBtn.setAttribute("aria-pressed", String(instance.locked));
        lockBtn.addEventListener("click", () => this.callbacks.onSetPropLocked(instance.id, !instance.locked));
        row.appendChild(lockBtn);

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "finger-preset-chip__delete";
        delBtn.textContent = "×";
        delBtn.title = "削除";
        delBtn.addEventListener("click", () => this.callbacks.onDeleteProp(instance.id));
        row.appendChild(delBtn);

        this.listEl.appendChild(row);
      }
    }

    this.renderActions(instances.find((i) => i.id === selectedId) ?? null, gizmoMode);
  }

  private renderActions(selected: PropInstance | null, gizmoMode: GizmoMode): void {
    this.actionsEl.replaceChildren();
    this.sizeFields = null;
    if (!selected) return;

    // 色は持たせ中・自由配置中どちらでも変更できるようにする(2026-07-27、ユーザー要望)。
    // 複数パーツで色が異なる小物(剣の柄・鍔・刀身等)では、既定表示は先頭パーツの色を代表値とする。
    const colorRow = document.createElement("div");
    colorRow.className = "slider-row";
    const colorLabelText = document.createElement("span");
    colorLabelText.textContent = "色";
    const colorInput = document.createElement("input");
    colorInput.type = "color";
    const currentColor = selected.colorOverride ?? PROP_DEFS[selected.typeId].parts[0].color;
    colorInput.value = `#${currentColor.toString(16).padStart(6, "0")}`;
    colorInput.addEventListener("input", () => {
      this.callbacks.onSetPropColor(selected.id, colorInput.value);
    });
    colorRow.appendChild(colorLabelText);
    colorRow.appendChild(colorInput);
    this.actionsEl.appendChild(colorRow);

    // 寸法(cm)の数値入力(2026-12-18、ユーザー要望)。ギズモの拡大縮小とは別に実寸で指定できる。
    // 持たせ中でも使える(ギズモは自由配置中しか出ないため、持たせた小物のサイズはここでしか変えられない)。
    this.renderSizeFields(selected);

    // ロック中・非表示中は動かす操作(持たせる/外す/ギズモ)を出さない。色と寸法は変えられる。
    if (selected.locked || selected.hidden) {
      const note = document.createElement("div");
      note.className = "model-status";
      note.textContent = selected.locked
        ? "ロック中です。動かすときは一覧の🔒で解除してください。"
        : "非表示中です。動かすときは一覧の👁で表示してください。";
      this.actionsEl.appendChild(note);
      return;
    }

    if (selected.attachedTo) {
      const row = document.createElement("div");
      row.className = "button-row";
      const detachBtn = document.createElement("button");
      detachBtn.type = "button";
      detachBtn.textContent = "外す";
      detachBtn.addEventListener("click", () => this.callbacks.onDetachProp(selected.id));
      row.appendChild(detachBtn);
      this.actionsEl.appendChild(row);
      return;
    }

    const holdRow = document.createElement("div");
    holdRow.className = "button-row";
    const leftBtn = document.createElement("button");
    leftBtn.type = "button";
    leftBtn.textContent = "左手に持たせる";
    leftBtn.addEventListener("click", () => this.callbacks.onAttachProp(selected.id, "left"));
    const rightBtn = document.createElement("button");
    rightBtn.type = "button";
    rightBtn.textContent = "右手に持たせる";
    rightBtn.addEventListener("click", () => this.callbacks.onAttachProp(selected.id, "right"));
    holdRow.appendChild(leftBtn);
    holdRow.appendChild(rightBtn);
    this.actionsEl.appendChild(holdRow);

    const gizmoTitle = document.createElement("div");
    gizmoTitle.className = "joint-list__group-title";
    gizmoTitle.textContent = "自由配置の操作";
    this.actionsEl.appendChild(gizmoTitle);

    const gizmoRow = document.createElement("div");
    gizmoRow.className = "button-row";
    for (const { mode, label } of GIZMO_MODES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = label;
      if (mode === gizmoMode) btn.classList.add("button--active");
      btn.addEventListener("click", () => this.callbacks.onSetGizmoMode(mode));
      gizmoRow.appendChild(btn);
    }
    this.actionsEl.appendChild(gizmoRow);
  }

  /** 選択中の小物の現在の実寸(cm、[幅, 高さ, 奥行])。拡大率×拡大率1のときの外形寸法。 */
  private currentSizeCm(instance: PropInstance): [number, number, number] {
    const base = getPropBaseSizeMeters(instance.typeId);
    const s = instance.object.scale;
    return [base[0] * s.x * 100, base[1] * s.y * 100, base[2] * s.z * 100];
  }

  private renderSizeFields(selected: PropInstance): void {
    const title = document.createElement("div");
    title.className = "joint-list__group-title";
    title.textContent = "寸法";
    this.actionsEl.appendChild(title);

    const row = document.createElement("div");
    row.className = "inspector__row";
    const inputs: HTMLInputElement[] = [];
    const current = this.currentSizeCm(selected);
    SIZE_AXES.forEach(({ label }, axis) => {
      const wrap = document.createElement("label");
      wrap.className = "inspector__field";
      const span = document.createElement("span");
      span.textContent = label;
      const input = document.createElement("input");
      input.type = "number";
      input.step = "0.1";
      input.min = String(MIN_SIZE_CM);
      input.value = formatCm(current[axis]);
      // inputではなくchange(Enter・フォーカス移動・スピンボタンで確定)で反映する。
      // 打鍵途中の「1」「12」のような中間値でモデルが跳ねず、Undoも確定1回につき1回分になる。
      input.addEventListener("change", () => this.commitSize(selected, axis, inputs));
      wrap.appendChild(span);
      wrap.appendChild(input);
      row.appendChild(wrap);
      inputs.push(input);
    });
    this.actionsEl.appendChild(row);

    const lockLabel = document.createElement("label");
    lockLabel.className = "checkbox-row";
    const lockCheckbox = document.createElement("input");
    lockCheckbox.type = "checkbox";
    lockCheckbox.checked = this.lockSizeRatio;
    lockCheckbox.addEventListener("change", () => {
      this.lockSizeRatio = lockCheckbox.checked;
    });
    lockLabel.appendChild(lockCheckbox);
    lockLabel.appendChild(document.createTextNode("比率を固定"));
    this.actionsEl.appendChild(lockLabel);

    this.sizeFields = { instance: selected, inputs };
  }

  private commitSize(selected: PropInstance, changedAxis: number, inputs: HTMLInputElement[]): void {
    const before = this.currentSizeCm(selected);
    const typed = Number(inputs[changedAxis].value);
    if (!Number.isFinite(typed) || typed < MIN_SIZE_CM) {
      // 不正値・下限未満は受け付けず、表示を現在値へ戻す(黙って0に潰すと小物が消えて見えるため)。
      inputs[changedAxis].value = formatCm(before[changedAxis]);
      return;
    }
    const next: [number, number, number] = [...before];
    if (this.lockSizeRatio && before[changedAxis] > 0) {
      const factor = typed / before[changedAxis];
      for (let axis = 0; axis < 3; axis++) next[axis] = before[axis] * factor;
    } else {
      next[changedAxis] = typed;
    }
    const base = getPropBaseSizeMeters(selected.typeId);
    const scale: [number, number, number] = [
      next[0] / 100 / base[0],
      next[1] / 100 / base[1],
      next[2] / 100 / base[2],
    ];
    this.callbacks.onSetPropScale(selected.id, scale);
    this.updateSizeDisplay();
  }

  /**
   * 寸法欄の表示を小物の現在の拡大率に合わせ直す(ギズモで拡大縮小した直後・Undo後など)。
   * 入力中の欄(フォーカスがある欄)は書き換えない(打鍵中の値が消えるため)。
   */
  updateSizeDisplay(): void {
    if (!this.sizeFields) return;
    const { instance, inputs } = this.sizeFields;
    const current = this.currentSizeCm(instance);
    inputs.forEach((input, axis) => {
      if (document.activeElement === input) return;
      input.value = formatCm(current[axis]);
    });
  }
}
