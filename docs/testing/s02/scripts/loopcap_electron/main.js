// Throwaway WASAPI-loopback recorder (separate process, not part of the DJ app). Records the system render mix to a raw f32 stereo file.
// usage: electron . <out.f32> <seconds> ; writes <out>.meta.json with start epoch ms + sample rate + chunk timestamps.
const { app, BrowserWindow, session, desktopCapturer, ipcMain } = require("electron");
const fs = require("fs");
const out = process.argv[2], secs = +process.argv[3] || 60;
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
app.whenReady().then(async () => {
  session.defaultSession.setDisplayMediaRequestHandler((req, cb) => { desktopCapturer.getSources({ types: ["screen"] }).then((s) => cb({ video: s[0], audio: "loopback" })); });
  const win = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } });
  const fd = fs.openSync(out, "w"); const meta = { startEpochMs: null, sampleRate: null, chunks: 0, firstCtxTime: null, lateChunks: [] };
  ipcMain.on("chunk", (e, buf, epoch, ctxTime, sr) => { if (meta.startEpochMs === null) { meta.startEpochMs = epoch; meta.sampleRate = sr; meta.firstCtxTime = ctxTime; } meta.chunks++; fs.writeSync(fd, Buffer.from(buf)); });
  ipcMain.on("done", (e, info) => { fs.closeSync(fd); fs.writeFileSync(out + ".meta.json", JSON.stringify({ ...meta, ...info })); app.exit(0); });
  win.loadFile(require("path").join(__dirname, "blank.html"));
  await new Promise((r) => win.webContents.once("did-finish-load", r));
  win.webContents.executeJavaScript(`(async()=>{
    const { ipcRenderer } = require("electron");
    const st = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
    st.getVideoTracks().forEach(t=>t.stop());
    const ctx = new AudioContext({ latencyHint: "playback" });
    await ctx.audioWorklet.addModule("data:text/javascript," + encodeURIComponent("class R extends AudioWorkletProcessor{constructor(){super();this.b=[];this.n=0}process(i){const c=i[0];if(!c||!c[0])return true;const l=c[0],r=c[1]||c[0];const f=new Float32Array(l.length*2);for(let k=0;k<l.length;k++){f[2*k]=l[k];f[2*k+1]=r[k]}this.b.push(f);this.n+=l.length;if(this.n>=4800){const o=new Float32Array(this.n*2);let p=0;for(const x of this.b){o.set(x,p);p+=x.length}this.port.postMessage({d:o.buffer,t:currentTime},[o.buffer]);this.b=[];this.n=0}return true}} registerProcessor('rec',R)"));
    const src = ctx.createMediaStreamSource(st); const node = new AudioWorkletNode(ctx, "rec", { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 2, channelCountMode: "explicit" });
    src.connect(node); let first = true;
    node.port.onmessage = (e) => { ipcRenderer.send("chunk", e.data.d, Date.now() - 50, e.data.t, ctx.sampleRate); };
    setTimeout(() => { ipcRenderer.send("done", { endEpochMs: Date.now(), ctxSampleRate: ctx.sampleRate, track: st.getAudioTracks().length }); }, ${secs} * 1000);
  })()`).catch((e) => { console.error("ERR", e); app.exit(2); });
});
