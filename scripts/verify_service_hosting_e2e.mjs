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
import Service from "../models/Service.js";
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
    console.log(`[ServiceE2E] Server on ${baseUrl}`);

    const suffix = Date.now();
    const pwd = "SvcTest@1234";
    const createdUsers = [];
    let createdServiceId = null;

    try {
        const [hostUser, adminUser] = await Promise.all([
            User.create({
                name: "Service Test Host",
                email: `svc.host.${suffix}@staynest.test`,
                password: pwd,
                role: "host",
                userType: "host",
                isEmailVerified: true,
                isApproved: true,
                isActive: true,
            }),
            User.create({
                name: "Service Test Admin",
                email: `svc.admin.${suffix}@staynest.test`,
                password: pwd,
                role: "admin",
                userType: "admin",
                isEmailVerified: true,
                isApproved: true,
                isActive: true,
            }),
        ]);
        createdUsers.push(hostUser._id, adminUser._id);

        const login = async (email) => {
            const r = await req(baseUrl, "/auth/login", {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({ email, password: pwd }),
            });
            return getCookie(r.setCookies);
        };

        const hostCookie = await login(hostUser.email);
        const adminCookie = await login(adminUser.email);
        assert(hostCookie && adminCookie, "Logins must issue session cookies");

        // Step 0: GET /host/add-service (and check docked-card-city exists in HTML!)
        const addSvcGet = await req(baseUrl, "/host/add-service", { cookie: hostCookie });
        assert.strictEqual(addSvcGet.status, 200, "GET /host/add-service must return 200");
        assert(addSvcGet.text.includes('id="docked-card-city"'), "addService.ejs must include #docked-card-city element");

        // Step 0 POST: Select category & city
        const addSvcPost = await req(baseUrl, "/host/add-service", {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ category: "Photography", city: "Jaipur", state: "Rajasthan" }),
        });
        assert.strictEqual(addSvcPost.status, 200, `POST /host/add-service failed: ${addSvcPost.text}`);
        assert.strictEqual(addSvcPost.json?.success, true);
        createdServiceId = addSvcPost.json.serviceId;
        assert(createdServiceId, "serviceId must be returned");

        // Verify GET /host/add-service resumes existing DRAFT service properly
        const resumeGet = await req(baseUrl, "/host/add-service", { cookie: hostCookie });
        assert.strictEqual(resumeGet.status, 200);
        assert(resumeGet.text.includes('value="Photography"'), "Draft category must reload in addService.ejs");
        assert(resumeGet.text.includes('value="Jaipur"'), "Draft city must reload in addService.ejs");

        const prefix = `/setup/services/${createdServiceId}`;

        // Step 1: host-experience (GET + POST)
        assert.strictEqual((await req(baseUrl, `${prefix}/host-experience`, { cookie: hostCookie })).status, 200);
        const step1Post = await req(baseUrl, `${prefix}/host-experience`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ yearsOfExperience: 6 }),
        });
        assert.strictEqual(step1Post.status, 200);
        assert.strictEqual(step1Post.json.nextUrl, `${prefix}/host-qualifications`);

        // Step 2: host-qualifications (GET + POST)
        assert.strictEqual((await req(baseUrl, `${prefix}/host-qualifications`, { cookie: hostCookie })).status, 200);
        const step2Post = await req(baseUrl, `${prefix}/host-qualifications`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
                hostExperience: "Editorial portrait & architectural photographer",
                hostDegree: "BFA Photography",
                hostCareerHighlight: "Featured in Conde Nast Traveller",
            }),
        });
        assert.strictEqual(step2Post.status, 200);

        // Step 3: online-profiles (GET + POST + DELETE)
        assert.strictEqual((await req(baseUrl, `${prefix}/online-profiles`, { cookie: hostCookie })).status, 200);
        const profPost = await req(baseUrl, `${prefix}/online-profiles`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ platform: "website", url: "https://example.com/portfolio" }),
        });
        assert.strictEqual(profPost.status, 200);
        assert.strictEqual(profPost.json.onlineProfiles.length, 1);

        // Step 4: business-type (GET + POST)
        assert.strictEqual((await req(baseUrl, `${prefix}/business-type`, { cookie: hostCookie })).status, 200);
        const bizPost = await req(baseUrl, `${prefix}/business-type`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
                country: "India",
                flatHouse: "42B",
                streetAddress: "MI Road",
                city: "Jaipur",
                state: "Rajasthan",
                pinCode: "302001",
                isBusinessHosting: false,
            }),
        });
        assert.strictEqual(bizPost.status, 200);

        // Step 5: location (GET + POST)
        assert.strictEqual((await req(baseUrl, `${prefix}/location`, { cookie: hostCookie })).status, 200);
        const locPost = await req(baseUrl, `${prefix}/location`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
                travelToGuests: true,
                guestsComeToYou: true,
                startingLocation: "Jaipur, Rajasthan",
                maxDriveTimeMinutes: 30,
                meetingAddress: "Hawa Mahal Courtyard, Jaipur, Rajasthan",
            }),
        });
        assert.strictEqual(locPost.status, 200);

        // Step 6: photos (GET + POST URLs + POST step)
        assert.strictEqual((await req(baseUrl, `${prefix}/photos`, { cookie: hostCookie })).status, 200);
        const photoUploadRes = await req(baseUrl, `${prefix}/photos/upload`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
                photoUrls: [
                    "https://images.unsplash.com/photo-1516035069371-29a1b244cc32?w=800",
                    "https://images.unsplash.com/photo-1502920917128-1aa500764cbd?w=800",
                ],
            }),
        });
        assert.strictEqual(photoUploadRes.status, 200);
        assert.strictEqual(photoUploadRes.json.photos.length, 2);

        const photosSave = await req(baseUrl, `${prefix}/photos`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ photos: photoUploadRes.json.photos }),
        });
        assert.strictEqual(photosSave.status, 200);

        // Step 7: agenda / offerings (GET + add activity + POST)
        assert.strictEqual((await req(baseUrl, `${prefix}/agenda`, { cookie: hostCookie })).status, 200);
        const actAdd = await req(baseUrl, `${prefix}/agenda/activity`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ title: "Golden hour portrait walk", description: "2-hour shoot", duration: "120 mins" }),
        });
        assert.strictEqual(actAdd.status, 200);
        const agendaPost = await req(baseUrl, `${prefix}/agenda`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ offerings: actAdd.json.itinerary }),
        });
        assert.strictEqual(agendaPost.status, 200);

        // Step 8: guest_count
        assert.strictEqual((await req(baseUrl, `${prefix}/guest_count`, { cookie: hostCookie })).status, 200);
        assert.strictEqual((await req(baseUrl, `${prefix}/guest_count`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ maxGroupSize: 6 }),
        })).status, 200);

        // Step 9: price
        assert.strictEqual((await req(baseUrl, `${prefix}/price`, { cookie: hostCookie })).status, 200);
        assert.strictEqual((await req(baseUrl, `${prefix}/price`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ pricePerGuest: 2500, privateGroupMinimum: 6000 }),
        })).status, 200);

        // Step 10: whats_included
        assert.strictEqual((await req(baseUrl, `${prefix}/whats_included`, { cookie: hostCookie })).status, 200);
        assert.strictEqual((await req(baseUrl, `${prefix}/whats_included`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ itemsProvided: ["Edited high-res gallery", "Refreshments"] }),
        })).status, 200);

        // Step 11: discounts
        assert.strictEqual((await req(baseUrl, `${prefix}/discounts`, { cookie: hostCookie })).status, 200);
        assert.strictEqual((await req(baseUrl, `${prefix}/discounts`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ limitedTimeEnabled: true, limitedTimePercentage: 15 }),
        })).status, 200);

        // Step 12: legal_questions
        assert.strictEqual((await req(baseUrl, `${prefix}/legal_questions`, { cookie: hostCookie })).status, 200);
        assert.strictEqual((await req(baseUrl, `${prefix}/legal_questions`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ operatesVehicle: "no", thirdPartyTransport: "no" }),
        })).status, 200);

        // Step 13: description & description_suggestions
        assert.strictEqual((await req(baseUrl, `${prefix}/description`, { cookie: hostCookie })).status, 200);
        assert.strictEqual((await req(baseUrl, `${prefix}/description`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({}),
        })).status, 200);
        assert.strictEqual((await req(baseUrl, `${prefix}/description_suggestions`, { cookie: hostCookie })).status, 200);
        assert.strictEqual((await req(baseUrl, `${prefix}/description_suggestions`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
                title: `Jaipur Heritage Photo Session ${suffix}`,
                description: "Private golden-hour architectural portrait session across Pink City courtyards.",
            }),
        })).status, 200);

        // Step 14: review -> publish -> celebration -> details
        assert.strictEqual((await req(baseUrl, `${prefix}/review`, { cookie: hostCookie })).status, 200);
        const pubRes = await req(baseUrl, `${prefix}/publish`, {
            method: "POST",
            cookie: hostCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({}),
        });
        assert.strictEqual(pubRes.status, 200);
        assert.strictEqual((await req(baseUrl, `${prefix}/celebration`, { cookie: hostCookie })).status, 200);
        assert.strictEqual((await req(baseUrl, `${prefix}/details`, { cookie: hostCookie })).status, 200);

        // Verify persisted Service is PENDING, admin approves -> host publishes -> PUBLISHED
        const savedSvc = await Service.findById(createdServiceId).lean();
        assert.strictEqual(savedSvc.status, "PENDING", `Expected PENDING after submit, got ${savedSvc.status}`);

        const adminApprove = await req(baseUrl, `/admin/api/listings/service/${createdServiceId}/approve`, {
            method: "POST",
            cookie: adminCookie,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ notes: "Approved in Service E2E" }),
        });
        assert.strictEqual(adminApprove.status, 200);
        assert.strictEqual(adminApprove.json.status, "APPROVED");

        const hostPublish = await req(baseUrl, `/host/listings/service/${createdServiceId}/publish`, {
            method: "POST",
            cookie: hostCookie,
        });
        assert.strictEqual(hostPublish.status, 200);
        assert.strictEqual(hostPublish.json.status, "PUBLISHED");

        // Also check host listings page renders this Service cleanly
        const hostListingsPage = await req(baseUrl, "/host/listings", { cookie: hostCookie });
        assert.strictEqual(hostListingsPage.status, 200);
        assert(hostListingsPage.text.includes(`Jaipur Heritage Photo Session ${suffix}`));

        console.log("FULL_SERVICE_HOSTING_E2E_PASSED");
    } finally {
        if (createdServiceId) {
            await ApprovalHistory.deleteMany({ listingId: createdServiceId });
            await AuditLog.deleteMany({ targetId: String(createdServiceId) });
            await Service.deleteOne({ _id: createdServiceId });
        }
        if (createdUsers.length) {
            await Notification.deleteMany({ recipient: { $in: createdUsers } });
            await User.deleteMany({ _id: { $in: createdUsers } });
            const db = mongoose.connection.db;
            if (db) {
                await db.collection("hosts").deleteMany({ _id: { $in: createdUsers } }).catch(() => {});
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
    console.error("[ServiceE2E FAILED]", err);
    await Promise.race([
        mongoose.disconnect().catch(() => {}),
        new Promise((r) => setTimeout(r, 1500)),
    ]);
    process.exit(1);
});
