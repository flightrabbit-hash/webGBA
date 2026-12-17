// webGBA 의 mGBA 코어: 빨리 감기 중 BGM 1배속(설계 45절).
// ff-bgm1x 공용 모듈(core/third_party/ff-bgm1x, MPL-2.0, 고치지 않음)의 BgmMultiMirror 로 게임의 MP2K 음악 플레이어를 따라
// 같은 곡을 롬에서 읽어 실제 시간으로 연주하고, 원본 음악 트랙은 게임 메모리의 트랙 볼륨을 0 으로(그 곡이 쓰는 PSG 채널은
// 코어 출력에서) 끈다. 효과음 · 울음소리는 원본 그대로(효과음 1배속 끔).
// 호스트 규약(Web_BgmPace · Web_GetBgmBuffer · Web_GetBgmCount, 포트와 같음): pace = 호스트가 게임 소리를 줄이는 비율 x 256,
// 256 = 설정 켬 · 1배속, 0 = 설정 끔. 켜져 있는 동안은 1배속에도 대신 연주한다 — 재생기는 곡을 처음부터만 시작할 수 있어,
// 빨리 감기 때만 대신 연주하면 켜고 끌 때마다 곡이 처음부터 다시 나온다(ff-bgm1x 도 기능이 켜져 있으면 늘 대신 연주).
// 끌 때(0)는 모듈의 releaseMute 그대로 게임 곡을 처음부터 다시 시작시킨다. MP2K 가 아닌 게임 · GB/GBC 는 아무것도 하지 않는다.
#include "webgba_bgm.h"

#include <emscripten/emscripten.h>

#include <memory>
#include <vector>

#include <mgba/core/core.h>

#include "bgm_mirror.h"
#include "mp2k_engine.h"
#include "rom.h"

namespace {

constexpr double kFrameRate = 16777216.0 / 280896.0;
constexpr int kCap = 4096;
// 재생기 출력 1.0 = GBA 믹서 512 단위. mGBA 는 (단위 x 볼륨 0x100 x 3) >> 4 로 int16 을 만들고 이 코어는 int16 / 32768 을 낸다
constexpr float kGain = 512.0f * 0x100 * 3.0f / 16.0f / 32768.0f;

struct CoreBus final : GbaBus {
	explicit CoreBus(mCore* c) : core(c) {}
	mCore* core;
	uint8_t r8(uint32_t a) override { return (uint8_t) core->busRead8(core, a); }
	uint16_t r16(uint32_t a) override { return (uint16_t) core->busRead16(core, a); }
	uint32_t r32(uint32_t a) override { return core->busRead32(core, a); }
	void w8(uint32_t a, uint8_t v) override { core->busWrite8(core, a, v); }
};

mCore* sCore = nullptr;
const uint8_t* sRomData = nullptr;
size_t sRomLen = 0;
Rom sRom;
bool sLoaded = false;
std::vector<MPlayTableCandidate> sCands;
std::unique_ptr<BgmMultiMirror> sMirror;
uint32_t sPace = 0;
bool sMuting = false;
uint64_t sFrame = 0;
double sAcc = 0;
int sRate = 48000;
uint8_t sPsg = 0;
float sOut[kCap * 2];
int sCount = 0;
uint32_t sState[4];

void applyPsg(uint8_t mask) {
	if (!sCore || mask == sPsg) {
		return;
	}
	for (int i = 0; i < 4; ++i) {
		const bool want = (mask >> i) & 1;
		if (want != (bool) ((sPsg >> i) & 1)) {
			sCore->enableAudioChannel(sCore, (size_t) i, !want);
		}
	}
	sPsg = mask;
}

// 처음 켜질 때 한 번: 롬 사본과 곡 플레이어 표 후보. MP2K 가 아니면(후보 없음) 사본을 버리고 다시 보지 않는다
bool ensureLoaded() {
	if (sLoaded) {
		return !sCands.empty();
	}
	sLoaded = true;
	if (!sRomData || !sRomLen || !sRom.loadFromMemory(sRomData, sRomLen)) {
		return false;
	}
	sCands = findMPlayTables(sRom);
	if (sCands.empty()) {
		std::vector<uint8_t>().swap(sRom.data);
		return false;
	}
	sMirror.reset(new BgmMultiMirror(&sRom));
	sMirror->setSfx1x(false);
	EngineConfig cfg;
	cfg.outRate = sRate;
	sMirror->configure(cfg);
	return true;
}

void release() {
	if (sMirror && sCore && sMuting && sMirror->located()) {
		CoreBus bus(sCore);
		sMirror->releaseMute(bus);
	} else if (sMirror) {
		sMirror->stopAll();
	}
	sMuting = false;
	applyPsg(0);
}

}  // namespace

extern "C" {

void webgbaBgmLoad(struct mCore* core, const uint8_t* rom, size_t size, int gb) {
	webgbaBgmUnload();
	if (gb) {
		return;
	}
	sCore = core;
	sRomData = rom;
	sRomLen = size;
}

void webgbaBgmUnload(void) {
	sMirror.reset();
	sCands.clear();
	std::vector<uint8_t>().swap(sRom.data);
	sLoaded = false;
	sCore = nullptr;
	sRomData = nullptr;
	sRomLen = 0;
	sMuting = false;
	sPsg = 0;
	sFrame = 0;
	sAcc = 0;
	sCount = 0;
}

void webgbaBgmReset(void) {
	if (sMirror) {
		sMirror->reset();
	}
	sMuting = false;
	sAcc = 0;
	sCount = 0;
	applyPsg(0);
}

void webgbaBgmRate(int rate) {
	if (rate <= 0) {
		return;
	}
	sRate = rate;
	if (sMirror) {
		EngineConfig cfg;
		cfg.outRate = rate;
		sMirror->configure(cfg);
	}
}

void webgbaBgmFrame(void) {
	sCount = 0;
	if (!sCore) {
		return;
	}
	if (!sPace) {
		if (sMuting) {
			release();
		}
		return;
	}
	if (!ensureLoaded()) {
		return;
	}
	CoreBus bus(sCore);
	++sFrame;
	if (!sMirror->located() || !sMirror->stillValid(bus)) {
		if (sMirror->located()) {
			sMirror->reset();
			sMuting = false;
			applyPsg(0);
		}
		if (sFrame % 30 != 0 || !sMirror->locate(bus, sCands)) {
			return;
		}
	}
	if (sFrame % 60 == 1) {
		const SoundInfoSnapshot si = readSoundInfo(bus);
		if (si.valid) {
			sMirror->setRuntimeParams(si);
		}
	}
	sMirror->onFrame(bus, true);
	sMuting = true;
	applyPsg(sMirror->replacedPsgMask());
	sAcc += sRate / kFrameRate * 256.0 / sPace;
	int n = (int) sAcc;
	sAcc -= n;
	if (n > kCap) {
		n = kCap;
	}
	if (n > 0) {
		sMirror->render(sOut, n);
		for (int i = 0; i < n * 2; ++i) {
			sOut[i] *= kGain;
		}
		sCount = n;
	}
}

// pace = 호스트가 게임 소리를 줄이는 비율 x 256(256 = 1배속), 0 = 끔
EMSCRIPTEN_KEEPALIVE void Web_BgmPace(uint32_t pace256) {
	if (pace256 && pace256 < 256) {
		pace256 = 256;
	}
	sPace = pace256;
}

// 지난 Web_RunFrame 의 BGM 줄(float 스테레오 교차, 실제 시간 길이) · 표본 수
EMSCRIPTEN_KEEPALIVE float* Web_GetBgmBuffer(void) {
	return sOut;
}

EMSCRIPTEN_KEEPALIVE int Web_GetBgmCount(void) {
	return sCount;
}

// 시험용(호스트는 쓰지 않음): [0] MP2K 플레이어 표를 찾음 · [1] 곡 목록 0번 플레이어의 곡 머리 · [2] 그 clock · [3] 끈 PSG 채널
EMSCRIPTEN_KEEPALIVE const uint32_t* Web_BgmState(void) {
	sState[0] = sState[1] = sState[2] = 0;
	sState[3] = sPsg;
	if (sCore && ensureLoaded()) {
		CoreBus bus(sCore);
		const uint32_t info = findBgmPlayerInfo(bus, sCands);
		if (info) {
			const BgmSnapshot s = readBgm(bus, info);
			sState[0] = 1;
			sState[1] = s.header;
			sState[2] = s.clock;
		}
	}
	return sState;
}

}
