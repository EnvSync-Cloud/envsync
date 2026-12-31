export const PICTURE_TYPES = "image/png,image/jpeg,image/webp";
const MAX_BYTES = 2_000_000;

type Problem = { title: string; description?: string };

/** What is wrong with a file someone picked as a picture, or null. */
export function pictureProblem({ type, size }: Pick<File, "type" | "size">): Problem | null {
  if (!PICTURE_TYPES.split(",").includes(type)) return { title: "Pick a PNG, JPEG or WebP picture" };
  if (size > MAX_BYTES) return { title: "That picture is too big", description: "Use one under 2 MB." };
  return null;
}

export function pictureForm(file: File) {
  const form = new FormData();
  form.set("file", file);
  return form;
}
