import "dotenv/config";
import express from "express";
import cookieParser from "cookie-parser";
import http from "http";
import path from "path";
import mongoose from "mongoose";
import assert from "assert";
import jwt from "jsonwebtoken";
import vm from "vm";

import connectDB from "../config/db.js";
import paths from "../utils/pathUtil.js";
import { optionalAuth } from "../middleware/auth.js";
import hostRouter from "../routes/02_hostRouter.js";
import userRouter from "../routes/01_router.js";
import { pageNotFound } from "../controller/03_Errors.js";

import User from "../models/User.js";
import Property from "../models/Property.js";
import Booking from "../models/Booking.js";

async function waitForDB(timeoutMs = 15000) {
    const start = Date.now();
    while (mongoose.connection.readyState !== 1) {
        if (Date.now() - start > timeoutMs) throw new Error("MongoDB connection timeout");
        await new Promise((r) => setTimeout(r, 200));
    }
}

function makeCookie(userId) {
    const token = jwt.sign({ id: String(userId) }, process.env.JWT_SECRET, { expiresIn: "1d" });
    return `staynest_token=${token}`;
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

async function run() {
    await connectDB();
    await waitForDB();

    const app = express();
    app.set("view engine", "ejs");
    app.set("views", path.join(paths, "views"));
    app.use(express.urlencoded({ extended: true, limit: "10mb" }));
    app.use(express.json({ limit: "10mb" }));
    app.use(cookieParser());
    app.use(optionalAuth);
    app.use(userRouter);
    app.use(hostRouter);
    app.use(pageNotFound);

    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, r));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    const ts = Date.now();
    const createdUsers = [];
    const createdProps = [];
    const createdBookings = [];

    try {
        console.log(`[CalendarE2E] Server running on ${baseUrl}`);

        const hostA = await User.create({
            name: "Cal Host A",
            email: `cal.hosta.${ts}@staynest.test`,
            password: "Password@123",
            role: "host",
            userType: "host",
            isApproved: true,
            isEmailVerified: true,
            isActive: true,
        });
        createdUsers.push(hostA._id);

        const hostB = await User.create({
            name: "Cal Host B",
            email: `cal.hostb.${ts}@staynest.test`,
            password: "Password@123",
            role: "host",
            userType: "host",
            isApproved: true,
            isEmailVerified: true,
            isActive: true,
        });
        createdUsers.push(hostB._id);

        const guest = await User.create({
            name: "Cal Guest",
            email: `cal.guest.${ts}@staynest.test`,
            password: "Password@123",
            role: "guest",
            userType: "customer",
            isApproved: true,
            isEmailVerified: true,
            isActive: true,
        });
        createdUsers.push(guest._id);

        const prop = await Property.create({
            host: hostA._id,
            title: `Calendar E2E Villa ${ts}`,
            description: "Spacious dynamic calendar test villa with scenic courtyard and balcony.",
            propertyType: "Villa",
            address: "101 Heritage Lane",
            city: "Jaipur",
            state: "Rajasthan",
            pricePerNight: 4000,
            weekendAdjustment: 10,
            weekendPrice: 4400,
            maxGuests: 4,
            bedrooms: 2,
            bathrooms: 2,
            status: "PUBLISHED",
            photos: ["/images/isometric-house.jpg"],
        });
        createdProps.push(prop._id);

        const booking = await Booking.create({
            property: String(prop._id),
            guest: guest._id,
            host: hostA._id,
            checkIn: new Date("2026-12-20T00:00:00.000Z"),
            checkOut: new Date("2026-12-22T00:00:00.000Z"),
            guests: 2,
            totalNights: 2,
            pricePerNight: 4000,
            totalAmount: 8450,
            status: "confirmed",
            propertyTitle: prop.title,
            propertyCity: "Jaipur",
        });
        createdBookings.push(booking._id);

        const cookieA = makeCookie(hostA._id);
        const cookieB = makeCookie(hostB._id);
        const cookieGuest = makeCookie(guest._id);

        // 1. Render SSR /host/calendar (All Properties default + single property) and validate inline JS syntax
        const allCalSsr = await req(baseUrl, "/host/calendar", { cookie: cookieA });
        assert.strictEqual(allCalSsr.status, 200);
        assert(allCalSsr.text.includes("Bookings Calendar"));
        assert(allCalSsr.text.includes("All Properties"));

        const allCalApi = await req(baseUrl, "/host/api/calendar/all", {
            cookie: cookieA,
            headers: { Accept: "application/json" },
        });
        assert.strictEqual(allCalApi.status, 200);
        assert.strictEqual(allCalApi.json.mode, "all");
        assert.strictEqual(allCalApi.json.bookings.length, 1);

        const ssrRes = await req(baseUrl, `/host/calendar?listing=${prop._id}`, { cookie: cookieA });
        assert.strictEqual(ssrRes.status, 200);
        assert(ssrRes.text.includes(prop.title), "SSR calendar should include selected property title");
        const scriptMatches = [...ssrRes.text.matchAll(/<script>([\s\S]*?)<\/script>/g)];
        assert(scriptMatches.length > 0, "Expected inline calendar script");
        const calScript = scriptMatches[scriptMatches.length - 1][1];
        new vm.Script(calScript);
        console.log("[PASS] Host Bookings Calendar (All + Single) renders cleanly and inline script compiles");

        // 1b. Verify /host/today separates future bookings (2026-12-20) into Upcoming, NOT Today
        const hostTodayRes = await req(baseUrl, "/host/today", { cookie: cookieA });
        assert.strictEqual(hostTodayRes.status, 200);
        const todayPart = hostTodayRes.text.split('id="section-upcoming"')[0].split('id="section-today"')[1] || "";
        const upcomingPart = hostTodayRes.text.split('id="section-upcoming"')[1] || "";
        assert(!todayPart.includes("Cal Guest"), "Future booking (Dec 20) MUST NOT appear inside Today tab");
        assert(upcomingPart.includes("Cal Guest"), "Future booking (Dec 20) MUST appear inside Upcoming tab");
        console.log("[PASS] /host/today cleanly separates Today vs Upcoming reservations");

        // 2. Guest booking calendar on /homes/:id & availability guard on /book/:id + /api/payment/create-order
        const guestHomeRes = await req(baseUrl, `/homes/${prop._id}`, { cookie: cookieGuest });
        assert.strictEqual(guestHomeRes.status, 200);
        assert(guestHomeRes.text.includes("guest-dynamic-calendars"), "Guest home details must render dynamic calendar");
        assert(guestHomeRes.text.includes("guestCalData"), "Guest home details must pass live pricing & bookedRanges");

        const checkoutConflict = await req(baseUrl, `/book/${prop._id}?checkIn=2026-12-20&checkOut=2026-12-21&guests=2`, {
            cookie: cookieGuest,
        });
        assert.strictEqual(checkoutConflict.status, 302, "Checkout on already-booked dates must redirect back as unavailable");

        const orderConflict = await req(baseUrl, "/api/payment/create-order", {
            method: "POST",
            cookie: cookieGuest,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
                homeId: String(prop._id),
                checkIn: "2026-12-20",
                checkOut: "2026-12-22",
                totalAmount: 8450,
            }),
        });
        assert.strictEqual(orderConflict.status, 409, "Razorpay order creation on booked dates must return 409 conflict");
        console.log("[PASS] Guest dynamic booking calendar & double-booking guard verified");

        // 2. Fetch API calendar data & verify booking + pricing
        const apiGet = await req(baseUrl, `/host/api/calendar/${prop._id}`, {
            cookie: cookieA,
            headers: { Accept: "application/json" },
        });
        assert.strictEqual(apiGet.status, 200);
        assert.strictEqual(apiGet.json.property.housePrice, 4000);
        assert.strictEqual(apiGet.json.bookings.length, 1);

        // 3. Ownership check (Host B gets 403)
        const intruder = await req(baseUrl, `/host/api/calendar/${prop._id}`, {
            cookie: cookieB,
            headers: { Accept: "application/json" },
        });
        assert.strictEqual(intruder.status, 403);
        console.log("[PASS] Host ownership isolation (403) verified");

        // 4. Block unbooked dates, prevent blocking booked date (409), unblock date
        const blockOk = await req(baseUrl, `/host/api/calendar/${prop._id}/date`, {
            method: "POST",
            cookie: cookieA,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ dates: ["2026-12-25", "2026-12-26"], action: "block" }),
        });
        assert.strictEqual(blockOk.status, 200);
        assert(blockOk.json.blockedDates.includes("2026-12-25") && blockOk.json.blockedDates.includes("2026-12-26"));

        const blockConflict = await req(baseUrl, `/host/api/calendar/${prop._id}/date`, {
            method: "POST",
            cookie: cookieA,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ dates: ["2026-12-20"], action: "block" }),
        });
        assert.strictEqual(blockConflict.status, 409, "Booked date must return 409 conflict when attempting to block");

        const unblockOk = await req(baseUrl, `/host/api/calendar/${prop._id}/date`, {
            method: "POST",
            cookie: cookieA,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ dates: ["2026-12-25"], action: "unblock" }),
        });
        assert.strictEqual(unblockOk.status, 200);
        assert(!unblockOk.json.blockedDates.includes("2026-12-25"));
        console.log("[PASS] Block/unblock & active booking conflict guard verified");

        // 5. Custom nightly price + reset + base pricing update
        const setPrice = await req(baseUrl, `/host/api/calendar/${prop._id}/date`, {
            method: "POST",
            cookie: cookieA,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ dates: ["2026-12-31"], action: "set_price", customPrice: 6500 }),
        });
        assert.strictEqual(setPrice.status, 200);
        assert.strictEqual(setPrice.json.customPrices["2026-12-31"], 6500);

        const resetPrice = await req(baseUrl, `/host/api/calendar/${prop._id}/date`, {
            method: "POST",
            cookie: cookieA,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ dates: ["2026-12-31"], action: "reset_price" }),
        });
        assert.strictEqual(resetPrice.status, 200);
        assert.strictEqual(resetPrice.json.customPrices["2026-12-31"], undefined);

        const baseRes = await req(baseUrl, `/host/api/calendar/${prop._id}/base-pricing`, {
            method: "POST",
            cookie: cookieA,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ pricePerNight: 5000, weekendAdjustment: 20 }),
        });
        assert.strictEqual(baseRes.status, 200);
        assert.strictEqual(baseRes.json.property.housePrice, 5000);
        assert.strictEqual(baseRes.json.property.weekendPrice, 6000);
        console.log("[PASS] Custom date pricing, reset & base/weekend pricing persistence verified");

        console.log("\nALL CALENDAR E2E ASSERTIONS PASSED!");
    } finally {
        if (createdBookings.length) await Booking.deleteMany({ _id: { $in: createdBookings } }).catch(() => {});
        if (createdProps.length) await Property.deleteMany({ _id: { $in: createdProps } }).catch(() => {});
        if (createdUsers.length) await User.deleteMany({ _id: { $in: createdUsers } }).catch(() => {});
        server.close();
        await mongoose.connection.close().catch(() => {});
    }
}

run()
    .then(() => process.exit(0))
    .catch((err) => {
        console.error("[CalendarE2E] FAILED:", err);
        process.exit(1);
    });
