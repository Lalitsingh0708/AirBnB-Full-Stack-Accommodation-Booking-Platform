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
import { pageNotFound } from "../controller/03_Errors.js";

import User from "../models/User.js";
import Property from "../models/Property.js";
import Experience from "../models/Experience.js";
import ApprovalHistory from "../models/ApprovalHistory.js";
import AuditLog from "../models/AuditLog.js";
import Notification from "../models/Notification.js";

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
    console.log(`[FullSiteAudit] Server on ${baseUrl}`);

    const suffix = Date.now();
    const pwd = "SiteAudit@123";
    const createdUsers = [];
    let createdExpId = null;

    try {
        const [guestUser, hostUser, adminUser] = await Promise.all([
            User.create({
                name: "Audit Guest",
                email: `audit.guest.${suffix}@staynest.test`,
                password: pwd,
                role: "guest",
                userType: "customer",
                isEmailVerified: true,
                isActive: true,
            }),
            User.create({
                name: "Audit Host",
                email: `audit.host.${suffix}@staynest.test`,
                password: pwd,
                role: "host",
                userType: "host",
                isEmailVerified: true,
                isApproved: true,
                isActive: true,
            }),
            User.create({
                name: "Audit Admin",
                email: `audit.admin.${suffix}@staynest.test`,
                password: pwd,
                role: "admin",
                userType: "admin",
                isEmailVerified: true,
                isApproved: true,
                isActive: true,
            }),
        ]);
        createdUsers.push(guestUser._id, hostUser._id, adminUser._id);

        const login = async (email) => {
            const r = await req(baseUrl, "/auth/login", {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({ email, password: pwd }),
            });
            return getCookie(r.setCookies);
        };

        const [guestCookie, hostCookie, adminCookie] = await Promise.all([
            login(guestUser.email),
            login(hostUser.email),
            login(adminUser.email),
        ]);
        assert(guestCookie && hostCookie && adminCookie, "All 3 test role cookies must be issued");

        // 1. Public & Auth Routes
        const pubProp = await Property.findOne({ status: "PUBLISHED" }).lean();
        assert(pubProp, "At least one PUBLISHED Property must exist in DB");
        const homeId = pubProp.legacyHomeId || String(pubProp._id);

        const publicRoutes = [
            "/",
            "/index",
            "/?category=homes",
            "/search",
            "/search?destination=Delhi&guests=2",
            `/homes/${homeId}`,
            "/auth/login",
            "/auth/register",
        ];
        for (const r of publicRoutes) {
            const res = await req(baseUrl, r);
            assert.strictEqual(res.status, 200, `Public GET ${r} returned ${res.status}`);
        }

        const missingHome = await req(baseUrl, "/homes/nonexistent-stay-999999");
        assert.strictEqual(missingHome.status, 404, "Missing home should return 404");

        const missingPage = await req(baseUrl, "/definitely-does-not-exist-xyz");
        assert.strictEqual(missingPage.status, 404, "Unknown route should return 404");

        // 2. Guest Authenticated Routes
        for (const r of ["/bookings", "/favourite-list", `/book/${homeId}`, `/homes/${homeId}/messages`]) {
            const res = await req(baseUrl, r, { cookie: guestCookie });
            assert.strictEqual(res.status, 200, `Guest GET ${r} returned ${res.status}`);
        }

        const favToggleOn = await req(baseUrl, "/favourite", {
            method: "POST",
            cookie: guestCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ id: homeId }),
        });
        assert.strictEqual(favToggleOn.status, 200);
        assert.strictEqual(favToggleOn.json?.isSaved, true);

        // 3. Host Dashboard Routes
        const hostPages = [
            "/host",
            "/host/today",
            "/host/calendar",
            "/host/listings",
            "/host/view-home",
            "/host/messages",
            "/host/verify-phone",
            "/host/add-home",
            "/host/verification",
            "/host/notifications",
        ];
        for (const r of hostPages) {
            const res = await req(baseUrl, r, { cookie: hostCookie });
            assert.strictEqual(res.status, 200, `Host GET ${r} returned ${res.status}`);
        }

        // 4. Full Experience Hosting Flow
        const addExpRedirect = await req(baseUrl, "/host/add-experience", { cookie: hostCookie });
        assert.strictEqual(addExpRedirect.status, 302);
        assert.strictEqual(addExpRedirect.headers.get("location"), "/host/experience/category");
        assert.strictEqual((await req(baseUrl, "/host/experience/category", { cookie: hostCookie })).status, 200);
        const expCatPost = await req(baseUrl, "/host/experience/category", {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
                category: "Art and design",
                subCategory: "Pottery",
                city: "Jaipur",
                state: "Rajasthan",
            }),
        });
        assert.strictEqual(expCatPost.status, 200);
        createdExpId = expCatPost.json.experienceId;
        assert(createdExpId, "experienceId must be returned");

        const expPrefix = `/host/experience/${createdExpId}`;
        const expSteps = [
            ["host", { yearsOfExperience: 5 }],
            ["qualifications", { hostIntroTitle: "Master Potter", hostQualifications: "10 years studio pottery" }],
            ["online-profiles", { platform: "website", url: "https://example.com/pottery" }],
            ["business-type", { city: "Jaipur", state: "Rajasthan", isBusinessHosting: false }],
            ["location", { address: "Johari Bazaar, Jaipur", city: "Jaipur", state: "Rajasthan" }],
            ["photos", { photos: ["https://images.unsplash.com/photo-1579783900882-c0d3dad7b119?w=800"] }],
            ["agenda", { itinerary: [{ title: "Wheel throwing", description: "Hands-on clay shaping", duration: "90 mins" }] }],
            ["guest_count", { maxGroupSize: 6 }],
            ["price", { pricePerGuest: 1800, privateGroupMinimum: 5000 }],
            ["whats_included", { itemsProvided: ["Clay & tools", "Chai"] }],
            ["discounts", { limitedTimeEnabled: true, limitedTimePercentage: 10 }],
            ["legal_questions", { operatesVehicle: "no", thirdPartyTransport: "no" }],
            ["description", {}],
            ["description_suggestions", { title: `Jaipur Studio Pottery ${suffix}`, description: "Craft handmade terracotta bowls in an artisan workshop." }],
        ];

        for (const [slug, payload] of expSteps) {
            const g = await req(baseUrl, `${expPrefix}/${slug}`, { cookie: hostCookie });
            assert.strictEqual(g.status, 200, `Experience GET ${expPrefix}/${slug} returned ${g.status}`);
            const p = await req(baseUrl, `${expPrefix}/${slug}`, {
                method: "POST",
                cookie: hostCookie,
                headers: { "Content-Type": "application/json", Accept: "application/json" },
                body: JSON.stringify(payload),
            });
            assert.strictEqual(p.status, 200, `Experience POST ${expPrefix}/${slug} returned ${p.status}`);
        }

        assert.strictEqual((await req(baseUrl, `${expPrefix}/review`, { cookie: hostCookie })).status, 200);
        const expPub = await req(baseUrl, `${expPrefix}/publish`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({}),
        });
        assert.strictEqual(expPub.status, 200);
        assert.strictEqual((await req(baseUrl, `${expPrefix}/celebration`, { cookie: hostCookie })).status, 200);
        assert.strictEqual((await req(baseUrl, `${expPrefix}/details`, { cookie: hostCookie })).status, 200);

        const expDoc = await Experience.findById(createdExpId).lean();
        assert.strictEqual(expDoc.status, "PENDING", "Submitted Experience must start as PENDING");

        const admApp = await req(baseUrl, `/admin/api/listings/experience/${createdExpId}/approve`, {
            method: "POST",
            cookie: adminCookie,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ notes: "Full site audit approval" }),
        });
        assert.strictEqual(admApp.status, 200);
        assert.strictEqual(admApp.json.status, "APPROVED");

        console.log("FULL_WEBSITE_AUDIT_PASSED");
    } finally {
        if (createdExpId) {
            await ApprovalHistory.deleteMany({ listingId: createdExpId });
            await AuditLog.deleteMany({ targetId: String(createdExpId) });
            await Experience.deleteOne({ _id: createdExpId });
        }
        if (createdUsers.length) {
            await Notification.deleteMany({ recipient: { $in: createdUsers } });
            await User.deleteMany({ _id: { $in: createdUsers } });
            const db = mongoose.connection.db;
            if (db) {
                await db.collection("hosts").deleteMany({ _id: { $in: createdUsers } }).catch(() => {});
                await db.collection("customers").deleteMany({ _id: { $in: createdUsers } }).catch(() => {});
            }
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
    console.error("[FullSiteAudit FAILED]", err);
    await Promise.race([
        mongoose.disconnect().catch(() => {}),
        new Promise((r) => setTimeout(r, 1500)),
    ]);
    process.exit(1);
});
