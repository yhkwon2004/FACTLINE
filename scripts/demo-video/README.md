# 시연 영상

실제 앱 화면을 합성 사건으로 촬영해 자막·카메라 이동·음악을 입힌 57.6초 영상(1920×1080, 30fps)을 만든다. 화면의 인물·문장·자료·얼굴 그림은 모두 스크립트 안에서 지어낸 것이고, 음악은 `music.py`가 사인파로 합성한다. 외부 소재는 쓰지 않는다.

Node에서 쓸 수 있는 Playwright(Chromium), ffmpeg, numpy가 있는 Python이 필요하다. 결과물은 저장소 밖 폴더에 둔다.

```bash
npm run build && npx next start -H 127.0.0.1 -p 3100      # 다른 터미널에서 켜 둔다
node scripts/demo-video/capture.mjs  OUT/footage           # 앱 화면 촬영 (정지 화면 + 위치 정보)
node scripts/demo-video/render.mjs   OUT/footage OUT/frames  # 프레임 1,728장
python scripts/demo-video/music.py   OUT/music.wav
ffmpeg -framerate 30 -i OUT/frames/f_%05d.jpg -i OUT/music.wav \
  -vf "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p" -c:v libx264 -preset slow -crf 17 \
  -color_primaries bt709 -color_trc bt709 -colorspace bt709 -color_range tv -movflags +faststart \
  -af "loudnorm=I=-16:TP=-1.5:LRA=11" -ar 48000 -c:a aac -b:a 192k -shortest OUT/eumlog-demo.mp4
```

- 장면 순서·자막·시간은 `film.js`의 `COPY`와 `buildShots()`에 있다. `render.mjs`에 초를 주면(`… OUT/stills 14.8,36.9`) 그 시점의 정지 화면만 뽑아 볼 수 있다.
- 화면 구성이 바뀌면 `capture.mjs`가 찾는 버튼 이름과 `film.js`가 쓰는 위치 이름을 함께 고친다.
- 자막의 문구는 앱이 실제로 하는 일만 말한다. 법적 판단이나 결과를 약속하는 표현을 넣지 않는다.
