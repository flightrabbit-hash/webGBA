// 천지인 · 영문 반복 누르기 · 숫자 엔진(js/core/cheonjiin.js) 단위 시험. node tools/test/cheonjiin.mjs
import assert from "node:assert/strict";
import { PhoneInput, compose, sendable, byteLength, CYCLE_MS } from "../../src-bundle/src/js/core/cheonjiin.js";

let fails = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    fails++;
    console.log(`FAIL ${name}: ${error.message}`);
  }
}

/** 키 문자열을 차례로(빠르게 = 같은 키 반복). "|" = 반복 시간 지남, ">" = 오른쪽(끊기), "<" = 지우기. */
function typed(keys, options = {}) {
  const p = new PhoneInput(options);
  let now = 1000;
  for (const k of keys) {
    if (k === "|") {
      now += CYCLE_MS + 1;
      p.tick(now);
      continue;
    }
    now += 100;
    p.key(k === ">" ? "right" : k === "<" ? "clear" : k === "*" ? "*" : k === "#" ? "#" : k, now);
  }
  return p;
}

const ko = (keys) => typed(keys).value;

check("기본 · 받침", () => {
  assert.equal(ko("412"), "가");
  assert.equal(ko("4124"), "각");
  assert.equal(ko("41241"), "가기");
  assert.equal(ko("0123"), "아ㅡ");
});
check("홍길동", () => assert.equal(ko("8823041556230"), "홍길동"));
check("겹받침(닭 · 않 · 값 · 삶 · 읽)", () => {
  assert.equal(ko("612554"), "닭");
  assert.equal(ko("012588"), "않");
  assert.equal(ko("0125588"), "앓");
  assert.equal(ko("41278"), "값");
  assert.equal(ko("8125500"), "삶");
  assert.equal(ko("01554"), "읽");
});
check("겹받침 뒤 모음 = 둘째 자음이 넘어감(닭이 · 앉아)", () => {
  assert.equal(ko("6125541"), "달기");
  assert.equal(ko("0125912"), "안자");
});
check("쌍자음(까 · 따 · 빠 · 싸 · 짜 · 있)", () => {
  assert.equal(ko("44412"), "까");
  assert.equal(ko("66612"), "따");
  assert.equal(ko("77712"), "빠");
  assert.equal(ko("88812"), "싸");
  assert.equal(ko("99912"), "짜");
  assert.equal(ko("01888"), "있");
});
check("ㄸ ㅃ ㅉ 는 받침이 안 됨", () => assert.equal(ko("01666"), "이ㄸ"));
check("모음 조합", () => {
  const cases = { "0122": "야", "0221": "여", "0223": "요", "0322": "유", "0121": "애", "0211": "에", "01221": "얘", "02211": "예", "0231": "외", "02312": "와", "023121": "왜", "0321": "위", "03221": "워", "032211": "웨", "031": "의", "023": "오", "032": "우", "021": "어", "03": "으", "01": "이" };
  for (const [keys, want] of Object.entries(cases)) assert.equal(ko(keys), want, keys);
});
check("같은 키 자음 두 번 = 시간 지남 또는 오른쪽", () => {
  assert.equal(ko("4|4"), "ㄱㄱ");
  assert.equal(ko("4>4"), "ㄱㄱ");
  assert.equal(ko("44"), "ㅋ");
  assert.equal(ko("412>412"), "가가");
});
check("지우기 = 자모 · 획 하나씩, 조합 없으면 글자", () => {
  assert.equal(ko("412<"), "기");
  assert.equal(ko("4124<"), "가");
  assert.equal(ko("412><"), "");
  const p = typed("412", { text: "홍" });
  assert.equal(p.value, "홍가");
});
check("영문 반복 누르기 · 대문자 · 시간", () => {
  assert.equal(typed("*44|33|555|555|666", {}).value, "hello");
  assert.equal(typed("**2|22|222", {}).value, "ABC");
  assert.equal(typed("*7777", {}).value, "s");
  assert.equal(typed("*77777", {}).value, "7");
});
check("숫자 · 띄어쓰기 · 모드 차례", () => {
  const p = typed("***123#4");
  assert.equal(p.mode, "num");
  assert.equal(p.value, "123 4");
  p.key("*", 99999);
  assert.equal(p.mode, "ko");
  assert.equal(new PhoneInput({ numeric: true }).modes.join(), "num");
});
check("최대 길이(바이트 · 글자 수)", () => {
  assert.equal(typed("412412412", { max: 4 }).value, "가각");
  assert.equal(typed("412412412", { maxChars: 2 }).value, "가각");
  assert.equal(typed("*2|2|2", { maxChars: 2 }).value, "aa");
});
check("커서 왼쪽에 넣기", () => {
  const p = typed("412412");
  p.key("left", 1);
  p.key("left", 2);
  p.key("5", 3);
  p.key("1", 4);
  p.key("2", 5);
  assert.equal(p.value, "나가가");
});
check("보낼 수 있는 글자(KS X 1001)", () => {
  assert.ok(sendable("가") && sendable("a") && sendable(" ") && sendable("홍"));
  assert.ok(!sendable("뷁") && !sendable("똠"));
  assert.equal(byteLength("가a"), 3);
  assert.equal(compose([{ c: "ㄱ" }, { s: "D" }]), "ㄱㆍ");
});

console.log(fails ? `${fails}개 실패` : "모두 통과");
process.exit(fails ? 1 : 0);
