import { afterEach,describe,expect,it,vi } from "vitest";
import { DatabaseSync } from "node:sqlite";

vi.mock("electron",()=>({app:{getPath:()=>"."}}));
import { migrate } from "../electron/library/db";

const opened:DatabaseSync[]=[];
afterEach(()=>{for(const db of opened.splice(0))db.close();});

describe("historical library migration",()=>{
  it("upgrades a copied pre-rating fixture without losing tracks or JSON analysis",()=>{
    const db=new DatabaseSync(":memory:");opened.push(db);
    db.exec(`CREATE TABLE tracks(ref TEXT PRIMARY KEY,title TEXT NOT NULL,artist TEXT NOT NULL DEFAULT '',album TEXT NOT NULL DEFAULT '',genre TEXT,year INTEGER,duration_ms INTEGER,isrc TEXT,bpm REAL,key TEXT,tags_read INTEGER NOT NULL DEFAULT 0,added_at INTEGER NOT NULL);
      INSERT INTO tracks VALUES('C:/old.mp3','Old Song','Artist','Album','Disco',1981,180000,NULL,120,'Am',1,10);
      CREATE TABLE track_preparation(track_id TEXT PRIMARY KEY,data TEXT NOT NULL);
      INSERT INTO track_preparation VALUES('sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','{"schemaVersion":1,"marker":"preserve-me"}');`);
    migrate(db);migrate(db);
    const track=db.prepare("SELECT title,rating,artwork_read FROM tracks WHERE ref=?").get("C:/old.mp3") as {title:string;rating:number;artwork_read:number};
    expect(track).toEqual({title:"Old Song",rating:0,artwork_read:0});
    expect((db.prepare("SELECT data FROM track_preparation").get() as {data:string}).data).toContain("preserve-me");
    expect((db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('collections','track_intelligence','tags')").get() as {n:number}).n).toBe(3);
  });
});
