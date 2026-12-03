// 피처폰 글자 입력(규격 13.8): 천지인 한글 · 영문 반복 누르기 · 숫자. 화면 없는 엔진 — text-input.js 가 그린다.
// 한글은 누른 자모(자음 · 획 ㅣㆍㅡ)를 모아 두고 처음부터 다시 조합한다: 지우기는 마지막 자모 · 획 하나, 같은 자음 키를 다시 누르면 다음 글자(ㄱ→ㅋ→ㄲ).

export const MODES = Object.freeze(["ko", "en", "EN", "num"]);
export const CYCLE_MS = 1200;

const CONSONANT_KEYS = { 4: "ㄱㅋㄲ", 5: "ㄴㄹ", 6: "ㄷㅌㄸ", 7: "ㅂㅍㅃ", 8: "ㅅㅎㅆ", 9: "ㅈㅊㅉ", 0: "ㅇㅁ" };
const STROKE_KEYS = { 1: "I", 2: "D", 3: "E" };
const LETTER_KEYS = { 1: ".,?!-'@1", 2: "abc2", 3: "def3", 4: "ghi4", 5: "jkl5", 6: "mno6", 7: "pqrs7", 8: "tuv8", 9: "wxyz9", 0: " 0" };

const CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
const JUNG = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ";
const JONG = ["", "ㄱ", "ㄲ", "ㄳ", "ㄴ", "ㄵ", "ㄶ", "ㄷ", "ㄹ", "ㄺ", "ㄻ", "ㄼ", "ㄽ", "ㄾ", "ㄿ", "ㅀ", "ㅁ", "ㅂ", "ㅄ", "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ"];
const PAIR = { ㄱㅅ: "ㄳ", ㄴㅈ: "ㄵ", ㄴㅎ: "ㄶ", ㄹㄱ: "ㄺ", ㄹㅁ: "ㄻ", ㄹㅂ: "ㄼ", ㄹㅅ: "ㄽ", ㄹㅌ: "ㄾ", ㄹㅍ: "ㄿ", ㄹㅎ: "ㅀ", ㅂㅅ: "ㅄ" };
const VOWEL = {
  I: "ㅣ", E: "ㅡ", ID: "ㅏ", IDD: "ㅑ", IDI: "ㅐ", IDDI: "ㅒ", DI: "ㅓ", DDI: "ㅕ", DII: "ㅔ", DDII: "ㅖ",
  DE: "ㅗ", DDE: "ㅛ", DEI: "ㅚ", DEID: "ㅘ", DEIDI: "ㅙ", ED: "ㅜ", EDD: "ㅠ", EDI: "ㅟ", EDDI: "ㅝ", EDDII: "ㅞ", EI: "ㅢ",
};
const PARTIAL = { D: "ㆍ", DD: "‥" };

function syllable(s) {
  const vowel = VOWEL[s.vs];
  if (s.cho && vowel) {
    const jong = s.jong.length === 2 ? PAIR[s.jong.join("")] : s.jong[0] ?? "";
    return String.fromCharCode(0xac00 + (CHO.indexOf(s.cho) * 21 + JUNG.indexOf(vowel)) * 28 + JONG.indexOf(jong));
  }
  return (s.cho ?? "") + (vowel ?? PARTIAL[s.vs] ?? "") + s.jong.join("");
}

/** 자모 목록 → 글. 자음 {c}, 획 {s: I·D·E}. */
export function compose(tokens) {
  const out = [];
  let cur = null;
  const flush = () => {
    if (cur) out.push(syllable(cur));
    cur = null;
  };
  for (const t of tokens) {
    if (t.c) {
      const c = t.c;
      if (cur && cur.cho && VOWEL[cur.vs] && !cur.jong.length && JONG.includes(c)) cur.jong = [c];
      else if (cur && cur.cho && VOWEL[cur.vs] && cur.jong.length === 1 && PAIR[cur.jong[0] + c]) cur.jong.push(c);
      else {
        flush();
        cur = { cho: c, vs: "", jong: [] };
      }
      continue;
    }
    const s = t.s;
    if (cur && cur.jong.length) {
      const moved = cur.jong.pop();
      flush();
      cur = { cho: moved, vs: s, jong: [] };
    } else if (cur && (VOWEL[cur.vs + s] || PARTIAL[cur.vs + s] || (!cur.vs && (VOWEL[s] || PARTIAL[s])))) {
      cur.vs += s;
    } else {
      flush();
      cur = { cho: null, vs: s, jong: [] };
    }
  }
  flush();
  return out.join("");
}

let ksSet = null;
/** KS X 1001(EUC-KR 완성형) 글자 · 출력 가능한 ASCII 만 게임에 보낼 수 있다. */
export function sendable(ch) {
  const code = ch.codePointAt(0);
  if (code >= 0x20 && code < 0x7f) return true;
  if (!ksSet) {
    ksSet = new Set();
    const dec = new TextDecoder("euc-kr");
    for (let a = 0xa1; a <= 0xfe; a++) for (let b = 0xa1; b <= 0xfe; b++) ksSet.add(dec.decode(Uint8Array.of(a, b)));
    ksSet.delete("�");
  }
  return ksSet.has(ch);
}

/** EUC-KR 바이트 수(ASCII 1, 그 밖 2). */
export function byteLength(text) {
  let n = 0;
  for (const ch of text) n += ch.codePointAt(0) < 0x80 ? 1 : 2;
  return n;
}

export class PhoneInput {
  constructor({ text = "", mode = "ko", max = 0, maxChars = 0, modes = MODES, numeric = false } = {}) {
    this.modes = numeric ? ["num"] : modes.filter((m) => MODES.includes(m));
    if (!this.modes.length) this.modes = [...MODES];
    this.mode = this.modes.includes(mode) ? mode : this.modes[0];
    this.max = Math.max(0, max | 0);
    this.maxChars = Math.max(0, maxChars | 0);
    this.before = String(text);
    this.after = "";
    this.tokens = [];
    this.letter = null;
    this.lastKey = null;
    this.lastAt = 0;
  }

  get composing() {
    if (this.mode === "ko") return compose(this.tokens);
    return this.letter ? this.letter.ch : "";
  }

  get value() {
    return this.before + this.composing + this.after;
  }

  get cursor() {
    return this.before.length + this.composing.length;
  }

  /** 조합 중인 글자 [시작, 끝) — 마지막 한 글자(앞 글자는 받침 넘김 때만 바뀜), 화면이 선택으로 보여 줌. */
  get range() {
    const last = [...this.composing].pop() ?? "";
    return [this.cursor - last.length, this.cursor];
  }

  commit() {
    this.before += this.composing;
    this.tokens = [];
    this.letter = null;
    this.lastKey = null;
  }

  setMode(mode) {
    if (!this.modes.includes(mode)) return false;
    this.commit();
    this.mode = mode;
    return true;
  }

  nextMode() {
    const i = this.modes.indexOf(this.mode);
    return this.setMode(this.modes[(i + 1) % this.modes.length]);
  }

  /** 키보드 · 붙여넣기로 바뀐 글을 그대로 받음(조합은 끝냄). */
  sync(value, cursor = value.length) {
    this.tokens = [];
    this.letter = null;
    this.lastKey = null;
    this.before = value.slice(0, cursor);
    this.after = value.slice(cursor);
  }

  fits(next) {
    return (!this.max || byteLength(next) <= this.max) && (!this.maxChars || [...next].length <= this.maxChars);
  }

  /** 폰 키 하나: "0"~"9" "*" "#" "clear" "left" "right". 처리했으면 true. now = 밀리초(같은 키 반복 판정). */
  key(name, now = 0) {
    const repeat = name === this.lastKey && now - this.lastAt <= CYCLE_MS;
    const snapshot = [this.before, this.after, this.tokens.map((t) => ({ ...t })), this.letter && { ...this.letter }, this.lastKey, this.lastAt];
    const done = this.apply(name, repeat, now);
    if (done && !this.fits(this.value)) {
      [this.before, this.after, this.tokens, this.letter, this.lastKey, this.lastAt] = snapshot;
      return false;
    }
    return done;
  }

  apply(name, repeat, now) {
    if (name === "*") return this.nextMode();
    if (name === "#") {
      this.commit();
      this.before += " ";
      return true;
    }
    if (name === "clear") {
      if (this.mode === "ko" && this.tokens.length) this.tokens.pop();
      else if (this.letter) this.letter = null;
      else if (this.before) this.before = [...this.before].slice(0, -1).join("");
      else return false;
      this.lastKey = null;
      return true;
    }
    if (name === "left" || name === "right") {
      const had = this.composing.length > 0;
      this.commit();
      if (had && name === "right") return true;
      if (name === "left" && this.before) {
        const chars = [...this.before];
        this.after = chars.pop() + this.after;
        this.before = chars.join("");
      } else if (name === "right" && this.after) {
        const chars = [...this.after];
        this.before += chars.shift();
        this.after = chars.join("");
      }
      return true;
    }
    if (!/^[0-9]$/.test(name)) return false;
    this.lastAt = now;
    if (this.mode === "num") {
      this.commit();
      this.before += name;
      return true;
    }
    if (this.mode === "en" || this.mode === "EN") {
      const set = LETTER_KEYS[name];
      const upper = (ch) => (this.mode === "EN" ? ch.toUpperCase() : ch);
      if (this.letter && repeat) this.letter.i = (this.letter.i + 1) % set.length;
      else {
        this.commit();
        this.letter = { i: 0 };
      }
      this.letter.ch = upper(set[this.letter.i]);
      this.lastKey = name;
      return true;
    }
    if (STROKE_KEYS[name]) {
      this.tokens.push({ s: STROKE_KEYS[name] });
      this.lastKey = null;
      return true;
    }
    const cycle = CONSONANT_KEYS[name];
    const last = this.tokens.at(-1);
    if (repeat && last?.c && last.key === name) last.c = cycle[(cycle.indexOf(last.c) + 1) % cycle.length];
    else this.tokens.push({ c: cycle[0], key: name });
    this.lastKey = name;
    return true;
  }

  /** 반복 누르기 시간이 지남: 영문 글자는 확정, 한글은 다음 같은 키가 새 자음. */
  tick(now) {
    if (this.lastKey && now - this.lastAt > CYCLE_MS) {
      this.lastKey = null;
      if (this.letter) this.commit();
    }
  }

  /** 보낼 수 없는 글자(KS X 1001 밖) 위치 목록. */
  invalid() {
    const bad = [];
    [...this.value].forEach((ch, i) => sendable(ch) || bad.push(i));
    return bad;
  }
}

/** 키패드 배치 안내(모드별 글자). */
export function keyLabels(mode) {
  const ko = { 1: "ㅣ", 2: "ㆍ", 3: "ㅡ", 4: "ㄱㅋ", 5: "ㄴㄹ", 6: "ㄷㅌ", 7: "ㅂㅍ", 8: "ㅅㅎ", 9: "ㅈㅊ", 0: "ㅇㅁ" };
  const out = {};
  for (const k of "1234567890") {
    if (mode === "ko") out[k] = ko[k];
    else if (mode === "num") out[k] = k;
    else {
      const set = LETTER_KEYS[k].replace(/[0-9]/g, "");
      out[k] = k === "0" ? "␣" : k === "1" ? ".,?!" : mode === "EN" ? set.toUpperCase() : set;
    }
  }
  return out;
}
