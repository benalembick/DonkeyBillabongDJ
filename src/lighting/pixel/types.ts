export type PixelColour = string;
export type PixelFrame = { pixels: PixelColour[]; durationMs: number; brightness: number; transition: "cut" | "fade"; musicalBeats?: number };
export interface PixelArtwork { version: 1; id: string; name: string; pixels: PixelColour[]; updatedAt: number }
export interface PixelAnimation { version: 1; id: string; name: string; frames: PixelFrame[]; loop: boolean; reverse: boolean; pingPong: boolean; tempoSync: boolean; updatedAt: number }
export type PixelOwner = "off" | "editor" | "animation" | "reactive" | "show";
export interface PixelSnapshot { owner: PixelOwner; frame: PixelColour[]; playing: boolean; artwork: PixelArtwork[]; animations: PixelAnimation[]; brightness: number; fps: number }

