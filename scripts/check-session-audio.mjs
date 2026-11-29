import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtemp, readFile, rm} from "node:fs/promises";
import {createServer} from "node:http";
import {stripTypeScriptTypes} from "node:module";
import {tmpdir} from "node:os";
import path from "node:path";
import {once} from "node:events";

// Real codec, synthetic oscillator. No microphone permission or network service required.
const capture = stripTypeScriptTypes(await readFile(new URL("../src/infrastructure/ai/capture-audio.ts",import.meta.url),"utf8"));
const done = Promise.withResolvers();
const server = createServer(async (req,res) => {
  if (req.url === "/capture.js") { res.setHeader("Content-Type","text/javascript"); res.end(capture); return; }
  if (req.url === "/result" && req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    res.end("ok"); done.resolve(body); return;
  }
  res.setHeader("Content-Type","text/html");
  res.end(`<script type="module">
    import {captureAudio} from "/capture.js";
    try {
      const ctx = new AudioContext(), output = ctx.createMediaStreamDestination(), tone = ctx.createOscillator();
      tone.connect(output); tone.start(); await ctx.resume();
      const control = new AbortController();
      const first = await captureAudio(output.stream,control,650);
      const next = captureAudio(output.stream,control,60000);
      setTimeout(()=>control.abort(),650);
      const files = [first,await next], seconds = [];
      for (const file of files) seconds.push((await ctx.decodeAudioData(await file.arrayBuffer())).duration);
      output.stream.getTracks().forEach(t=>t.stop()); await ctx.close();
      await fetch("/result",{method:"POST",body:JSON.stringify(seconds)});
    } catch(e) { await fetch("/result",{method:"POST",body:String(e)}); }
  </script>`);
});
server.listen(0,"127.0.0.1");
await once(server,"listening");
const profile = await mkdtemp(path.join(tmpdir(),"eumlog-audio-"));
const binary = process.env.BROWSER_BIN || (process.platform==="win32" ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : "chromium");
const child = spawn(binary,["--headless","--disable-gpu","--no-first-run","--autoplay-policy=no-user-gesture-required","--user-data-dir="+profile,"http://127.0.0.1:"+server.address().port],{stdio:"ignore",windowsHide:true});
const exited = once(child,"exit");
const timer = setTimeout(()=>done.reject(Error("Browser audio check timed out")),30000);
try {
  const result = await Promise.race([done.promise,exited.then(()=>{throw Error("Browser closed");})]);
  const seconds = JSON.parse(result);
  assert.equal(seconds.length,2);
  assert.ok(seconds.every(s=>s>0.1 && s<10));
  console.log("PASS timed clip and user-stopped clip decoded independently",seconds);
} finally {
  clearTimeout(timer); server.close(); child.kill(); await exited.catch(()=>{});
  if (path.dirname(profile)===path.resolve(tmpdir()) && path.basename(profile).startsWith("eumlog-audio-"))
    await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:300});
}
