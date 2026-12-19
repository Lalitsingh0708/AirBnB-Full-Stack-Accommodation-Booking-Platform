import express from "express";
import { postChatbotMessage } from "../controller/chatbotController.js";

const chatbotRouter = express.Router();

chatbotRouter.post("/api/chatbot/message", postChatbotMessage);

export default chatbotRouter;
