import { codeOf } from "./player.js";

export const HOTKEYS = Object.freeze([
  { id: "shot", code: "KeyS", web: true, exe: true },
  { id: "record", code: "KeyV", web: false, exe: true },
  { id: "pause", code: "KeyP", web: true, exe: true },
  { id: "fast", code: "KeyF", web: true, exe: true },
  { id: "mute", code: "KeyM", web: true, exe: true },
  { id: "full", code: "Enter", web: true, exe: false },
  { id: "menu", code: "KeyG", web: true, exe: true },
  { id: "stateLoad", digits: true, shift: false, web: true, exe: true },
  { id: "stateSave", digits: true, shift: true, web: true, exe: true },
  { id: "list", code: "KeyH", web: true, exe: true },
]);

export const MOD_CODES = Object.freeze(["ControlLeft", "ControlRight", "AltLeft", "AltRight", "MetaLeft", "MetaRight", "OSLeft", "OSRight"]);
export const isModCode = (code) => MOD_CODES.includes(code);

const DIGIT_RE = /^(?:Digit|Numpad)([1-9])$/;

export function hotkeysFor(where) {
  return HOTKEYS.filter((entry) => entry[where]);
}

export function matchHotkey(event, where) {
  if (!event || event.isComposing || !(event.ctrlKey || event.metaKey) || !event.altKey || event.getModifierState?.("AltGraph")) return null;
  const code = codeOf(event);
  for (const entry of HOTKEYS) {
    if (!entry[where]) continue;
    if (entry.digits) {
      const m = DIGIT_RE.exec(code);
      if (m && Boolean(event.shiftKey) === entry.shift) return { id: entry.id, slot: Number(m[1]) };
      continue;
    }
    if (code === entry.code && !event.shiftKey) return { id: entry.id };
  }
  return null;
}

export const isMac = () => /Mac|iPhone|iPad|iPod/.test(globalThis.navigator?.platform ?? "") || /Mac OS X/.test(globalThis.navigator?.userAgent ?? "");

export function hotkeyText(entry, { mac = false, enter = "Enter" } = {}) {
  const head = mac ? ["⌃", "⌥"] : ["Ctrl", "Alt"];
  const keys = [...head];
  if (entry.shift) keys.push(mac ? "⇧" : "Shift");
  const tail = entry.digits ? "1~9" : entry.code === "Enter" ? enter : entry.code.replace(/^Key/, "");
  return mac ? `${keys.join("")}${tail}` : [...keys, tail].join("+");
}

export function modBound(keys) {
  for (const list of Object.values(keys ?? {})) if (Array.isArray(list) && list.some(isModCode)) return true;
  return false;
}
