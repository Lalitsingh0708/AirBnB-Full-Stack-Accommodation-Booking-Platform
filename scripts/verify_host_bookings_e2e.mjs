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
import { pageNotFound } from "../controller/03_Errors.js";

import User from "../models/User.js";
import Property from "../models/Property.js";
import Booking from "../models/Booking.js";
import Conversation from "../models/Conversation.js";
import Notification from "../models/Notification.js";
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
    app.use(authRouter);
    app.use(userRouter);
    app.use(hostRouter);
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
    console.log(`[HostBookingsE2E] Server on ${baseUrl}`);

    const suffix = Date.now();
    const pwd = "HostBooking@123";
    const createdUsers = [];
    let tempProp = null;
    let tempBooking = null;
    let tempConvId = null;

    try {
        const [guestUser, hostUser, otherHostUser] = await Promise.all([
            User.create({
                name: "Booking Test Guest",
                email: `hb.guest.${suffix}@staynest.test`,
                password: pwd,
                phone: "+919811122233",
                role: "guest",
                userType: "customer",
                isEmailVerified: true,
                isActive: true,
            }),
            User.create({
                name: "Booking Test Host",
                email: `hb.host.${suffix}@staynest.test`,
                password: pwd,
                role: "host",
                userType: "host",
                isEmailVerified: true,
                isApproved: true,
                isActive: true,
            }),
            User.create({
                name: "Intruder Host",
                email: `hb.other.${suffix}@staynest.test`,
                password: pwd,
                role: "host",
                userType: "host",
                isEmailVerified: true,
                isApproved: true,
                isActive: true,
            }),
        ]);
        createdUsers.push(guestUser._id, hostUser._id, otherHostUser._id);

        const login = async (email) => {
            const r = await req(baseUrl, "/auth/login", {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({ email, password: pwd }),
            });
            return getCookie(r.setCookies);
        };

        const [guestCookie, hostCookie, otherHostCookie] = await Promise.all([
            login(guestUser.email),
            login(hostUser.email),
            login(otherHostUser.email),
        ]);
        assert(guestCookie && hostCookie && otherHostCookie, "All 3 cookies must be issued");

        tempProp = await Property.create({
            host: hostUser._id,
            title: `Host Bookings Test Villa ${suffix}`,
            description: "Luxury heritage villa for automated host bookings E2E verification.",
            propertyType: "Villa",
            city: "Jaipur",
            state: "Rajasthan",
            address: "Jaipur, Rajasthan",
            pricePerNight: 4000,
            maxGuests: 4,
            bedrooms: 2,
            bathrooms: 2,
            status: "PUBLISHED",
        });

        tempBooking = await Booking.create({
            property: String(tempProp._id),
            propertyTitle: tempProp.title,
            propertyCity: tempProp.city,
            guest: guestUser._id,
            host: hostUser._id,
            checkIn: new Date(Date.now() + 5 * 86400000),
            checkOut: new Date(Date.now() + 7 * 86400000),
            guests: 2,
            totalNights: 2,
            pricePerNight: 4000,
            serviceFee: 450,
            totalAmount: 8450,
            status: "confirmed",
            paymentMethod: "razorpay",
            paymentStatus: "paid",
        });

        // 1. Render Host Bookings page
        const pageRes = await req(baseUrl, "/host/bookings", { cookie: hostCookie });
        assert.strictEqual(pageRes.status, 200, "GET /host/bookings must return 200");
        assert(pageRes.text.includes(tempProp.title), "Bookings page must show property title");
        assert(pageRes.text.includes("Booking Test Guest"), "Bookings page must show guest name");
        assert(pageRes.text.includes("+919811122233"), "Bookings page must show guest phone number");
        assert(pageRes.text.includes("Cancel Booking"), "Bookings page must show Cancel Booking action");
        assert(pageRes.text.includes("Message Guest"), "Bookings page must show Message Guest action");

        // 2. Ownership isolation (another host must get 403)
        const intruderMsg = await req(baseUrl, `/host/api/bookings/${tempBooking._id}/message`, {
            method: "POST",
            cookie: otherHostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ messageText: "Intruder message" }),
        });
        assert.strictEqual(intruderMsg.status, 403, "Non-owner host message must return 403");

        const intruderCancel = await req(baseUrl, `/host/api/bookings/${tempBooking._id}/cancel`, {
            method: "POST",
            cookie: otherHostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ reason: "Unauthorized cancel attempt" }),
        });
        assert.strictEqual(intruderCancel.status, 403, "Non-owner host cancel must return 403");

        // 3. Input validation
        const emptyMsgRes = await req(baseUrl, `/host/api/bookings/${tempBooking._id}/message`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ messageText: "   " }),
        });
        assert.strictEqual(emptyMsgRes.status, 400, "Empty guest message must return 400");

        const shortReasonRes = await req(baseUrl, `/host/api/bookings/${tempBooking._id}/cancel`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ reason: "No" }),
        });
        assert.strictEqual(shortReasonRes.status, 400, "Too short cancellation reason must return 400");

        // 4. Send message to guest (in-app chat + phone number + email flag)
        const msgRes = await req(baseUrl, `/host/api/bookings/${tempBooking._id}/message`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
                messageText: "Hi! Check-in gates open at 1 PM.",
                phone: "+919811122233",
                sendEmail: true,
            }),
        });
        assert.strictEqual(msgRes.status, 200, "Host message guest must return 200");
        assert.strictEqual(msgRes.json?.success, true);
        assert.strictEqual(msgRes.json?.phoneUsed, "+919811122233");
        tempConvId = msgRes.json?.conversationId;
        assert(tempConvId, "Conversation ID must be returned");

        // 5. Cancel booking with host reason
        const customReason = "Plumbing repair emergency on the villa roof.";
        const cancelRes = await req(baseUrl, `/host/api/bookings/${tempBooking._id}/cancel`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ reason: customReason }),
        });
        assert.strictEqual(cancelRes.status, 200, "Host booking cancellation must return 200");
        assert.strictEqual(cancelRes.json?.success, true);
        assert.strictEqual(cancelRes.json?.booking?.status, "cancelled");
        assert.strictEqual(cancelRes.json?.booking?.paymentStatus, "refunded");
        assert.strictEqual(cancelRes.json?.booking?.cancellationReason, customReason);

        // 6. Verify DB persistence, conversation notice, notification, and guest /bookings view
        const updatedBooking = await Booking.findById(tempBooking._id).lean();
        assert.strictEqual(updatedBooking.status, "cancelled");
        assert.strictEqual(updatedBooking.cancelledBy, "host");
        assert.strictEqual(updatedBooking.cancellationReason, customReason);

        const convDoc = await Conversation.findById(tempConvId).lean();
        assert(
            convDoc && convDoc.messages.some((m) => m.text.includes(customReason)),
            "Conversation must include cancellation notice with host's reason"
        );

        const notifDoc = await Notification.findOne({ recipient: guestUser._id, type: "BOOKING_CANCELLED" }).lean();
        assert(notifDoc && notifDoc.message.includes(customReason), "Guest notification must include host's cancellation reason");

        const guestBookingsPage = await req(baseUrl, "/bookings", { cookie: guestCookie });
        assert.strictEqual(guestBookingsPage.status, 200);
        assert(guestBookingsPage.text.includes(customReason), "Guest /bookings page must display cancellation reason");

        // 7. Double cancel rejected
        const doubleCancel = await req(baseUrl, `/host/api/bookings/${tempBooking._id}/cancel`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ reason: "Second attempt" }),
        });
        assert.strictEqual(doubleCancel.status, 400, "Cancelling an already cancelled booking must return 400");

        console.log("HOST_BOOKINGS_E2E_PASSED");
    } finally {
        if (tempConvId) await Conversation.deleteOne({ _id: tempConvId });
        if (tempBooking) await Booking.deleteOne({ _id: tempBooking._id });
        if (tempProp) await Property.deleteOne({ _id: tempProp._id });
        if (createdUsers.length) {
            await Notification.deleteMany({ recipient: { $in: createdUsers } });
            await AuditLog.deleteMany({ actor: { $in: createdUsers } });
            await User.deleteMany({ _id: { $in: createdUsers } });
        }
        server.closeAllConnections?.();
        server.close();
        await Promise.race([
            mongoose.disconnect().catch(() => {}),
            new Promise((r) => setTimeout(r, 1500)),
        ]);
    }
    process.exit(0);
}

main().catch(async (err) => {
    console.error("[HostBookingsE2E FAILED]", err);
    await Promise.race([
        mongoose.disconnect().catch(() => {}),
        new Promise((r) => setTimeout(r, 1500)),
    ]);
    process.exit(1);
});
