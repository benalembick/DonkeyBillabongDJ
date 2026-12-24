/** Cheap content revision (FNV-1a over the string plus its length). Not a security check. */
export function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  h ^= s.length; h = Math.imul(h, 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
}
