import "@tanstack/react-start/server-only";
import { AppError } from "@/lib/app-error";
import { pictureProblem } from "@/lib/pictures";

import { api } from "./api.server";

/** Stores a picture from a form, and returns its address. */
export async function storePicture(form: FormData) {
  const file = form.get("file");
  if (!(file instanceof File)) throw new AppError("Pick a picture first.", 400);
  const problem = pictureProblem(file);
  if (problem) throw new AppError(problem.title, 400);
  const { s3_url } = await api.fileUpload.uploadFile({ file });
  return s3_url;
}
