import { generateChatbotReply } from "../services/chatbotService.js";

export const postChatbotMessage = async (req, res) => {
    try {
        const { message, history, currentPath } = req.body || {};
        const cleanMsg = String(message || "").trim();

        if (!cleanMsg) {
            return res.status(400).json({ success: false, message: "Please type a message." });
        }
        if (cleanMsg.length > 1000) {
            return res.status(400).json({ success: false, message: "Message is too long (max 1000 characters)." });
        }

        const result = await generateChatbotReply({
            message: cleanMsg,
            history: Array.isArray(history) ? history : [],
            user: req.user || null,
            currentPath: typeof currentPath === "string" ? currentPath : "/",
        });

        return res.json({
            success: true,
            reply: result.reply,
            links: result.links || [],
            provider: result.provider,
        });
    } catch (err) {
        console.error("[ChatbotController] Unexpected error:", err);
        return res.status(500).json({
            success: false,
            message: "Unable to process your request right now. Please try again.",
        });
    }
};
