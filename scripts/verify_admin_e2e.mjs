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
import ApprovalHistory from "../models/ApprovalHistory.js";
import AuditLog from "../models/AuditLog.js";
import Notification from "../models/Notification.js";
import Report from "../models/Report.js";

async function waitForDB(timeoutMs = 12000) {
    const start = Date.now();
    while (mongoose.connection.readyState !== 1) {
        if (Date.now() - start > timeoutMs) throw new Error("MongoDB connection timeout");
        await new Promise((r) => setTimeout(r, 200));
    }
}

function buildTestApp() {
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

function extractCookie(setCookies) {
    for (const c of setCookies || []) {
        if (c.startsWith("staynest_token=")) {
            return c.split(";")[0];
        }
    }
    return null;
}

async function main() {
    await connectDB();
    await waitForDB();

    const app = buildTestApp();
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;
    console.log(`[E2E] Test server listening on ${baseUrl}`);

    const suffix = Date.now();
    const createdIds = { users: [], properties: [], reports: [] };

    try {
        const [designatedAdmin, designatedHost] = await Promise.all([
            User.findOne({ email: "lalitbaghel2508@gmail.com" }).select("email role isEmailVerified isApproved").lean(),
            User.findOne({ email: "lalitbaghel0708@gmail.com" }).select("email role isEmailVerified isApproved").lean(),
        ]);
        console.log("[E2E] Designated admin (lalitbaghel2508@gmail.com):", designatedAdmin || "NOT_CREATED_YET");
        console.log("[E2E] Designated host (lalitbaghel0708@gmail.com):", designatedHost || "NOT_FOUND");

        const testPwd = "TestPass@1234";
        const [adminUser, hostUser, guestUser] = await Promise.all([
            User.create({
                name: "Test Admin",
                email: `e2e.admin.${suffix}@staynest.test`,
                password: testPwd,
                role: "admin",
                userType: "admin",
                isEmailVerified: true,
                isApproved: true,
                isActive: true,
            }),
            User.create({
                name: "Test Host",
                email: `e2e.host.${suffix}@staynest.test`,
                password: testPwd,
                role: "host",
                userType: "host",
                isEmailVerified: true,
                isApproved: true,
                isActive: true,
            }),
            User.create({
                name: "Test Guest",
                email: `e2e.guest.${suffix}@staynest.test`,
                password: testPwd,
                role: "guest",
                userType: "customer",
                isEmailVerified: true,
                isActive: true,
            }),
        ]);
        createdIds.users.push(adminUser._id, hostUser._id, guestUser._id);

        // 1. Unauthenticated checks
        const unauthPage = await req(baseUrl, "/admin");
        assert.strictEqual(unauthPage.status, 302, "Unauth /admin should redirect");
        assert(unauthPage.headers.get("location")?.includes("/auth/login"), "Redirect should target /auth/login");

        const unauthApi = await req(baseUrl, "/admin/api/overview");
        assert.strictEqual(unauthApi.status, 401, "Unauth /admin/api/overview should return 401");

        // 2. Register payload injection check
        await req(baseUrl, "/auth/register", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                name: "Attacker",
                email: `e2e.attacker.${suffix}@staynest.test`,
                password: testPwd,
                role: "admin",
            }),
        });
        const attacker = await User.findOne({ email: `e2e.attacker.${suffix}@staynest.test` });
        if (attacker) {
            createdIds.users.push(attacker._id);
            assert.notStrictEqual(attacker.role, "admin", "Registration must NEVER grant admin role");
        }

        // 3. Login tests via existing /auth/login
        const loginHelper = async (email) => {
            const r = await req(baseUrl, "/auth/login", {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({ email, password: testPwd }),
            });
            return { res: r, cookie: extractCookie(r.setCookies) };
        };

        const adminLogin = await loginHelper(adminUser.email);
        assert.strictEqual(adminLogin.res.status, 302);
        assert.strictEqual(adminLogin.res.headers.get("location"), "/admin", "Admin login must redirect to /admin");
        assert(adminLogin.cookie, "Admin login should set staynest_token");

        const hostLogin = await loginHelper(hostUser.email);
        assert.strictEqual(hostLogin.res.headers.get("location"), "/host", "Host login must redirect to /host");

        const guestLogin = await loginHelper(guestUser.email);
        assert.strictEqual(guestLogin.res.headers.get("location"), "/", "Guest login must redirect to /");

        // 4. RBAC enforcement
        for (const [label, cookie] of [["Guest", guestLogin.cookie], ["Host", hostLogin.cookie]]) {
            const p = await req(baseUrl, "/admin", { cookie });
            assert.strictEqual(p.status, 403, `${label} must get 403 on /admin`);
            const api = await req(baseUrl, "/admin/api/overview", { cookie });
            assert.strictEqual(api.status, 403, `${label} must get 403 on /admin/api/overview`);
        }

        // 5. All Admin SSR routes render HTTP 200
        for (const p of ["/admin", "/admin/pending", "/admin/listings", "/admin/properties", "/admin/experiences", "/admin/services", "/admin/verifications", "/admin/reports", "/admin/suspended", "/admin/audit-logs", "/admin/settings"]) {
            const r = await req(baseUrl, p, { cookie: adminLogin.cookie });
            assert.strictEqual(r.status, 200, `Admin GET ${p} should return 200, got ${r.status}`);
        }

        const ovRes = await req(baseUrl, "/admin/api/overview", { cookie: adminLogin.cookie });
        assert.strictEqual(ovRes.status, 200);
        assert.strictEqual(ovRes.json.success, true);

        // 6. Full Listing Lifecycle & Public Visibility Enforcement
        const uniqueTitle = `E2E Villa Retreat ${suffix}`;
        const prop = await Property.create({
            title: uniqueTitle,
            description: "End-to-end automated verification property with mountain courtyard views.",
            propertyType: "Villa",
            address: "101 Heritage Way",
            city: "Jaipur",
            state: "Rajasthan",
            pricePerNight: 4500,
            maxGuests: 6,
            bedrooms: 3,
            bathrooms: 2,
            host: hostUser._id,
            status: "PENDING",
            submittedAt: new Date(),
        });
        createdIds.properties.push(prop._id);

        const sPending = await req(baseUrl, `/search?destination=${encodeURIComponent(uniqueTitle)}`);
        assert(!sPending.text.includes(`/homes/${prop._id}`), "PENDING listing must NOT appear in /search");
        const directPending = await req(baseUrl, `/homes/${prop._id}`);
        assert.strictEqual(directPending.status, 404, "Guest/unauth must get 404 for PENDING listing");

        const hostPubPending = await req(baseUrl, `/host/listings/property/${prop._id}/publish`, {
            method: "POST",
            cookie: hostLogin.cookie,
        });
        assert.strictEqual(hostPubPending.status, 400, "Host cannot publish unapproved listing");

        // Admin requests changes -> Host resubmits -> Admin approves
        const reqChangesRes = await req(baseUrl, `/admin/api/listings/property/${prop._id}/request-changes`, {
            method: "POST",
            cookie: adminLogin.cookie,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ changes: [{ field: "Photos", message: "Add bright daylight photo" }] }),
        });
        assert.strictEqual(reqChangesRes.status, 200);
        assert.strictEqual(reqChangesRes.json.status, "CHANGES_REQUIRED");

        const hostResubmit = await req(baseUrl, `/host/listings/property/${prop._id}/resubmit`, {
            method: "POST",
            cookie: hostLogin.cookie,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ note: "Uploaded clearer photo" }),
        });
        assert.strictEqual(hostResubmit.status, 200);
        assert.strictEqual(hostResubmit.json.status, "PENDING");

        const detailPage = await req(baseUrl, `/admin/listings/property/${prop._id}`, { cookie: adminLogin.cookie });
        assert.strictEqual(detailPage.status, 200);
        assert(detailPage.text.includes(uniqueTitle));

        const approveRes = await req(baseUrl, `/admin/api/listings/property/${prop._id}/approve`, {
            method: "POST",
            cookie: adminLogin.cookie,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ adminNotes: "Verified in E2E" }),
        });
        assert.strictEqual(approveRes.status, 200);
        assert.strictEqual(approveRes.json.status, "APPROVED");

        const sApproved = await req(baseUrl, `/search?destination=${encodeURIComponent(uniqueTitle)}`);
        assert(!sApproved.text.includes(`/homes/${prop._id}`), "APPROVED-but-unpublished listing must NOT appear in public /search");
        const directApproved = await req(baseUrl, `/homes/${prop._id}`);
        assert.strictEqual(directApproved.status, 404, "APPROVED-but-unpublished listing must NOT be publicly viewable");

        const hostPubOk = await req(baseUrl, `/host/listings/property/${prop._id}/publish`, {
            method: "POST",
            cookie: hostLogin.cookie,
        });
        assert.strictEqual(hostPubOk.status, 200);
        assert.strictEqual(hostPubOk.json.status, "PUBLISHED");

        const sPublished = await req(baseUrl, `/search?destination=${encodeURIComponent(uniqueTitle)}`);
        assert(sPublished.text.includes(`/homes/${prop._id}`), "PUBLISHED listing MUST appear in public /search");
        const directPublished = await req(baseUrl, `/homes/${prop._id}`);
        assert.strictEqual(directPublished.status, 200, "PUBLISHED listing MUST be viewable at /homes/:id");

        const repRes = await req(baseUrl, "/api/reports", {
            method: "POST",
            cookie: guestLogin.cookie,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                listingCategory: "property",
                listingId: String(prop._id),
                reasonCategory: "INACCURATE_LISTING",
                description: "E2E automated report test",
            }),
        });
        assert.strictEqual(repRes.status, 201);
        createdIds.reports.push(repRes.json.reportId);

        const suspMissingReason = await req(baseUrl, `/admin/api/listings/property/${prop._id}/suspend`, {
            method: "POST",
            cookie: adminLogin.cookie,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reason: "" }),
        });
        assert.strictEqual(suspMissingReason.status, 400);

        const suspRes = await req(baseUrl, `/admin/api/listings/property/${prop._id}/suspend`, {
            method: "POST",
            cookie: adminLogin.cookie,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reason: "E2E suspension test" }),
        });
        assert.strictEqual(suspRes.status, 200);
        assert.strictEqual(suspRes.json.status, "SUSPENDED");

        const sSuspended = await req(baseUrl, `/search?destination=${encodeURIComponent(uniqueTitle)}`);
        assert(!sSuspended.text.includes(`/homes/${prop._id}`), "SUSPENDED listing must disappear from /search");
        const directSuspended = await req(baseUrl, `/homes/${prop._id}`);
        assert.strictEqual(directSuspended.status, 404, "SUSPENDED listing must return 404 publicly");

        const restoreRes = await req(baseUrl, `/admin/api/listings/property/${prop._id}/restore`, {
            method: "POST",
            cookie: adminLogin.cookie,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reason: "Issue resolved" }),
        });
        assert.strictEqual(restoreRes.status, 200);
        assert.strictEqual(restoreRes.json.status, "PUBLISHED");

        const histCount = await ApprovalHistory.countDocuments({ listingId: prop._id });
        const auditCount = await AuditLog.countDocuments({ targetId: String(prop._id) });
        assert(histCount >= 5, `Expected >=5 ApprovalHistory entries, got ${histCount}`);
        assert(auditCount >= 4, `Expected >=4 AuditLog entries, got ${auditCount}`);

        console.log("ALL_E2E_ADMIN_TESTS_PASSED");
    } finally {
        if (createdIds.properties.length) {
            await ApprovalHistory.deleteMany({ listingId: { $in: createdIds.properties } });
            await Property.deleteMany({ _id: { $in: createdIds.properties } });
        }
        if (createdIds.reports.length) {
            await Report.deleteMany({ _id: { $in: createdIds.reports } });
        }
        if (createdIds.users.length) {
            await Notification.deleteMany({ recipient: { $in: createdIds.users } });
            await AuditLog.deleteMany({ actor: { $in: createdIds.users } });
            await User.deleteMany({ _id: { $in: createdIds.users } });
            const db = mongoose.connection.db;
            if (db) {
                await db.collection("hosts").deleteMany({ _id: { $in: createdIds.users } }).catch(() => {});
                await db.collection("customers").deleteMany({ _id: { $in: createdIds.users } }).catch(() => {});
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
    console.error("[E2E FAILED]", err);
    await Promise.race([
        mongoose.disconnect().catch(() => {}),
        new Promise((r) => setTimeout(r, 1500)),
    ]);
    process.exit(1);
});
