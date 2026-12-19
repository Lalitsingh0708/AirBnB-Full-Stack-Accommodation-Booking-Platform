import "dotenv/config";
import express from "express";
import cookieParser from "cookie-parser";
import http from "http";
import path from "path";
import mongoose from "mongoose";
import assert from "assert";

import connectDB from "../config/db.js";
import paths from "../utils/pathUtil.js";
import { optionalAuth } from "../middleware/auth.js";
import authRouter from "../routes/authRouter.js";
import userRouter from "../routes/01_router.js";
import hostRouter from "../routes/02_hostRouter.js";
import experienceRouter from "../routes/experienceRouter.js";
import adminRouter from "../routes/adminRouter.js";
import chatbotRouter from "../routes/chatbotRouter.js";
import { pageNotFound } from "../controller/03_Errors.js";

import User from "../models/User.js";
import Property from "../models/Property.js";
import Booking from "../models/Booking.js";
import AuditLog from "../models/AuditLog.js";

async function waitForDB(timeoutMs = 15000) {
    const start = Date.now();
    while (mongoose.connection.readyState !== 1) {
        if (Date.now() - start > timeoutMs) throw new Error("MongoDB connection timeout");
        await new Promise((r) => setTimeout(r, 200));
    }
}

function buildApp() {
    const app = express();
    app.set("view engine", "ejs");
    app.set("views", path.join(paths, "views"));
    app.use(express.urlencoded({ extended: true, limit: "10mb" }));
    app.use(express.json({ limit: "10mb" }));
    app.use(cookieParser());
    app.use(optionalAuth);
    app.use(adminRouter);
    app.use(authRouter);
    app.use(userRouter);
    app.use(hostRouter);
    app.use(experienceRouter);
    app.use(chatbotRouter);
    app.use(pageNotFound);
    return app;
}

async function req(baseUrl, route, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (opts.cookie) headers.Cookie = opts.cookie;
    const res = await fetch(`${baseUrl}${route}`, {
        method: opts.method || "GET",
        headers,
        body: opts.body,
        redirect: "manual",
    });
    const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, headers: res.headers, setCookies, text, json };
}

function getCookie(setCookies) {
    for (const c of setCookies || []) {
        if (c.startsWith("staynest_token=")) return c.split(";")[0];
    }
    return null;
}

async function main() {
    await connectDB();
    await waitForDB();

    const app = buildApp();
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;
    console.log(`[ChatbotE2E] Server on ${baseUrl}`);

    const suffix = Date.now();
    const pwd = "ChatbotAudit@123";
    const createdUsers = [];
    let tempBookingId = null;

    try {
        const [guestUser, hostUser] = await Promise.all([
            User.create({
                name: "Chatbot Test Guest",
                email: `chatbot.guest.${suffix}@staynest.test`,
                password: pwd,
                role: "guest",
                userType: "customer",
                isEmailVerified: true,
                isActive: true,
            }),
            User.create({
                name: "Chatbot Test Host",
                email: `chatbot.host.${suffix}@staynest.test`,
                password: pwd,
                role: "host",
                userType: "host",
                isEmailVerified: true,
                isApproved: true,
                isActive: true,
            }),
        ]);
        createdUsers.push(guestUser._id, hostUser._id);

        const login = async (email) => {
            const r = await req(baseUrl, "/auth/login", {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({ email, password: pwd }),
            });
            return getCookie(r.setCookies);
        };

        const [guestCookie, hostCookie] = await Promise.all([
            login(guestUser.email),
            login(hostUser.email),
        ]);
        assert(guestCookie && hostCookie, "Guest and Host login cookies must be issued");

        const pubProp = await Property.findOne({ status: "PUBLISHED" }).lean();
        assert(pubProp, "At least one PUBLISHED Property must exist in DB");
        const propertyRef = pubProp.legacyHomeId || String(pubProp._id);

        const checkIn = new Date(Date.now() + 7 * 86400000);
        const checkOut = new Date(Date.now() + 9 * 86400000);
        const booking = await Booking.create({
            property: propertyRef,
            propertyTitle: pubProp.title || "Test Villa",
            propertyCity: pubProp.city || pubProp.location || "Delhi",
            guest: guestUser._id,
            host: hostUser._id,
            checkIn,
            checkOut,
            guests: 2,
            totalNights: 2,
            pricePerNight: pubProp.pricePerNight || pubProp.price || 3500,
            serviceFee: 450,
            totalAmount: (pubProp.pricePerNight || pubProp.price || 3500) * 2 + 450,
            status: "confirmed",
            paymentMethod: "razorpay",
            paymentStatus: "paid",
        });
        tempBookingId = booking._id;

        // 1. Widget present on public page, hidden on messaging & checkout pages
        const homeRes = await req(baseUrl, "/");
        assert.strictEqual(homeRes.status, 200, "GET / must return 200");
        assert(homeRes.text.includes('id="sn-bot-launcher"'), "GET / must render #sn-bot-launcher");
        assert(homeRes.text.includes('id="sn-bot-panel"'), "GET / must render #sn-bot-panel");
        assert(homeRes.text.includes("StayNest Concierge"), "GET / must render StayNest Concierge");

        const guestMsgRes = await req(baseUrl, "/messages", { cookie: guestCookie });
        assert.strictEqual(guestMsgRes.status, 200, "GET /messages must return 200");
        assert(!guestMsgRes.text.includes('id="sn-bot-launcher"'), "GET /messages must NOT render #sn-bot-launcher");

        const hostMsgRes = await req(baseUrl, "/host/messages", { cookie: hostCookie });
        assert.strictEqual(hostMsgRes.status, 200, "GET /host/messages must return 200");
        assert(!hostMsgRes.text.includes('id="sn-bot-launcher"'), "GET /host/messages must NOT render #sn-bot-launcher");

        // 2. Input validation
        const emptyRes = await req(baseUrl, "/api/chatbot/message", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ message: "   " }),
        });
        assert.strictEqual(emptyRes.status, 400, "Empty message must return 400");

        const longRes = await req(baseUrl, "/api/chatbot/message", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ message: "a".repeat(1001) }),
        });
        assert.strictEqual(longRes.status, 400, "Overlong message (>1000 chars) must return 400");

        // 3. Anonymous stays query
        const anonStays = await req(baseUrl, "/api/chatbot/message", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ message: "Show me available stays", currentPath: "/" }),
        });
        assert.strictEqual(anonStays.status, 200, "Anonymous stays query must return 200");
        assert(anonStays.json && anonStays.json.success === true, "Response must have success: true");
        assert.strictEqual(anonStays.json.provider, "gemini", `Expected live Gemini reply, got provider=${anonStays.json.provider}`);
        assert(typeof anonStays.json.reply === "string" && anonStays.json.reply.trim().length > 10, "Reply must be non-empty");
        console.log(`[ChatbotE2E] Anon stays provider=${anonStays.json.provider} replySnippet=${JSON.stringify(anonStays.json.reply.slice(0, 140))}`);

        // 3b. General travel guide query (destination not in DB still gets full AI places recommendations)
        const rishikeshQuery = await req(baseUrl, "/api/chatbot/message", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ message: "suggest me some places to visit in rishikesh", currentPath: "/" }),
        });
        assert.strictEqual(rishikeshQuery.status, 200, "Rishikesh travel query must return 200");
        assert(rishikeshQuery.json?.success === true, "Rishikesh query must succeed");
        assert.strictEqual(rishikeshQuery.json.provider, "gemini", "Rishikesh query must use Gemini");
        const lowerRishikesh = rishikeshQuery.json.reply.toLowerCase();
        assert(
            lowerRishikesh.includes("laxman") || lowerRishikesh.includes("ram jhula") || lowerRishikesh.includes("triveni") || lowerRishikesh.includes("ganga") || lowerRishikesh.includes("beatles"),
            `Expected real Rishikesh sightseeing places in reply, got: ${rishikeshQuery.json.reply}`
        );
        console.log(`[ChatbotE2E] Rishikesh travel provider=${rishikeshQuery.json.provider} replySnippet=${JSON.stringify(rishikeshQuery.json.reply.slice(0, 220))}`);

        // 4. Anonymous booking query must NOT leak test guest's booking
        const anonBookings = await req(baseUrl, "/api/chatbot/message", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ message: "What are my bookings?", currentPath: "/" }),
        });
        assert.strictEqual(anonBookings.status, 200, "Anonymous bookings query must return 200");
        assert(anonBookings.json?.success === true, "Anon bookings query must succeed");
        assert.strictEqual(anonBookings.json.provider, "gemini", `Expected live Gemini reply, got provider=${anonBookings.json.provider}`);
        assert(!anonBookings.json.reply.includes("Chatbot Test Guest"), "Anonymous reply must not reveal authenticated user details");
        assert(!anonBookings.json.reply.includes(String(booking._id)), "Anonymous reply must not reveal private booking ID");
        console.log(`[ChatbotE2E] Anon bookings provider=${anonBookings.json.provider} replySnippet=${JSON.stringify(anonBookings.json.reply.slice(0, 140))}`);

        // 5. Authenticated guest bookings query
        const guestBookings = await req(baseUrl, "/api/chatbot/message", {
            method: "POST",
            cookie: guestCookie,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ message: "What are my bookings?", currentPath: "/bookings" }),
        });
        assert.strictEqual(guestBookings.status, 200, "Guest bookings query must return 200");
        assert(guestBookings.json?.success === true, "Guest bookings query must succeed");
        assert.strictEqual(guestBookings.json.provider, "gemini", `Expected live Gemini reply, got provider=${guestBookings.json.provider}`);
        assert(typeof guestBookings.json.reply === "string" && guestBookings.json.reply.trim().length > 10, "Guest reply must be non-empty");
        console.log(`[ChatbotE2E] Guest bookings provider=${guestBookings.json.provider} replySnippet=${JSON.stringify(guestBookings.json.reply.slice(0, 160))}`);

        // 6. Authenticated host bookings query
        const hostBookings = await req(baseUrl, "/api/chatbot/message", {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ message: "Show my host reservations and today schedule", currentPath: "/host/today" }),
        });
        assert.strictEqual(hostBookings.status, 200, "Host bookings query must return 200");
        assert(hostBookings.json?.success === true, "Host bookings query must succeed");
        assert.strictEqual(hostBookings.json.provider, "gemini", `Expected live Gemini reply, got provider=${hostBookings.json.provider}`);
        assert(typeof hostBookings.json.reply === "string" && hostBookings.json.reply.trim().length > 10, "Host reply must be non-empty");
        console.log(`[ChatbotE2E] Host bookings provider=${hostBookings.json.provider} replySnippet=${JSON.stringify(hostBookings.json.reply.slice(0, 160))}`);

        console.log("CHATBOT_E2E_PASSED");
    } finally {
        if (tempBookingId) {
            await Booking.deleteOne({ _id: tempBookingId });
        }
        if (createdUsers.length) {
            await AuditLog.deleteMany({ actor: { $in: createdUsers } });
            await User.deleteMany({ _id: { $in: createdUsers } });
        }
        if (typeof server.closeAllConnections === "function") {
            server.closeAllConnections();
        }
        await new Promise((r) => server.close(r));
        await mongoose.disconnect().catch(() => {});
    }
    process.exit(0);
}

main().catch((err) => {
    console.error("CHATBOT_E2E_FAILED:", err);
    process.exit(1);
});
