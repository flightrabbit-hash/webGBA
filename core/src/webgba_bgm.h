// 빨리 감기 중 BGM 1배속(설계 45절) — webgba_core.c 가 부르는 연결 함수. 구현 = webgba_bgm.cpp
#ifndef WEBGBA_BGM_H
#define WEBGBA_BGM_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

struct mCore;

void webgbaBgmLoad(struct mCore* core, const uint8_t* rom, size_t size, int gb);
void webgbaBgmUnload(void);
void webgbaBgmReset(void);
void webgbaBgmRate(int rate);
void webgbaBgmFrame(void);

#ifdef __cplusplus
}
#endif

#endif
