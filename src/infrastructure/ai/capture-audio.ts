export function captureAudio(stream: MediaStream, controller: AbortController, duration: number): Promise<File> {
  return new Promise((resolve, reject) => {
    const recorder = new MediaRecorder(stream);
    const tracks = stream.getAudioTracks();
    const chunks: Blob[] = [];
    const started = Date.now();
    const stop = () => { if (recorder.state === "recording") recorder.stop(); };
    const interrupt = () => { controller.abort(); stop(); };
    let size = 0;
    recorder.ondataavailable = ({data}) => {
      if (!data.size) return;
      chunks.push(data);
      size += data.size;
      if (size >= 18 * 1024 * 1024) stop();
    };
    recorder.onerror = interrupt;
    recorder.onstop = () => {
      clearTimeout(timer);
      controller.signal.removeEventListener("abort", stop);
      tracks.forEach(t => t.removeEventListener("ended", interrupt));
      if (!size) { reject(Error("저장할 소리가 없어요. 마이크 연결을 확인해 주세요.")); return; }
      const type = recorder.mimeType || chunks[0].type || "audio/webm";
      const extension = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
      const name = "음성기록-" + new Date(started).toISOString().replace(/[:.]/g,"-") + "." + extension;
      resolve(new File(chunks, name, {type, lastModified: started}));
    };
    recorder.start(1000);
    const timer = setTimeout(stop, duration);
    controller.signal.addEventListener("abort", stop, {once:true});
    tracks.forEach(t => t.addEventListener("ended", interrupt, {once:true}));
    if (controller.signal.aborted) stop();
  });
}
