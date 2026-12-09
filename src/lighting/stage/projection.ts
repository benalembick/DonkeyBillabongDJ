import type { StagePoint, StageView, VenueLayout } from "./types";

export interface StageScreenPoint { left: number; top: number }

export function projectStagePoint(view: StageView, point: StagePoint, layout: VenueLayout): StageScreenPoint {
  const { width, depth, height } = layout.room;
  if (view === "top") return { left: 50 + point.x / width * 84, top: 50 - point.y / depth * 84 };
  if (view === "front") return { left: 50 + point.x / width * 84, top: 92 - point.z / height * 84 };
  if (view === "side") return { left: 50 + point.y / depth * 84, top: 92 - point.z / height * 84 };
  return { left: 50 + point.x / width * 74, top: 88 - point.z / height * 64 - point.y / depth * 18 };
}

export function unprojectStagePoint(view: StageView, nx: number, ny: number, current: StagePoint, layout: VenueLayout): StagePoint {
  const { width, depth, height } = layout.room;
  if (view === "top") return { ...current, x: (nx - .5) * width / .84, y: (.5 - ny) * depth / .84 };
  if (view === "front") return { ...current, x: (nx - .5) * width / .84, z: (.92 - ny) * height / .84 };
  if (view === "side") return { ...current, y: (nx - .5) * depth / .84, z: (.92 - ny) * height / .84 };
  return { ...current, x: (nx - .5) * width / .74, y: (.88 - ny - current.z / height * .64) * depth / .18 };
}
