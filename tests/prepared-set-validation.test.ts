import { describe, expect, it } from "vitest";
import { executionPlanFrom, validatePreparedSet, type PreparedValidationInput } from "../src/setstudio/PreparedSetValidation";
import type { EventStageSnapshot, SnapshotComparison } from "../src/library/events/snapshot";
import type { DJSet } from "../src/setstudio/types";

const snapshot: EventStageSnapshot = { schemaVersion:1,id:"snap-1",version:1,createdAt:1,eventId:"evt-1",stageId:"stage-1",eventRevision:1,stageRevision:"a",sourceIds:["collection:a"],sourceFingerprint:"a",candidates:[{ref:"a",contentId:"1",eligible:true,reasons:[],locked:false,selected:true,mustPlay:true},{ref:"b",contentId:"2",eligible:true,reasons:[],locked:false,selected:true,mustPlay:false}],invalidSources:[],durationMinutes:10,energy:{min:3,target:5,max:7},restrictions:{familyApprovedOnly:true,cleanOnly:true,excludeExplicit:true,excludeUnavailable:true,excludedArtists:[],excludedGenres:[],custom:null},mustPlayRefs:["a"],exclusions:[],requestIds:[] };
const set: DJSet = { schemaVersion:1,id:"set-1",name:"Stage",mode:"curve",createdAt:1,updatedAt:2,version:1,parentId:null,durationTargetSec:600,energyMin:3,energyMax:7,overlapSec:30,curveTemplate:"freehand",curveControlPoints:[{x:0,y:.5},{x:1,y:.5}],slots:[],transitions:[],groups:[],profile:{id:"p",weights:{harmonic:1,bpm:1,energy:1,genreMood:1,structure:1},hardConstraints:{bpmMin:null,bpmMax:null,maxBpmJumpPct:null,harmonicOnly:false,energyMin:null,energyMax:null},energyDirection:"keep",moodPreferences:[],genrePreferences:[],allowDuplicates:false},eventLink:{eventId:"evt-1",stageId:"stage-1",eventName:"Event",stageName:"Stage",currentSnapshotId:"snap-1",snapshots:[snapshot]} };
const diff = (patch: Partial<SnapshotComparison> = {}): SnapshotComparison => ({stale:false,membershipChanged:false,planningChanged:false,eligibilityChanged:false,addedEligible:[],removed:[],newlyIneligible:[],newlyEligible:[],missing:[],affectedLocked:[],affectedSelected:[],affectedMustPlay:[],sourceAdded:[],sourceRemoved:[],restrictionsChanged:false,durationChanged:false,energyChanged:false,current:{...snapshot,id:"snap-2",version:2},...patch});
const input = (patch: Partial<PreparedValidationInput> = {}): PreparedValidationInput => ({set,snapshot,snapshotComparison:diff(),orderedRefs:["a","b"],unresolvedRefs:[],estimatedMixedDurationSec:600,availability:()=>({available:true}),eligibility:()=>[],transition:(outRef,inRef)=>({outRef,inRef,preparedId:"tr-1",preparedName:"Blend",valid:true,fallbackAvailable:true,reason:null}),autoDJ:{compatible:true},now:10,...patch});

describe("prepared set validation",()=>{
  it("keeps candidate-only freshness as a warning, not an eligibility blocker",()=>{
    const report=validatePreparedSet(input({snapshotComparison:diff({stale:true,membershipChanged:true,addedEligible:["c"]})}));
    expect(report.status).toBe("attention");expect(report.blocking).toHaveLength(0);expect(report.snapshotFreshness).toBe("membership");
  });
  it("blocks current mandatory eligibility and missing files",()=>{
    const report=validatePreparedSet(input({availability:(ref)=>({available:ref!=="b",reason:"File missing"}),eligibility:(ref)=>ref==="a"?["Family approval is required"]:[]}));
    expect(report.blocking.map(x=>x.code)).toEqual(expect.arrayContaining(["mandatory-eligibility","track-unavailable"]));expect(report.status).toBe("blocked");
  });
  it("reports an invalid prepared transition as an explicit safe fallback warning",()=>{
    const report=validatePreparedSet(input({transition:(outRef,inRef)=>({outRef,inRef,preparedId:"tr-1",preparedName:"Blend",valid:false,fallbackAvailable:true,reason:"Mix point outside track"})}));
    expect(report.fallbackTransitionCount).toBe(1);expect(report.warnings.some(x=>x.code==="transition-fallback")).toBe(true);
  });
  it("freezes an execution plan and refuses blocked reports",()=>{
    const ready=validatePreparedSet(input());const plan=executionPlanFrom(ready);ready.orderedRefs.push("c");expect(plan.orderedRefs).toEqual(["a","b"]);expect(Object.isFrozen(plan)).toBe(true);
    const blocked=validatePreparedSet(input({eligibility:()=>["No"]}));expect(()=>executionPlanFrom(blocked)).toThrow(/blocked/);
  });
});
