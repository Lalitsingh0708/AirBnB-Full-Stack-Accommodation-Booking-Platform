import "dotenv/config";
import express from "express";
import cookieParser from "cookie-parser";
import path from "path";
import http from "http";
import { Server } from "socket.io";
import jwt from "jsonwebtoken";

import mongoose from "mongoose";
import connectDB from "./config/db.js";
import paths from "./utils/pathUtil.js";
import { setIO } from "./utils/socket.js";
import Conversation from "./models/Conversation.js";
import { markConversationRead } from "./services/messagingService.js";

import authRouter from "./routes/authRouter.js";
import userRouter from "./routes/01_router.js";
import hostRouter from "./routes/02_hostRouter.js";
import experienceRouter from "./routes/experienceRouter.js";
import adminRouter from "./routes/adminRouter.js";
import chatbotRouter from "./routes/chatbotRouter.js";
import { pageNotFound } from "./controller/03_Errors.js";
import { optionalAuth } from "./middleware/auth.js";

// Connect to MongoDB
connectDB();

const app = express();
app.disable("x-powered-by");

// Basic HTTP security headers
app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    next();
});

// Lightweight health check for deployment platforms (Render / Railway / load balancers)
app.get("/health", (req, res) => {
    res.json({
        ok: true,
        status: "healthy",
        dbConnected: mongoose.connection.readyState === 1,
        uptimeSeconds: Math.round(process.uptime()),
    });
});

// Trust reverse proxy (essential for Render / Cloud hosting HTTPS)
app.set("trust proxy", 1);

// View engine
app.set("view engine", "ejs");
app.set("views", "views");

// Body parsers (50mb limit to accommodate multi-photo uploads)
app.use(express.urlencoded({ extended: true, limit: "50mb" }));
app.use(express.json({ limit: "50mb" }));

// Cookie parser (needed for JWT from cookie)
app.use(cookieParser());

// Static files
app.use(express.static(path.join(paths, "public")));
// Serve uploaded property photos
app.use("/uploads", express.static(path.join(paths, "uploads")));

// Attach user to res.locals on every request (public pages still show login state)
app.use(optionalAuth);

// Global display currency preference (INR default, USD, EUR)
app.use((req, res, next) => {
    const rawCur = String(
        req.cookies?.staynest_currency ||
        req.user?.customerProfile?.preferredCurrency ||
        "INR"
    ).toUpperCase().trim();
    const cur = ["INR", "USD", "EUR"].includes(rawCur) ? rawCur : "INR";
    const meta = {
        INR: { symbol: "₹", rate: 1, locale: "en-IN" },
        USD: { symbol: "$", rate: 0.012, locale: "en-US" },
        EUR: { symbol: "€", rate: 0.011, locale: "de-DE" },
    }[cur];
    res.locals.activeCurrency = cur;
    res.locals.currencyMeta = meta;
    res.locals.formatPrice = (inrAmount) => {
        const amt = Math.round((Number(inrAmount) || 0) * meta.rate);
        return `${meta.symbol}${amt.toLocaleString(meta.locale)}`;
    };
    next();
});

// Routes
app.use(adminRouter);
app.use(authRouter);
app.use(userRouter);
app.use(hostRouter);
app.use(experienceRouter);
app.use(chatbotRouter);

// 404 handler
app.use(pageNotFound);

// Attach Socket.io for Real-time Host-Guest Chat
const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"],
    },
});
setIO(io);

function parseCookieHeader(cookieHeader = "") {
    const out = {};
    String(cookieHeader || "")
        .split(";")
        .forEach((part) => {
            const idx = part.indexOf("=");
            if (idx > 0) {
                const k = part.slice(0, idx).trim();
                const v = part.slice(idx + 1).trim();
                try {
                    out[k] = decodeURIComponent(v);
                } catch {
                    out[k] = v;
                }
            }
        });
    return out;
}

io.use((socket, next) => {
    try {
        const cookies = parseCookieHeader(socket.handshake.headers?.cookie || "");
        const token = cookies.staynest_token || socket.handshake.auth?.token || null;
        if (token && process.env.JWT_SECRET) {
            const decoded = jwt.verify(token, process.env.JWT_SECRET);
            if (decoded && decoded.id) {
                socket.userId = String(decoded.id);
            }
        }
    } catch {
        socket.userId = null;
    }
    next();
});

io.on("connection", (socket) => {
    if (socket.userId) {
        socket.join(`user_${socket.userId}`);
    }

    socket.on("join_user", (userId) => {
        if (socket.userId && (!userId || String(userId) === socket.userId)) {
            socket.join(`user_${socket.userId}`);
        }
    });

    socket.on("join_conversation", async (conversationId) => {
        try {
            if (!socket.userId || !conversationId) return;
            const isParticipant = await Conversation.exists({
                _id: conversationId,
                $or: [{ host: socket.userId }, { guest: socket.userId }],
            });
            if (isParticipant) {
                socket.join(`conversation_${conversationId}`);
            } else {
                socket.emit("socket_error", { message: "Forbidden: Not a participant in this conversation." });
            }
        } catch (err) {
            console.error("[Socket] join_conversation error:", err.message);
        }
    });

    socket.on("typing", (data) => {
        if (!socket.userId || !data || !data.conversationId) return;
        const room = `conversation_${data.conversationId}`;
        if (!socket.rooms.has(room)) return;
        socket.to(room).emit("user_typing", {
            conversationId: String(data.conversationId),
            userId: socket.userId,
            name: data.name || "",
            role: data.role || "",
        });
    });

    socket.on("stop_typing", (data) => {
        if (!socket.userId || !data || !data.conversationId) return;
        const room = `conversation_${data.conversationId}`;
        if (!socket.rooms.has(room)) return;
        socket.to(room).emit("user_stop_typing", {
            conversationId: String(data.conversationId),
            userId: socket.userId,
        });
    });

    socket.on("mark_read", async (data) => {
        try {
            if (!socket.userId || !data || !data.conversationId) return;
            await markConversationRead({
                conversationId: data.conversationId,
                readerUserId: socket.userId,
            });
        } catch (err) {
            console.error("[Socket] mark_read error:", err.message);
        }
    });
});

export { io };

const PORT = process.env.PORT || 3001;
server.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
        console.error(`[Server] Port ${PORT} is already in use. Stop the existing process on port ${PORT} before starting a new instance.`);
        process.exit(1);
    }
    throw err;
});
server.listen(PORT, () => {
    console.log(`StayNest running on http://localhost:${PORT}`);
});
