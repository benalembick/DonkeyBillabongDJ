import { launch, sleep, SP } from "./s02lib.mjs";
const A = await launch({ ud: `${SP}/ud_vml3`, port: 9583, out: "C:/Users/balembic/Documents/DonkeyBillabongDJ/docs/testing/s02/vml/screenshots" });
await A.openVdj(); await A.tab("Layers"); await sleep(800);
const s = (e) => A.ev(`(()=>{const s=window.dbdj.layerStudio; return ${e}})()`);
const px = () => A.ev(`(()=>{const c=document.querySelector('[data-testid=vml-preview]'); const d=c.getContext('2d').getImageData(c.width/2,c.height/2,4,4).data; return [d[0],d[1],d[2]]})()`);
await s(`s.addLayer('solid',{color:'#806040'})`); const id = await s(`s.getState().selectedId`); await sleep(1200);
const a = await px();
const res = {};
for (const f of ["pop","noir","negative","blur"]) { await s(`s.update('${id}',{filter:{id:'${f}',amount:1}})`); await sleep(1500); res[f] = await px(); }
console.log("none", a, JSON.stringify(res));
await s(`s.update('${id}',{filter:{id:'pop',amount:1}})`); await sleep(800); await A.shot("11-filter-pop");
const sat = (p) => Math.max(...p) - Math.min(...p);
console.log(sat(res.pop) > sat(a) ? "PASS pop increases saturation" : "FAIL pop", sat(res.noir) < 6 ? "PASS noir grey" : "FAIL noir", res.negative[0] < a[0] ? "PASS negative" : "FAIL negative", A.errors.length ? "ERR " + A.errors[0] : "no errors");
await A.close();
