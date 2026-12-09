import { Hono } from "hono";

import { AiController } from "@/controllers/ai.controller";
import { authMiddleware } from "@/middlewares/auth.middleware";

const app = new Hono();

app.post("/providers", authMiddleware(), AiController.createProvider);
app.get("/providers", authMiddleware(), AiController.listProviders);
app.post("/sessions", authMiddleware(), AiController.createSession);
app.get("/usage", authMiddleware(), AiController.usage);
app.get("/access-logs", authMiddleware(), AiController.accessLogs);
app.post("/v1/chat/completions", AiController.chat);
app.post("/chat/completions", AiController.chat);

export default app;
