/** A template name from an SVG file name: no ".svg", dashes and underscores become spaces, all lowercase except the first letter ("Gable box with window"). */
export function templateNameFromFile(fileName: string): string {
  const words = fileName.replace(/\.svg$/i, "").replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The start of a long name for a small place: whole words only, together at most `most` letters, then "…". A name that fits stays as it is. */
export function shortName(name: string, most = 22): string {
  const words = name.trim().split(/\s+/);
  const all = words.join(" ");
  if (all.length <= most) return all;
  let short = words[0]!; // never broken, not even when it is too long on its own
  for (const word of words.slice(1)) {
    if (short.length + 1 + word.length > most) break;
    short += ` ${word}`;
  }
  return short === all ? all : `${short.replace(/[\s,;:(&/–-]+$/, "")}…`;
}
