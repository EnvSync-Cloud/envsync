import { redirect } from "@tanstack/react-router";
import { createCsrfMiddleware, createMiddleware, createStart } from "@tanstack/react-start";

import { AppError, appErrorAdapter, isSignedOut } from "@/lib/app-error";

/** A session can end during any call. `/login` sends hosted visitors to the landing card. */
const signInAgain = createMiddleware({ type: "function" }).server(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    if (isSignedOut(error)) throw redirect({ to: "/login" });
    // Whatever else broke may describe the server, so the browser gets a plain sentence.
    if (error instanceof Error && !(error instanceof AppError)) {
      console.error(error);
      throw new AppError("Something went wrong. Try again.", 500);
    }
    throw error;
  }
});

export const startInstance = createStart(() => ({
  serializationAdapters: [appErrorAdapter],
  functionMiddleware: [signInAgain],
  requestMiddleware: [
    // Someone arriving from the sign-in page is cross-site, so only server functions are checked.
    createCsrfMiddleware({ filter: ({ handlerType }) => handlerType === "serverFn" }),
  ],
}));
