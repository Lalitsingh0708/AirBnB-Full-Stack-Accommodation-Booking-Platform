import "dotenv/config";
import express from "express";
import cookieParser from "cookie-parser";
import http from "http";
import path from "path";
import mongoose from "mongoose";
import assert from "assert";
import jwt from "jsonwebtoken";
import { Server } from "socket.io";

import connectDB from "../config/db.js";
import paths from "../utils/pathUtil.js";
import { setIO } from "../utils/socket.js";
import { optionalAuth } from "../middleware/auth.js";
import authRouter from "../routes/authRouter.js";
import userRouter from "../routes/01_router.js";
import hostRouter from "../routes/02_hostRouter.js";
import experienceRouter from "../routes/experienceRouter.js";
import adminRouter from "../routes/adminRouter.js";
import { pageNotFound } from "../controller/03_Errors.js";

import User from "../models/User.js";
import Property from "../models/Property.js";
import Experience from "../models/Experience.js";
import Service from "../models/Service.js";
import Conversation from "../models/Conversation.js";
import { markConversationRead } from "../services/messagingService.js";

async function waitForDB(timeoutMs = 15000) {
    const start = Date.now();
    while (mongoose.connection.readyState !== 1) {
        if (Date.now() - start > timeoutMs) throw new Error("MongoDB connection timeout");
        await new Promise((r) => setTimeout(r, 200));
    }
}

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

function buildTestAppAndSocket() {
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
    app.use(pageNotFound);

    const server = http.createServer(app);
    const io = new Server(server, { cors: { origin: "*", methods: ["GET", "POST"] } });
    setIO(io);

    io.use((socket, next) => {
        try {
            const cookies = parseCookieHeader(socket.handshake.headers?.cookie || "");
            const token = cookies.staynest_token || socket.handshake.auth?.token || null;
            if (token && process.env.JWT_SECRET) {
                const decoded = jwt.verify(token, process.env.JWT_SECRET);
                if (decoded && decoded.id) socket.userId = String(decoded.id);
            }
        } catch {
            socket.userId = null;
        }
        next();
    });

    io.on("connection", (socket) => {
        if (socket.userId) socket.join(`user_${socket.userId}`);

        socket.on("join_user", (userId) => {
            if (socket.userId && (!userId || String(userId) === socket.userId)) {
                socket.join(`user_${socket.userId}`);
            }
        });

        socket.on("join_conversation", async (conversationId) => {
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
        });

        socket.on("mark_read", async (data) => {
            if (!socket.userId || !data || !data.conversationId) return;
            await markConversationRead({ conversationId: data.conversationId, readerUserId: socket.userId });
        });
    });

    return { app, server, io };
}

function makeAuthCookie(userId) {
    const token = jwt.sign({ id: String(userId) }, process.env.JWT_SECRET, {
        expiresIn: process.env.JWT_EXPIRES_IN || "7d",
    });
    return { token, cookie: `staynest_token=${token}` };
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
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, text, json };
}

// Lightweight Engine.IO/Socket.IO v4 WebSocket client using Node 24 native WebSocket
function connectSocketClient(port, token) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket`);
        const listeners = new Map();
        const queuedEvents = [];

        const dispatch = (event, payload) => {
            const cbs = listeners.get(event) || [];
            if (cbs.length === 0) {
                queuedEvents.push({ event, payload });
            } else {
                cbs.forEach((cb) => cb(payload));
            }
        };

        const client = {
            emit(event, payload) {
                ws.send(`42${JSON.stringify([event, payload])}`);
            },
            waitFor(event, predicate = null, timeoutMs = 6000) {
                const queuedIdx = queuedEvents.findIndex(
                    (e) => e.event === event && (!predicate || predicate(e.payload))
                );
                if (queuedIdx >= 0) {
                    const [hit] = queuedEvents.splice(queuedIdx, 1);
                    return Promise.resolve(hit.payload);
                }
                return new Promise((resWait, rejWait) => {
                    const t = setTimeout(() => rejWait(new Error(`Timeout waiting for socket event: ${event}`)), timeoutMs);
                    const arr = listeners.get(event) || [];
                    const fn = (data) => {
                        if (predicate && !predicate(data)) return;
                        clearTimeout(t);
                        listeners.set(event, (listeners.get(event) || []).filter((x) => x !== fn));
                        resWait(data);
                    };
                    arr.push(fn);
                    listeners.set(event, arr);
                });
            },
            close() {
                try { ws.close(); } catch {}
            },
        };

        ws.addEventListener("message", (ev) => {
            const raw = String(ev.data || "");
            if (raw === "2") {
                ws.send("3");
                return;
            }
            if (raw.startsWith("0")) {
                ws.send(`40${JSON.stringify({ token })}`);
                return;
            }
            if (raw.startsWith("40")) {
                resolve(client);
                return;
            }
            if (raw.startsWith("42")) {
                try {
                    const [event, payload] = JSON.parse(raw.slice(2));
                    dispatch(event, payload);
                } catch {}
            }
        });

        ws.addEventListener("error", (err) => reject(err));
    });
}

async function run() {
    await connectDB();
    await waitForDB();

    const ts = Date.now();
    const createdUserIds = [];
    const createdPropIds = [];
    const createdExpIds = [];
    const createdSvcIds = [];
    const createdConvIds = [];

    const { server, io } = buildTestAppAndSocket();
    await new Promise((r) => server.listen(0, r));
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const socketsToClose = [];

    try {
        console.log(`[E2E Messaging] Running against temporary server on ${baseUrl}`);

        // 1. Create Host A, Other Host B, Guest 1, Guest 2
        const hostA = await User.create({
            name: "E2E Messaging Host",
            email: `msg.host.${ts}@staynest.test`,
            password: "Password@123",
            role: "host",
            userType: "host",
            isApproved: true,
            isEmailVerified: true,
            isActive: true,
        });
        createdUserIds.push(hostA._id);

        const hostB = await User.create({
            name: "Other Host Intruder",
            email: `msg.hostb.${ts}@staynest.test`,
            password: "Password@123",
            role: "host",
            userType: "host",
            isApproved: true,
            isEmailVerified: true,
            isActive: true,
        });
        createdUserIds.push(hostB._id);

        const guest1 = await User.create({
            name: "Rahul Sharma Test",
            email: `msg.guest1.${ts}@staynest.test`,
            password: "Password@123",
            role: "guest",
            userType: "customer",
            isApproved: true,
            isEmailVerified: true,
            isActive: true,
        });
        createdUserIds.push(guest1._id);

        const guest2 = await User.create({
            name: "Priya Singh Test",
            email: `msg.guest2.${ts}@staynest.test`,
            password: "Password@123",
            role: "guest",
            userType: "customer",
            isApproved: true,
            isEmailVerified: true,
            isActive: true,
        });
        createdUserIds.push(guest2._id);

        // 2. Create 2 Properties, 1 Experience, 1 Service owned by Host A
        const prop1 = await Property.create({
            host: hostA._id,
            title: `Luxury Apartment in Agra ${ts}`,
            description: "Spacious modern luxury apartment overlooking the Taj Mahal skyline with high-speed Wi-Fi and private balcony.",
            legacyHomeId: `e2e_prop1_${ts}`,
            propertyType: "Apartment",
            address: "12 Taj East Gate Road, Agra",
            city: "Agra",
            state: "UP",
            pricePerNight: 4200,
            maxGuests: 4,
            bedrooms: 2,
            bathrooms: 2,
            status: "PUBLISHED",
            isPublished: true,
            photos: ["/images/isometric-house.jpg"],
        });
        createdPropIds.push(prop1._id);

        const prop2 = await Property.create({
            host: hostA._id,
            title: `Premium Villa in Jaipur ${ts}`,
            description: "Heritage Rajasthani courtyard villa with lush garden, serene veranda, and dedicated parking in Jaipur.",
            legacyHomeId: `e2e_prop2_${ts}`,
            propertyType: "Villa",
            address: "44 Civil Lines, Jaipur",
            city: "Jaipur",
            state: "Rajasthan",
            pricePerNight: 7500,
            maxGuests: 6,
            bedrooms: 3,
            bathrooms: 3,
            status: "PUBLISHED",
            isPublished: true,
            photos: ["/images/isometric-house.jpg"],
        });
        createdPropIds.push(prop2._id);

        const exp1 = await Experience.create({
            host: hostA._id,
            category: "History and culture",
            title: `Taj Mahal Heritage Tour ${ts}`,
            status: "PUBLISHED",
            isPublished: true,
            photos: ["/images/experiences/art_and_design.png"],
        });
        createdExpIds.push(exp1._id);

        const svc1 = await Service.create({
            host: hostA._id,
            category: "Photography",
            title: `Photography Service Jaipur ${ts}`,
            location: { city: "Jaipur", state: "Rajasthan" },
            status: "PUBLISHED",
            isPublished: true,
            photos: ["/images/services/photographer.png"],
        });
        createdSvcIds.push(svc1._id);

        const authHostA = makeAuthCookie(hostA._id);
        const authHostB = makeAuthCookie(hostB._id);
        const authGuest1 = makeAuthCookie(guest1._id);
        const authGuest2 = makeAuthCookie(guest2._id);

        // 3. Same Guest 1 messages Host A across 4 DIFFERENT listings -> 4 distinct conversations
        const startProp1 = await req(baseUrl, `/homes/${prop1.legacyHomeId}/message`, {
            method: "POST",
            cookie: authGuest1.cookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ messageText: "Hi, is Luxury Apartment available this weekend?" }),
        });
        assert.strictEqual(startProp1.status, 200);
        assert.strictEqual(startProp1.json.success, true);
        const convProp1Id = startProp1.json.conversationId;
        createdConvIds.push(convProp1Id);

        const startProp2 = await req(baseUrl, "/api/messages/start", {
            method: "POST",
            cookie: authGuest1.cookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
                listingType: "property",
                listingId: String(prop2._id),
                messageText: "Hello, does the Jaipur Villa have a heated pool?",
            }),
        });
        assert.strictEqual(startProp2.status, 200);
        const convProp2Id = startProp2.json.conversationId;
        createdConvIds.push(convProp2Id);

        const startExp1 = await req(baseUrl, "/api/messages/start", {
            method: "POST",
            cookie: authGuest1.cookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
                listingType: "experience",
                listingId: String(exp1._id),
                messageText: "What time does the Taj Mahal Heritage Tour start?",
            }),
        });
        assert.strictEqual(startExp1.status, 200);
        const convExp1Id = startExp1.json.conversationId;
        createdConvIds.push(convExp1Id);

        const startSvc1 = await req(baseUrl, "/api/messages/start", {
            method: "POST",
            cookie: authGuest1.cookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
                listingType: "service",
                listingId: String(svc1._id),
                messageText: "Do you offer sunrise photo sessions?",
            }),
        });
        assert.strictEqual(startSvc1.status, 200);
        const convSvc1Id = startSvc1.json.conversationId;
        createdConvIds.push(convSvc1Id);

        const uniqueIds = new Set([convProp1Id, convProp2Id, convExp1Id, convSvc1Id]);
        assert.strictEqual(uniqueIds.size, 4, "Same guest messaging same host about 4 listings MUST create 4 distinct conversations");
        console.log("[PASS] 4 separate conversations created across Property 1, Property 2, Experience 1, Service 1");

        // 4. Same Guest 1 messages Property 1 again -> MUST reuse existing conversation (no duplicate)
        const repeatProp1 = await req(baseUrl, "/api/messages/start", {
            method: "POST",
            cookie: authGuest1.cookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
                listingType: "property",
                listingId: String(prop1._id),
                messageText: "Also checking if early check-in is okay.",
            }),
        });
        assert.strictEqual(repeatProp1.status, 200);
        assert.strictEqual(repeatProp1.json.conversationId, convProp1Id, "Must reuse existing conversation for same guest+listing");
        assert.strictEqual(repeatProp1.json.messages.length, 2, "Existing conversation must preserve previous messages");
        console.log("[PASS] Reusing existing conversation on repeat message for same guest + listing (no duplicates)");

        // 5. Guest 2 contacts Host A on Property 1 ONLY
        const g2Prop1 = await req(baseUrl, "/api/messages/start", {
            method: "POST",
            cookie: authGuest2.cookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
                listingType: "property",
                listingId: String(prop1._id),
                messageText: "Hi Host, Priya here inquiring about Agra flat!",
            }),
        });
        assert.strictEqual(g2Prop1.status, 200);
        createdConvIds.push(g2Prop1.json.conversationId);

        // 6. Verify Host Inbox grouping (Properties, Experiences, Services) & unread counts
        const inboxRes = await req(baseUrl, "/host/api/messages/inbox", {
            cookie: authHostA.cookie,
            headers: { Accept: "application/json" },
        });
        assert.strictEqual(inboxRes.status, 200);
        const { categories, totalUnread, selectedListing, activeConversation } = inboxRes.json;
        assert.strictEqual(selectedListing, null, "Fresh inbox must NOT auto-select a listing");
        assert.strictEqual(activeConversation, null, "Fresh inbox must NOT auto-open a chat");
        assert.strictEqual(categories.properties.length, 2);
        assert.strictEqual(categories.experiences.length, 1);
        assert.strictEqual(categories.services.length, 1);
        assert.strictEqual(totalUnread, 6, "Expected 6 unread messages across Host A listings (2+1+1+1+1)");

        // Listing-scoped APIs must NOT mix guests/messages across listings
        const listProp1Res = await req(baseUrl, `/host/api/messages/listing/property/${prop1._id}`, {
            cookie: authHostA.cookie,
            headers: { Accept: "application/json" },
        });
        assert.strictEqual(listProp1Res.status, 200);
        assert.strictEqual(listProp1Res.json.guestConversations.length, 2, "Property 1 should list Rahul & Priya only");

        const listProp2Res = await req(baseUrl, `/host/api/messages/listing/property/${prop2._id}`, {
            cookie: authHostA.cookie,
            headers: { Accept: "application/json" },
        });
        assert.strictEqual(listProp2Res.status, 200);
        assert.strictEqual(listProp2Res.json.guestConversations.length, 1, "Property 2 should list Rahul only");
        assert.strictEqual(listProp2Res.json.guestConversations[0]._id, convProp2Id);

        const listSvcRes = await req(baseUrl, `/host/api/messages/listing/service/${svc1._id}`, {
            cookie: authHostA.cookie,
            headers: { Accept: "application/json" },
        });
        assert.strictEqual(listSvcRes.status, 200);
        assert.strictEqual(listSvcRes.json.guestConversations.length, 1);
        assert.strictEqual(listSvcRes.json.guestConversations[0]._id, convSvc1Id);
        console.log("[PASS] Host listing-based grouping & per-listing guest filtering verified");

        // 7. Render SSR Host & Guest Inbox HTML pages (fresh closed state + explicit deep-link state)
        const freshHostPage = await req(baseUrl, "/host/messages", {
            cookie: authHostA.cookie,
        });
        assert.strictEqual(freshHostPage.status, 200);
        const freshHostHtmlBody = freshHostPage.text.split('<script src="/socket.io/socket.io.js">')[0];
        assert(freshHostHtmlBody.includes("cat-group is-collapsed"), "Categories should start collapsed on /host/messages");
        assert(!freshHostHtmlBody.includes('id="chat-header"'), "Fresh /host/messages must NOT auto-open a chat");

        const freshGuestPage = await req(baseUrl, "/messages", {
            cookie: authGuest1.cookie,
        });
        assert.strictEqual(freshGuestPage.status, 200);
        const freshGuestHtmlBody = freshGuestPage.text.split('<script src="/socket.io/socket.io.js">')[0];
        assert(!freshGuestHtmlBody.includes('id="guest-reply-form"'), "Fresh /messages must NOT auto-open a chat");

        const hostPage = await req(baseUrl, `/host/messages?type=property&listing=${prop1._id}&c=${convProp1Id}`, {
            cookie: authHostA.cookie,
        });
        assert.strictEqual(hostPage.status, 200);
        assert(hostPage.text.includes("Properties") && hostPage.text.includes("Experiences") && hostPage.text.includes("Services"));
        assert(hostPage.text.includes(prop1.title) && hostPage.text.includes(exp1.title) && hostPage.text.includes(svc1.title));

        const guestPage = await req(baseUrl, `/messages?c=${convExp1Id}`, {
            cookie: authGuest1.cookie,
        });
        assert.strictEqual(guestPage.status, 200);
        assert(guestPage.text.includes("E2E Messaging Host"));
        assert(guestPage.text.includes("Experience") && guestPage.text.includes(exp1.title));
        console.log("[PASS] SSR Host & Guest Inbox pages render cleanly with listing & category context");

        // 8. Non-participant HTTP authorization checks (403)
        const hostIntruderRead = await req(baseUrl, `/host/api/messages/conversation/${convProp1Id}`, {
            cookie: authHostB.cookie,
            headers: { Accept: "application/json" },
        });
        assert.strictEqual(hostIntruderRead.status, 403, "Host B must get 403 reading Host A conversation");

        const hostIntruderReply = await req(baseUrl, "/host/messages/reply", {
            method: "POST",
            cookie: authHostB.cookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ conversationId: convProp1Id, messageText: "Unauthorized reply" }),
        });
        assert.strictEqual(hostIntruderReply.status, 403, "Host B must get 403 replying to Host A conversation");

        const guestIntruderRead = await req(baseUrl, `/api/messages/conversation/${convProp1Id}`, {
            cookie: authGuest2.cookie,
            headers: { Accept: "application/json" },
        });
        assert.strictEqual(guestIntruderRead.status, 403, "Guest 2 must get 403 reading Guest 1 conversation");
        console.log("[PASS] Strict participant 403 access isolation verified");

        // 9. Socket.io Real-time Messaging, Read Receipts & Room Security
        const sockHostA = await connectSocketClient(port, authHostA.token);
        const sockGuest1 = await connectSocketClient(port, authGuest1.token);
        const sockHostB = await connectSocketClient(port, authHostB.token);
        socketsToClose.push(sockHostA, sockGuest1, sockHostB);

        // Unauthorized Socket join_conversation check
        const intruderErrPromise = sockHostB.waitFor("socket_error");
        sockHostB.emit("join_conversation", convSvc1Id);
        const intruderErr = await intruderErrPromise;
        assert(intruderErr && intruderErr.message.includes("Forbidden"), "Intruder socket must receive Forbidden on join_conversation");

        // Authorized joins on convSvc1Id
        sockHostA.emit("join_conversation", convSvc1Id);
        sockGuest1.emit("join_conversation", convSvc1Id);
        await new Promise((r) => setTimeout(r, 150));

        // Guest sends message -> Host receives real-time `new_message`
        const hostRecvPromise = sockHostA.waitFor("new_message");
        const guestSendRes = await req(baseUrl, `/api/messages/${convSvc1Id}/send`, {
            method: "POST",
            cookie: authGuest1.cookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ messageText: "Real-time check for photography service!" }),
        });
        assert.strictEqual(guestSendRes.status, 200);
        const hostRecv = await hostRecvPromise;
        assert.strictEqual(hostRecv.conversationId, convSvc1Id);
        assert.strictEqual(hostRecv.listingType, "service");
        assert.strictEqual(hostRecv.message.text, "Real-time check for photography service!");

        // Host opens Service conversation -> unread resets to 0 & Guest receives `messages_read`
        const guestReadReceiptPromise = sockGuest1.waitFor("messages_read");
        const hostOpenConv = await req(baseUrl, `/host/api/messages/conversation/${convSvc1Id}`, {
            cookie: authHostA.cookie,
            headers: { Accept: "application/json" },
        });
        assert.strictEqual(hostOpenConv.status, 200);
        assert.strictEqual(hostOpenConv.json.conversation.unreadCount, 0);
        const readReceipt = await guestReadReceiptPromise;
        assert.strictEqual(readReceipt.conversationId, convSvc1Id);
        assert.strictEqual(readReceipt.readerRole, "host");

        // Host replies -> Guest receives `new_message` -> Guest marks read -> Host receives `messages_read`
        const guestRecvPromise = sockGuest1.waitFor("new_message", (d) => d?.message?.senderRole === "host");
        const hostReplyRes = await req(baseUrl, "/host/messages/reply", {
            method: "POST",
            cookie: authHostA.cookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ conversationId: convSvc1Id, messageText: "Yes, 6 AM sunrise slots are open!" }),
        });
        assert.strictEqual(hostReplyRes.status, 200);
        const guestRecv = await guestRecvPromise;
        assert.strictEqual(guestRecv.message.senderRole, "host");
        assert.strictEqual(guestRecv.message.text, "Yes, 6 AM sunrise slots are open!");

        const hostReadReceiptPromise = sockHostA.waitFor("messages_read", (d) => d?.readerRole === "guest");
        const guestMarkReadRes = await req(baseUrl, `/api/messages/${convSvc1Id}/read`, {
            method: "POST",
            cookie: authGuest1.cookie,
            headers: { Accept: "application/json" },
        });
        assert.strictEqual(guestMarkReadRes.status, 200);
        const hostReceipt = await hostReadReceiptPromise;
        assert.strictEqual(hostReceipt.conversationId, convSvc1Id);
        assert.strictEqual(hostReceipt.readerRole, "guest");
        console.log("[PASS] Real-time Socket.io delivery, participant room security & bidirectional read receipts verified!");

        console.log("\nALL MESSAGING E2E ASSERTIONS PASSED!");
    } finally {
        socketsToClose.forEach((s) => s.close());
        if (createdConvIds.length) await Conversation.deleteMany({ _id: { $in: createdConvIds } }).catch(() => {});
        if (createdPropIds.length) await Property.deleteMany({ _id: { $in: createdPropIds } }).catch(() => {});
        if (createdExpIds.length) await Experience.deleteMany({ _id: { $in: createdExpIds } }).catch(() => {});
        if (createdSvcIds.length) await Service.deleteMany({ _id: { $in: createdSvcIds } }).catch(() => {});
        if (createdUserIds.length) await User.deleteMany({ _id: { $in: createdUserIds } }).catch(() => {});
        io.close();
        server.close();
        await mongoose.connection.close().catch(() => {});
    }
}

run()
    .then(() => process.exit(0))
    .catch((err) => {
        console.error("[E2E Messaging] FAILED:", err);
        process.exit(1);
    });
