import type { Messages } from "../i18n/en.ts";
import { artUrl, faceUrl, PEEPS, SITE, type PeepId } from "./peeps.ts";

const INK = "#080706";
const SOFT = "#5d5651";
const TITLE = "Unbounded";
const BODY = '"Figtree Variable"';

async function load(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

function box(
  ctx: CanvasRenderingContext2D,
  [x, y, w, h]: readonly [number, number, number, number],
  radius: number,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = "rgb(255 255 255 / 68%)";
  ctx.fill();
}

interface Style {
  size: number;
  font?: string;
  weight?: number;
  color?: string;
  width?: number;
  center?: boolean;
}

/** Writes text, breaking it into lines that fit the width. */
function write(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  { size, font = BODY, weight = 700, color = INK, width = 528, center = false }: Style,
) {
  ctx.font = `${String(weight)} ${String(size)}px ${font}`;
  ctx.fillStyle = color;
  ctx.textAlign = center ? "center" : "left";
  const lines: string[] = [];
  for (const word of text.split(" ")) {
    const line = lines.at(-1);
    if (line !== undefined && ctx.measureText(`${line} ${word}`).width <= width) {
      lines[lines.length - 1] = `${line} ${word}`;
    } else {
      lines.push(word);
    }
  }
  lines.forEach((line, index) => {
    ctx.fillText(line, x, y + index * size * 1.25, width);
  });
}

function background(ctx: CanvasRenderingContext2D, id: PeepId) {
  const gradient = ctx.createLinearGradient(0, 0, 360, 930);
  PEEPS[id].sky.forEach((color, index) => {
    gradient.addColorStop(index / 2, color);
  });
  ctx.beginPath();
  ctx.roundRect(0, 0, 600, 930, 56);
  ctx.fillStyle = gradient;
  ctx.fill();
}

/** Both sides of the card in one PNG, ready to post. */
export async function shareImage(id: PeepId, t: Messages["peeps"]): Promise<Blob> {
  const card = t.cards[id];
  const { name, partner } = PEEPS[id];
  const [art, face, mate] = await Promise.all([
    load(artUrl(id)),
    load(faceUrl(id)),
    load(faceUrl(partner)),
    document.fonts.load(`900 40px ${TITLE}`),
    document.fonts.load(`700 20px ${BODY}`),
  ]);
  const canvas = document.createElement("canvas");
  canvas.width = 1600;
  canvas.height = 1200;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot draw the card.");
  ctx.fillStyle = "#fbefe2";
  ctx.fillRect(0, 0, 1600, 1200);

  ctx.setTransform(1.2, 0, 0, 1.2, 60, 42);
  background(ctx, id);
  write(ctx, "Peep", 44, 72, { size: 30, font: TITLE, weight: 900 });
  write(ctx, name, 42, 176, { size: 88, font: TITLE, weight: 900 });
  write(ctx, card.phrase, 46, 224, { size: 27 });
  ctx.drawImage(art, 0, 260, 600, 520);
  card.traits.forEach((trait, index) => {
    const x = 36 + index * 272;
    box(ctx, [x, 800, 256, 86], 43);
    write(ctx, trait, x + 128, 852, { size: 23, width: 228, center: true });
  });

  ctx.setTransform(1.2, 0, 0, 1.2, 820, 42);
  background(ctx, id);
  write(ctx, t.passport, 44, 66, { size: 22, weight: 600, color: SOFT });
  write(ctx, name, 42, 146, { size: 62, font: TITLE, weight: 900, width: 360 });
  box(ctx, [420, 40, 144, 144], 40);
  ctx.drawImage(face, 414, 34, 156, 156);
  box(ctx, [36, 212, 528, 150], 36);
  write(ctx, card.phrase, 300, 296, {
    size: 25,
    font: TITLE,
    weight: 900,
    width: 480,
    center: true,
  });
  const fact = (label: string, value: string, x: number, y: number, w: number, h: number) => {
    box(ctx, [x, y, w, h], 32);
    write(ctx, label, x + 26, y + 42, { size: 18, weight: 600, color: SOFT, width: w - 44 });
    write(ctx, value, x + 26, y + 82, { size: 26, width: w - 44 });
  };
  fact(t.superpower, card.superpower, 36, 380, 256, 200);
  fact(t.blindSpot, card.blindSpot, 308, 380, 256, 200);
  fact(t.comesFrom, card.origin, 36, 596, 528, 112);
  box(ctx, [36, 724, 528, 128], 32);
  write(ctx, t.teamsWith, 62, 772, { size: 18, weight: 600, color: SOFT });
  write(ctx, PEEPS[partner].name, 62, 822, { size: 34, font: TITLE, weight: 900 });
  ctx.drawImage(mate, 420, 718, 132, 132);
  write(ctx, SITE, 300, 896, { size: 21, weight: 600, color: SOFT, center: true });

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("The card could not be saved."));
    }, "image/png");
  });
}
