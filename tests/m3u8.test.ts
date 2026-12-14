import { describe,expect,it } from "vitest";
import { crateToM3U8,safePlaylistName } from "../src/library/m3u8";
import type { TrackInfo } from "../src/core/engine/types";

describe("crate M3U8 export",()=>{
  it("preserves crate order, writes UTF-8 EXTINF entries and reports missing refs",()=>{const tracks=new Map<string,TrackInfo>([["C:/Music/one.mp3",{ref:"C:/Music/one.mp3",source:"local",title:"One",artist:"DJ",album:"",addedAt:1,durationMs:123000} as TrackInfo]]);const r=crateToM3U8(["C:/Music/one.mp3","C:/Music/missing.mp3"],ref=>tracks.get(ref));expect(r.text).toContain("#EXTINF:123,DJ - One\nC:/Music/one.mp3");expect(r.text.charCodeAt(0)).toBe(0xfeff);expect(r.missing).toEqual(["C:/Music/missing.mp3"]);});
  it("sanitises playlist filenames",()=>expect(safePlaylistName('Wedding: <Peak>?')).toBe("Wedding_ _Peak__"));
});
