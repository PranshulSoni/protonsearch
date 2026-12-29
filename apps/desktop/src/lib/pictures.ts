// Pictures the user picks for a plugin, made the size the Store shows them.

/** The middle of a picture at `width` x `height`, as a data URI. Rounded like an app icon with `round`. */
export async function fitPicture(file: File, width: number, height: number, least: number, round = false): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const picture = new Image();
    picture.src = url;
    await picture.decode().catch(() => {
      throw new Error("That file isn't a picture Swoop can read.");
    });
    // An SVG has no pixels to run out of.
    if (file.type !== "image/svg+xml" && (picture.naturalWidth < least || picture.naturalHeight < (least * height) / width)) {
      throw new Error(`That picture is too small. It needs at least ${least} by ${Math.round((least * height) / width)} pixels.`);
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d")!;
    if (round) {
      context.roundRect(0, 0, width, height, (width * 11) / 48);
      context.clip();
    }
    const scale = Math.max(width / picture.naturalWidth, height / picture.naturalHeight);
    const [w, h] = [picture.naturalWidth * scale, picture.naturalHeight * scale];
    context.imageSmoothingQuality = "high";
    context.drawImage(picture, (width - w) / 2, (height - h) / 2, w, h);
    return round ? canvas.toDataURL("image/png") : canvas.toDataURL("image/webp", 0.88);
  } finally {
    URL.revokeObjectURL(url);
  }
}
