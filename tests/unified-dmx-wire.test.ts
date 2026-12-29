// WP12: Art-Net / sACN / Enttec wire validation. Localhost loopback only: no
// physical interface, no broadcast, no multicast. All results are SIMULATED.
import { describe, expect, it } from "vitest";
import { createSocket } from "node:dgram";
import { artDmx, parseArtDmx, e131Data, parseE131, enttecProDmx, sacnMulticast, ARTNET_PORT, SACN_PORT } from "../src/lighting/protocol";

const frame = (n = 512) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + 3) & 0xff);

function loopback(send: Uint8Array): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const rx = createSocket("udp4");
    const tx = createSocket("udp4");
    const done = (e?: Error, b?: Uint8Array) => { rx.close(); tx.close(); e ? reject(e) : resolve(b!); };
    const t = setTimeout(() => done(new Error("loopback timeout")), 2000);
    rx.on("message", (m) => { clearTimeout(t); done(undefined, new Uint8Array(m)); });
    rx.bind(0, "127.0.0.1", () => {
      const port = rx.address().port;
      tx.send(send, port, "127.0.0.1");
    });
  });
}

describe("Art-Net wire format (golden)", () => {
  it("header is exact", () => {
    const p = artDmx(0x0102, frame(4), 9);
    expect([...p.slice(0, 18)]).toEqual([0x41,0x72,0x74,0x2d,0x4e,0x65,0x74,0,0x00,0x50,0,14,9,0,0x02,0x01,0,4]);
  });
  it("odd lengths round up to even; max 512", () => {
    expect(artDmx(0, frame(5), 0).length).toBe(18 + 6);
    expect(artDmx(0, frame(600), 0).length).toBe(18 + 512);
    expect(artDmx(0, frame(0), 0).length).toBe(18 + 2);
  });
  it("round-trips through a real localhost UDP socket", async () => {
    const f = frame();
    const got = parseArtDmx(await loopback(artDmx(5, f, 77)));
    expect(got?.portAddress).toBe(5);
    expect(got?.sequence).toBe(77);
    expect([...got!.data]).toEqual([...f]);
  });
  it("uses the standard port constants", () => { expect(ARTNET_PORT).toBe(6454); expect(SACN_PORT).toBe(5568); });
  it("rejects foreign / truncated packets", () => {
    expect(parseArtDmx(new Uint8Array(30))).toBeNull();
    expect(parseArtDmx(artDmx(1, frame(), 0).slice(0, 12))).toBeNull();
  });
});

describe("sACN E1.31 wire format (golden)", () => {
  const cid = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
  it("is 638 bytes for 512 slots with correct layer lengths", () => {
    const p = e131Data(3, frame(), 5, cid, "DBDJ");
    const dv = new DataView(p.buffer);
    expect(p.length).toBe(638);
    expect(dv.getUint16(0)).toBe(0x0010);
    expect(dv.getUint16(16)).toBe(0x7000 | (638 - 16));
    expect(dv.getUint16(38)).toBe(0x7000 | (638 - 38));
    expect(dv.getUint16(115)).toBe(0x7000 | (638 - 115));
    expect(dv.getUint16(123)).toBe(513);
    expect(p[125]).toBe(0); // start code
    expect([...p.slice(22, 38)]).toEqual([...cid]);
  });
  it("priority is clamped to 0..200 and multicast group is correct", () => {
    expect(e131Data(1, frame(8), 0, cid, "x", 999)[108]).toBe(200);
    expect(e131Data(1, frame(8), 0, cid, "x", -5)[108]).toBe(0);
    expect(sacnMulticast(1)).toBe("239.255.0.1");
    expect(sacnMulticast(0x0102)).toBe("239.255.1.2");
  });
  it("round-trips through a real localhost UDP socket", async () => {
    const f = frame();
    const got = parseE131(await loopback(e131Data(7, f, 200, cid, "DonkeyBillabongDJ", 120)));
    expect(got).toMatchObject({ universe: 7, priority: 120, sequence: 200, sourceName: "DonkeyBillabongDJ" });
    expect([...got!.data]).toEqual([...f]);
  });
  it("source name is truncated to 63 bytes", () => {
    const got = parseE131(e131Data(1, frame(4), 0, cid, "n".repeat(100)));
    expect(got!.sourceName.length).toBe(63);
  });
});

describe("Enttec DMX USB Pro framing (golden)", () => {
  it("frames label 6 with start code and end byte", () => {
    const p = enttecProDmx(Uint8Array.from([1, 2, 3]));
    expect([...p]).toEqual([0x7e, 6, 4, 0, 0, 1, 2, 3, 0xe7]);
  });
  it("512 slots -> length 513 LSB/MSB", () => {
    const p = enttecProDmx(frame());
    expect(p[2]).toBe(513 & 0xff);
    expect(p[3]).toBe(513 >> 8);
    expect(p.length).toBe(518);
    expect(p[p.length - 1]).toBe(0xe7);
  });
});
