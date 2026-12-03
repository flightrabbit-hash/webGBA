import { PhoneInput, keyLabels, byteLength, sendable } from "./cheonjiin.js";

const ROLE_KEY = {
  num0: "0", num1: "1", num2: "2", num3: "3", num4: "4", num5: "5", num6: "6", num7: "7", num8: "8", num9: "9",
  star: "*", hash: "#", clear: "clear", left: "left", right: "right",
};
const GRID = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"];

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export class TextInputBox {
  constructor({ container, request, text = {}, onDone, touch = false }) {
    this.text = text;
    this.onDone = onDone;
    this.touch = touch;
    this.request = request;
    const numeric = request.numeric === true;
    this.engine = new PhoneInput({
      text: request.text ?? "",
      mode: numeric ? "num" : request.mode === "en" ? "en" : request.mode === "num" ? "num" : "ko",
      numeric,
      max: request.maxBytes | 0,
      maxChars: request.maxChars | 0,
    });
    if (/^[0-9]$/.test(request.key ?? "")) this.engine.key(request.key, performance.now());
    this.build(container);
    this.timer = setInterval(() => {
      const before = this.engine.value + this.engine.cursor;
      this.engine.tick(performance.now());
      if (before !== this.engine.value + this.engine.cursor) this.render();
    }, 150);
    this.render();
    if (!touch) this.field.focus({ preventScroll: true });
  }

  build(container) {
    const t = this.text;
    const root = make("div", "text-input");
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-label", t.title ?? "");
    const panel = make("div", "text-input__panel");
    const bar = make("div", "text-input__bar");
    this.modeNode = make("button", "text-input__mode");
    this.modeNode.type = "button";
    this.modeNode.title = t.modeTitle ?? "";
    this.countNode = make("span", "text-input__count");
    bar.append(this.modeNode, this.countNode);
    const field = make("input", "text-input__field");
    field.type = "text";
    field.spellcheck = false;
    field.autocomplete = "off";
    field.setAttribute("autocapitalize", "off");
    field.setAttribute("enterkeyhint", "done");
    if (this.touch) field.inputMode = "none";
    if (this.engine.maxChars) field.maxLength = this.engine.maxChars;
    this.field = field;
    this.note = make("div", "text-input__note");
    const keys = make("div", "text-input__keys");
    this.cells = new Map();
    for (const k of GRID) {
      const cell = make("button", "text-input__key");
      cell.type = "button";
      cell.dataset.key = k;
      cell.append(make("b", "", k), make("span", ""));
      keys.append(cell);
      this.cells.set(k, cell);
    }
    const actions = make("div", "text-input__actions");
    this.kbd = make("button", "text-input__kbd", t.keyboard ?? "⌨");
    this.kbd.type = "button";
    this.kbd.title = t.keyboardTitle ?? "";
    this.kbd.hidden = !this.touch;
    const cancel = make("button", "text-input__cancel", "CANCEL");
    cancel.type = "button";
    const ok = make("button", "text-input__ok", "OK");
    ok.type = "button";
    actions.append(this.kbd, cancel, ok);
    panel.append(bar, field, this.note, keys, actions);
    root.append(panel);
    this.root = root;

    const keep = (event) => event.preventDefault();
    for (const node of [this.modeNode, keys, actions]) node.addEventListener("pointerdown", keep);
    this.modeNode.addEventListener("click", () => this.press("*"));
    keys.addEventListener("click", (event) => {
      const cell = event.target.closest?.("[data-key]");
      if (cell) this.press(cell.dataset.key);
    });
    this.kbd.addEventListener("click", () => {
      field.inputMode = field.inputMode === "none" ? "text" : "none";
      field.blur();
      field.focus({ preventScroll: true });
    });
    cancel.addEventListener("click", () => this.finish(null));
    ok.addEventListener("click", () => this.submit());
    field.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === "Enter") {
        event.preventDefault();
        this.submit();
      } else if (event.key === "Escape") {
        event.preventDefault();
        this.finish(null);
      } else if (this.engine.composing) {
        this.engine.commit();
        field.setSelectionRange(this.engine.cursor, this.engine.cursor);
      }
    });
    field.addEventListener("keyup", (event) => event.stopPropagation());
    field.addEventListener("input", (event) => {
      if (event.isComposing) return;
      this.engine.sync(field.value, field.selectionStart ?? field.value.length);
      this.render(false);
    });
    field.addEventListener("compositionend", () => {
      this.engine.sync(field.value, field.selectionStart ?? field.value.length);
      this.render(false);
    });
    container.append(root);
  }

  /** 폰 키 role(webGBA 13.4) 하나. ok · soft2 = 확인 · 취소, soft1 · up = 모드. */
  key(role) {
    if (role === "ok") return this.submit();
    if (role === "soft2") return this.finish(null);
    if (role === "soft1" || role === "up") return this.press("*");
    const name = ROLE_KEY[role];
    if (name) this.press(name);
  }

  press(name) {
    if (!this.root) return;
    const done = this.engine.key(name, performance.now());
    if (!done && /^[0-9#]$/.test(name)) this.flash(this.text.full ?? "");
    this.render();
    if (!this.touch || document.activeElement === this.field) this.field.focus({ preventScroll: true });
  }

  flash(message) {
    this.note.textContent = message;
    this.note.dataset.on = "";
    clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => {
      this.note.textContent = "";
      delete this.note.dataset.on;
    }, 1600);
  }

  render(write = true) {
    const e = this.engine;
    const t = this.text;
    if (write) {
      this.field.value = e.value;
      const [start, end] = e.range;
      try {
        this.field.setSelectionRange(start, end);
      } catch {}
    }
    this.root.dataset.composing = e.composing ? "on" : "";
    this.modeNode.textContent = t[`mode_${e.mode}`] ?? e.mode;
    this.modeNode.disabled = e.modes.length < 2;
    const labels = keyLabels(e.mode);
    for (const [k, cell] of this.cells) {
      cell.lastChild.textContent = k === "*" ? (t.modeKey ?? "") : k === "#" ? (t.space ?? "") : labels[k];
      cell.disabled = k === "*" && e.modes.length < 2;
    }
    const value = e.value;
    const max = e.maxChars ? `/${e.maxChars}` : e.max ? `/${e.max}B` : "";
    this.countNode.textContent = `${e.maxChars || !e.max ? [...value].length : byteLength(value)}${max}`;
  }

  submit() {
    if (!this.root) return;
    this.engine.commit();
    const value = this.engine.value;
    this.render();
    if ([...value].some((ch) => !sendable(ch))) return this.flash(this.text.bad ?? "");
    if (!this.engine.fits(value)) return this.flash(this.text.full ?? "");
    this.finish(value);
  }

  finish(result) {
    if (!this.root) return;
    clearInterval(this.timer);
    clearTimeout(this.noteTimer);
    this.root.remove();
    this.root = null;
    const done = this.onDone;
    this.onDone = null;
    done?.(result);
  }

  get open() {
    return Boolean(this.root);
  }
}
