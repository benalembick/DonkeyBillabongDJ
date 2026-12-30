// generate a test tone wav: node tone.mjs out.wav hz secs amp
import fs from "fs"; const [,, out, hz, secs, amp] = process.argv; const sr=44100, n=Math.round(+secs*sr); const b=Buffer.alloc(44+n*4);
b.write("RIFF",0); b.writeUInt32LE(36+n*4,4); b.write("WAVEfmt ",8); b.writeUInt32LE(16,16); b.writeUInt16LE(1,20); b.writeUInt16LE(2,22); b.writeUInt32LE(sr,24); b.writeUInt32LE(sr*4,28); b.writeUInt16LE(4,32); b.writeUInt16LE(16,34); b.write("data",36); b.writeUInt32LE(n*4,40);
for(let i=0;i<n;i++){ const v=Math.round(32767*(+amp)*Math.sin(2*Math.PI*(+hz)*i/sr)); b.writeInt16LE(v,44+i*4); b.writeInt16LE(v,46+i*4); } fs.writeFileSync(out,b);
