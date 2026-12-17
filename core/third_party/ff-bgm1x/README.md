# ff-bgm1x 공용 모듈 (빨리 감기 중 BGM 1배속, 설계 45절)

- 출처: https://github.com/emu-bgm1x/ff-audio1x 태그 `2026.11.20`, 커밋 `0c0ff029038c3ab38c84325d4a764990e232e346`, 폴더 `mgba/module/src/ffbgm-common/`
- 라이선스: Mozilla Public License 2.0 (`LICENSE` — 출처 저장소의 `LICENSES/mGBA-MPL-2.0.txt` 그대로). 출처 저장소의 `LICENSE.md`: `mgba/` 폴더는 mGBA 의 라이선스(MPL-2.0), `module/` 의 새 파일도 같은 라이선스.
- 저작권: ff-bgm1x 작성자(emu-bgm1x). 파일 머리의 설명은 출처 그대로 두었다.
- 가져온 파일(9개, **고치지 않음** — 출처 파일과 바이트까지 같음): `rom.h` `rom.cpp` `mp2k_engine.h` `mp2k_engine.cpp` `bgm_mirror.h` `bgm_mirror.cpp` `sound_catalog.h` `sound_catalog.cpp` `winutil.h`
- 가져오지 않은 것: 분류 창 명령(`catalog_command.*`), 에뮬레이터별 연결부(Qt `BgmReplacer`, libretro), GB/GBC 재생기(`GbDriverBgm`·`GscPlayer`).
- webGBA 의 연결부는 `core/src/webgba_bgm.cpp`(webGBA 코드, MIT). 쓰는 것: `findMPlayTables` · `BgmMultiMirror`(음악 플레이어만 대신 연주 — 효과음 1배속 끔) · `readSoundInfo`. 분류 목록(`SoundCatalog`)은 연결하지 않아 파일을 읽거나 쓰지 않는다(`rom.cpp` 의 `Rom::load` · `sound_catalog.cpp` 의 파일 함수는 부르지 않음).
- 빌드: `core/build.sh` 가 em++ 로 함께 묶는다(mGBA 소스는 고치지 않음).

This folder contains unmodified files from ff-audio1x (MPL-2.0). Source: https://github.com/emu-bgm1x/ff-audio1x/tree/0c0ff029038c3ab38c84325d4a764990e232e346/mgba/module/src/ffbgm-common
