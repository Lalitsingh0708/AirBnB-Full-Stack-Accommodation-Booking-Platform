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
import Experience from "../models/Experience.js";
import Service from "../models/Service.js";
import Booking from "../models/Booking.js";
import Conversation from "../models/Conversation.js";
import Review from "../models/Review.js";
import Report from "../models/Report.js";
import AuditLog from "../models/AuditLog.js";
import ApprovalHistory from "../models/ApprovalHistory.js";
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

function auditRouterHandlers() {
    const routers = { userRouter, hostRouter, authRouter, adminRouter, experienceRouter, chatbotRouter };
    let total = 0;
    for (const [name, router] of Object.entries(routers)) {
        for (const layer of router.stack) {
            if (layer.route) {
                total++;
                const handlers = layer.route.stack.map((s) => s.handle);
                assert(
                    handlers.length > 0 && handlers.every((h) => typeof h === "function"),
                    `Invalid handler on ${name} ${layer.route.path}`
                );
            }
        }
    }
    return total;
}

async function main() {
    const totalRegistered = auditRouterHandlers();
    console.log(`[AllRoutes] Router handler check passed (${totalRegistered} route definitions across 6 routers)`);

    await connectDB();
    await waitForDB();

    const app = buildApp();
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;
    console.log(`[AllRoutes] Server on ${baseUrl}`);

    const suffix = Date.now();
    const pwd = "RouteAudit@123";
    const createdUsers = [];
    let tempProp = null;
    let tempExp = null;
    let tempService = null;
    let tempBooking = null;
    let tempConv = null;
    let tempReport = null;
    let createdReviewId = null;

    const failures = [];
    let checksPassed = 0;

    async function checkRoute(label, route, opts = {}, expected = [200]) {
        const res = await req(baseUrl, route, opts);
        const ok = expected.includes(res.status);
        if (ok) {
            checksPassed++;
        } else {
            failures.push(`${label} [${opts.method || "GET"} ${route}] -> expected ${expected.join("/")} got ${res.status} (${res.text.slice(0, 140)})`);
        }
        return res;
    }

    try {
        const [guestUser, hostUser, unapprovedHost, adminUser] = await Promise.all([
            User.create({
                name: "Route Guest",
                email: `route.guest.${suffix}@staynest.test`,
                password: pwd,
                role: "guest",
                userType: "customer",
                isEmailVerified: true,
                isActive: true,
            }),
            User.create({
                name: "Route Host",
                email: `route.host.${suffix}@staynest.test`,
                password: pwd,
                role: "host",
                userType: "host",
                isEmailVerified: true,
                isApproved: true,
                isActive: true,
            }),
            User.create({
                name: "Route Unapproved Host",
                email: `route.unapproved.${suffix}@staynest.test`,
                password: pwd,
                role: "host",
                userType: "host",
                isEmailVerified: true,
                isApproved: false,
                isActive: true,
            }),
            User.create({
                name: "Route Admin",
                email: `route.admin.${suffix}@staynest.test`,
                password: pwd,
                role: "admin",
                userType: "admin",
                isEmailVerified: true,
                isApproved: true,
                isActive: true,
            }),
        ]);
        createdUsers.push(guestUser._id, hostUser._id, unapprovedHost._id, adminUser._id);

        const login = async (email) => {
            const r = await req(baseUrl, "/auth/login", {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({ email, password: pwd }),
            });
            return getCookie(r.setCookies);
        };

        const [guestCookie, hostCookie, unapprovedCookie, adminCookie] = await Promise.all([
            login(guestUser.email),
            login(hostUser.email),
            login(unapprovedHost.email),
            login(adminUser.email),
        ]);
        assert(guestCookie && hostCookie && unapprovedCookie && adminCookie, "All 4 test role cookies must be issued");

        // Create temporary listing fixtures owned by hostUser
        tempProp = await Property.create({
            host: hostUser._id,
            title: `Route Audit Villa ${suffix}`,
            description: "Temporary route audit villa.",
            propertyType: "Villa",
            city: "Jaipur",
            state: "Rajasthan",
            address: "Civil Lines, Jaipur",
            pricePerNight: 4500,
            maxGuests: 4,
            bedrooms: 2,
            bathrooms: 2,
            status: "PUBLISHED",
        });

        tempExp = await Experience.create({
            host: hostUser._id,
            category: "Art and design",
            subCategory: "Pottery",
            city: "Jaipur",
            state: "Rajasthan",
            title: `Route Audit Pottery ${suffix}`,
            description: "Temporary route audit experience.",
            price: 1500,
            maxGroupSize: 6,
            status: "PUBLISHED",
        });

        tempService = await Service.create({
            host: hostUser._id,
            category: "Photography",
            title: `Route Audit Photography ${suffix}`,
            description: "Temporary route audit service.",
            price: 2500,
            location: { city: "Jaipur", state: "Rajasthan", country: "India", address: "MI Road" },
            status: "PUBLISHED",
        });

        const propId = String(tempProp._id);
        const expId = String(tempExp._id);
        const svcId = String(tempService._id);

        tempBooking = await Booking.create({
            property: propId,
            propertyTitle: tempProp.title,
            propertyCity: tempProp.city,
            guest: guestUser._id,
            host: hostUser._id,
            checkIn: new Date(Date.now() + 10 * 86400000),
            checkOut: new Date(Date.now() + 12 * 86400000),
            guests: 2,
            totalNights: 2,
            pricePerNight: 4500,
            serviceFee: 450,
            totalAmount: 9450,
            status: "confirmed",
            paymentMethod: "razorpay",
            paymentStatus: "paid",
        });

        tempConv = await Conversation.create({
            listingType: "property",
            listingId: tempProp._id,
            listingTitle: tempProp.title,
            host: hostUser._id,
            guest: guestUser._id,
            lastMessageText: "Hello from route audit",
            lastMessageAt: new Date(),
        });

        tempReport = await Report.create({
            targetType: "listing",
            listingCategory: "property",
            listingId: tempProp._id,
            listingTitle: tempProp.title,
            reportedHost: hostUser._id,
            reporter: guestUser._id,
            reporterName: guestUser.name,
            reporterEmail: guestUser.email,
            reasonCategory: "OTHER",
            description: "Route audit sample report",
            status: "OPEN",
        });

        // 1. Auth & Public Routes
        for (const r of [
            "/", "/index", "/?category=homes", "/?category=experiences", "/?category=services",
            "/search", "/search?destination=Jaipur&guests=2",
            `/homes/${propId}`, `/homes/${propId}/messages`,
            `/experiences/${expId}`, `/services/${svcId}`,
            "/auth/register", "/auth/login",
        ]) {
            await checkRoute("Public", r);
        }
        const expCatPage = await checkRoute("PublicExpTab", "/?category=experiences");
        if (!expCatPage.text.includes(tempExp.title)) {
            failures.push("PublicExpTab did not render published Experience card");
        }
        const svcCatPage = await checkRoute("PublicSvcTab", "/?category=services");
        if (!svcCatPage.text.includes(tempService.title)) {
            failures.push("PublicSvcTab did not render published Service card");
        }
        await checkRoute("VerifyEmailPage", `/auth/verify-email?email=${encodeURIComponent(guestUser.email)}`, {}, [200, 302]);
        await checkRoute("GoogleOAuth", "/auth/google", {}, [302]);
        await checkRoute("NotFound", `/nonexistent-route-${suffix}`, {}, [404]);

        // 2. Unauthenticated Auth Guards
        for (const r of ["/bookings", "/favourite-list", `/book/${propId}`, "/messages", "/host", "/host/today", "/admin"]) {
            await checkRoute("UnauthGuard", r, {}, [302, 401]);
        }

        // 3. Guest Routes & APIs
        for (const r of [
            "/profile",
            "/bookings",
            `/bookings/${tempBooking._id}/voucher`,
            `/book/${propId}`,
            "/favourite-list",
            "/messages",
            `/api/messages/conversation/${tempConv._id}`,
        ]) {
            await checkRoute("Guest", r, { cookie: guestCookie });
        }

        // Update User Profile (name & phone capture)
        await checkRoute("GuestProfileUpdate", "/profile", {
            method: "POST",
            cookie: guestCookie,
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ name: "Route Guest Updated", phone: "+919800011122" }),
        }, [302]);
        const updatedGuestDoc = await User.findById(guestUser._id).lean();
        if (updatedGuestDoc?.phone !== "+919800011122") {
            failures.push("GuestProfileUpdate did not persist phone onto User");
        }

        // Book an Experience
        await checkRoute("GuestBookExperience", `/listings/experience/${expId}/book`, {
            method: "POST",
            cookie: guestCookie,
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                sessionDate: new Date(Date.now() + 4 * 86400000).toISOString().slice(0, 10),
                guests: "2",
                guestPhone: "+919800011122",
                paymentMethod: "pay_on_arrival",
            }),
        }, [302]);

        // Guest blocked from admin routes (note: guests accessing /host are intentionally auto-promoted by restrictTo("host"))
        await checkRoute("GuestBlockedAdmin", "/admin", { cookie: guestCookie }, [302, 403]);
        await checkRoute("AdminBlockedHost", "/host", { cookie: adminCookie }, [403]);

        // Guest functional POST checks
        await checkRoute("GuestFavToggle", "/favourite", {
            method: "POST",
            cookie: guestCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ id: propId }),
        }, [200]);

        const revRes = await checkRoute("GuestReviewAdd", `/homes/${propId}/review`, {
            method: "POST",
            cookie: guestCookie,
            headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
            body: new URLSearchParams({ rating: "5", comment: "Route audit review check" }),
        }, [200, 201, 302]);
        const createdRev = await Review.findOne({ property: propId, user: guestUser._id }).lean();
        if (createdRev) {
            createdReviewId = createdRev._id;
            await checkRoute("GuestReviewDelete", `/homes/${propId}/review/${createdRev._id}/delete`, {
                method: "POST",
                cookie: guestCookie,
                headers: { Accept: "application/json" },
            }, [200, 302]);
        } else if (revRes.status >= 400) {
            failures.push(`GuestReviewAdd did not persist review (status=${revRes.status})`);
        }

        await checkRoute("GuestMsgSend", `/api/messages/${tempConv._id}/send`, {
            method: "POST",
            cookie: guestCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ messageText: "Route audit message ping" }),
        }, [200, 201]);

        await checkRoute("GuestMsgRead", `/api/messages/${tempConv._id}/read`, {
            method: "POST",
            cookie: guestCookie,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({}),
        }, [200]);

        // 4. Chatbot API
        const botRes = await checkRoute("ChatbotAPI", "/api/chatbot/message", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ message: "Show stays in Jaipur", currentPath: "/" }),
        }, [200]);
        if (botRes.json) {
            assert.strictEqual(botRes.json.success, true, "Chatbot response must have success=true");
        }

        // 5. Unapproved Host (/host/pending & requireApproved intentional auto-approval) + Real Zero Analytics check
        await checkRoute("UnapprovedPendingPage", "/host/pending", { cookie: unapprovedCookie }, [200]);
        const zeroDashRes = await checkRoute("RequireApprovedHostAccess", "/host", { cookie: unapprovedCookie }, [200]);
        if (zeroDashRes.text.includes("56,000") || zeroDashRes.text.includes("82%")) {
            failures.push("Host Dashboard showed hardcoded fake fallback analytics instead of 0 for host with 0 bookings");
        }

        // 6. Approved Host Pages & APIs
        for (const r of [
            "/host",
            "/host/today",
            "/host/bookings",
            "/host/calendar",
            `/host/api/calendar/${propId}`,
            "/host/listings",
            "/host/view-home",
            "/host/messages",
            "/host/api/messages/inbox",
            `/host/api/messages/listing/property/${propId}`,
            `/host/api/messages/conversation/${tempConv._id}`,
            "/host/verify-phone",
            "/host/add-home",
            `/host/edit/${propId}`,
            `/host/edit-home/${propId}`,
            "/host/verification",
            "/host/notifications",
            "/host/add-service",
            "/host/add_service",
            "/setup/services/create",
            "/host/services/create",
            "/host/experience/category",
        ]) {
            await checkRoute("Host", r, { cookie: hostCookie });
        }
        await checkRoute("HostAddExpRedirect", "/host/add-experience", { cookie: hostCookie }, [302]);
        await checkRoute("HostBlockedAdmin", "/admin", { cookie: hostCookie }, [302, 403]);

        // 7. Experience Wizard GET routes
        for (const slug of [
            "host", "qualifications", "online-profiles", "business-type", "business_type",
            "location", "photos", "agenda", "guest_count", "price", "whats_included",
            "discounts", "legal_questions", "description", "description_suggestions",
            "review", "celebration", "details", "details/photos",
        ]) {
            await checkRoute("ExpWizard", `/host/experience/${expId}/${slug}`, { cookie: hostCookie });
        }

        // 8. Service Wizard GET routes (both prefixes)
        for (const slug of [
            "host-experience", "host-qualifications", "online-profiles", "business-type", "business_type",
            "location", "photos", "agenda", "offerings", "guest_count", "price", "whats_included",
            "discounts", "legal_questions", "description", "description_suggestions",
            "review", "celebration", "details", "details/photos",
        ]) {
            await checkRoute("SvcSetup", `/setup/services/${svcId}/${slug}`, { cookie: hostCookie });
            await checkRoute("SvcHost", `/host/service/${svcId}/${slug}`, { cookie: hostCookie });
        }
        await checkRoute("SvcSetupOnlineAlt", `/setup/services/${svcId}/online_profiles`, { cookie: hostCookie });
        await checkRoute("SvcHostAboutAlt", `/host/service/${svcId}/about-you`, { cookie: hostCookie });
        await checkRoute("SvcHostQualAlt", `/host/service/${svcId}/qualifications`, { cookie: hostCookie });

        // 9. Admin SSR & JSON APIs
        for (const r of [
            "/admin",
            "/admin/overview",
            "/admin/pending",
            "/admin/listings",
            "/admin/properties",
            "/admin/experiences",
            "/admin/services",
            "/admin/suspended",
            `/admin/listings/property/${propId}`,
            "/admin/verifications",
            "/admin/reports",
            "/admin/audit-logs",
            "/admin/settings",
            "/admin/api/sidebar-counts",
            "/admin/api/overview",
            "/admin/api/search?q=Route",
            "/admin/api/notifications",
            "/admin/api/hosts",
            "/admin/api/listings",
            `/admin/api/listings/property/${propId}`,
            "/admin/api/verifications",
            "/admin/api/reports",
            "/admin/api/audit-logs",
            "/admin/api/settings",
        ]) {
            await checkRoute("Admin", r, { cookie: adminCookie });
        }

        console.log(`[AllRoutes] Live route checks passed: ${checksPassed}, failures: ${failures.length}`);
        if (failures.length > 0) {
            for (const f of failures) console.error("  [FAIL]", f);
            process.exitCode = 1;
        } else {
            console.log("ALL_ROUTES_VERIFIED_PASSED");
        }
    } finally {
        if (createdReviewId) await Review.deleteOne({ _id: createdReviewId });
        if (tempConv) {
            await Conversation.deleteOne({ _id: tempConv._id });
        }
        if (tempReport) await Report.deleteOne({ _id: tempReport._id });
        if (tempBooking) await Booking.deleteOne({ _id: tempBooking._id });
        if (createdUsers.length) {
            await Booking.deleteMany({ guest: { $in: createdUsers } });
            await Conversation.deleteMany({ guest: { $in: createdUsers } });
        }
        if (tempProp) {
            await ApprovalHistory.deleteMany({ listingId: tempProp._id });
            await AuditLog.deleteMany({ targetId: String(tempProp._id) });
            await Property.deleteOne({ _id: tempProp._id });
        }
        if (tempExp) await Experience.deleteOne({ _id: tempExp._id });
        if (tempService) await Service.deleteOne({ _id: tempService._id });
        if (createdUsers.length) {
            await Review.deleteMany({ user: { $in: createdUsers } });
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
    process.exit(process.exitCode || 0);
}

main().catch(async (err) => {
    console.error("[AllRoutes FATAL]", err);
    await Promise.race([
        mongoose.disconnect().catch(() => {}),
        new Promise((r) => setTimeout(r, 1500)),
    ]);
    process.exit(1);
});
