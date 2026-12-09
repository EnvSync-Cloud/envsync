import { Hono } from "hono";

import { BrokerController } from "@/controllers/broker.controller";
import { authMiddleware } from "@/middlewares/auth.middleware";

const app = new Hono();

app.post("/services", authMiddleware(), BrokerController.createService);
app.get("/services", authMiddleware(), BrokerController.listServices);
app.post("/sessions", authMiddleware(), BrokerController.createSession);
app.post("/sessions/:id/step-up", authMiddleware(), BrokerController.confirmStepUp);
app.post("/call", BrokerController.call);

export default app;
