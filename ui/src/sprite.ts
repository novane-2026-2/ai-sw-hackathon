import url from "./assets/ghost/sheet.png";
import type { Snapshot } from "./contract";
type Face = Snapshot["mascot"];
const order: Face[] = [
  "idle",
  "wave",
  "reading",
  "idea",
  "thumbs-up",
  "sparkle",
  "sleep",
  "fade",
];
const frames = new Map<string, string>();
const png = import.meta.glob<string>("./assets/ghost/*.png", {
  eager: true,
  import: "default",
});
export async function loadFrames() {
  const sheet = new Image();
  sheet.src = url;
  await sheet.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 272;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  order.forEach((name, index) => {
    const replacement = png["./assets/ghost/" + name + ".png"];
    if (replacement) {
      frames.set(name, replacement);
      return;
    }
    const x = 112 + 395 * (index % 4),
      y = index < 4 ? 224 : 727;
    ctx.drawImage(sheet, x, y, 272, 272, 0, 0, 272, 272);
    // Only key out connected paper around the sprite. Keep the white body opaque.
    const frame = ctx.getImageData(0, 0, 272, 272);
    const pixels = frame.data,
      stack = [0];
    while (stack.length) {
      const n = stack.pop()!,
        i = n * 4;
      if (
        !pixels[i + 3] ||
        Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) < 231
      )
        continue;
      pixels[i + 3] = 0;
      stack.push(n - 272, n + 272, n - 1, n + 1);
    }
    ctx.putImageData(frame, 0, 0);
    frames.set(name, canvas.toDataURL());
  });
}
export const sprite = (name: Face) =>
  frames.get(name) ?? fallback["./assets/ghost/" + name + ".svg"];
const fallback = import.meta.glob<string>("./assets/ghost/*.svg", {
  eager: true,
  import: "default",
});
