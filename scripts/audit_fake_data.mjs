import "dotenv/config";
import mongoose from "mongoose";
import connectDB from "../config/db.js";
import User from "../models/User.js";
import Booking from "../models/Booking.js";
import ReviewModel from "../models/Review.js";
import Conversation from "../models/Conversation.js";
import Notification from "../models/Notification.js";
import Report from "../models/Report.js";
import Property from "../models/Property.js";
import Experience from "../models/Experience.js";
import Service from "../models/Service.js";
import HostVerification from "../models/HostVerification.js";
import ApprovalHistory from "../models/ApprovalHistory.js";
import AuditLog from "../models/AuditLog.js";

async function waitForDB(timeoutMs = 15000) {
    const start = Date.now();
    while (mongoose.connection.readyState !== 1) {
        if (Date.now() - start > timeoutMs) throw new Error("MongoDB connection timeout");
        await new Promise((r) => setTimeout(r, 200));
    }
}

async function main() {
    await connectDB();
    await waitForDB();

    const users = await User.find({}).select("_id name email role isEmailVerified isApproved isActive createdAt").lean();
    const userIdSet = new Set(users.map((u) => String(u._id)));

    console.log(`\n=== USERS (${users.length}) ===`);
    for (const u of users) {
        console.log(`  ${u._id} | ${u.role} | ${u.email} | ${u.name} | verified=${u.isEmailVerified}`);
    }

    const bookings = await Booking.find({}).lean();
    const orphanBookings = bookings.filter((b) => !b.guest || !userIdSet.has(String(b.guest)));
    console.log(`\n=== BOOKINGS (${bookings.length}, orphaned/non-existent guest: ${orphanBookings.length}) ===`);
    for (const b of bookings) {
        const gOk = b.guest && userIdSet.has(String(b.guest));
        const hOk = !b.host || userIdSet.has(String(b.host));
        console.log(`  ${b._id} | prop=${b.property} (${b.propertyTitle}) | guest=${b.guest} (${gOk ? "EXISTS" : "MISSING"}) | host=${b.host} (${hOk ? "OK" : "MISSING"}) | amt=${b.totalAmount} | status=${b.status}`);
    }

    const reviews = await ReviewModel.find({}).lean();
    const orphanReviews = reviews.filter((r) => !r.guestId || !userIdSet.has(String(r.guestId)));
    console.log(`\n=== REVIEWS IN MONGO (${reviews.length}, missing/non-existent guest: ${orphanReviews.length}) ===`);
    for (const r of reviews) {
        const gOk = r.guestId && userIdSet.has(String(r.guestId));
        console.log(`  ${r._id} | prop=${r.propertyId} | guestId=${r.guestId} (${gOk ? "EXISTS" : "MISSING"}) | guestName=${r.guestName} | comment="${String(r.comment).slice(0, 40)}"`);
    }

    const convs = await Conversation.find({}).lean();
    const orphanConvs = convs.filter((c) => !c.guest || !userIdSet.has(String(c.guest)) || !c.host || !userIdSet.has(String(c.host)));
    console.log(`\n=== CONVERSATIONS (${convs.length}, orphaned participant: ${orphanConvs.length}) ===`);
    for (const c of convs) {
        const gOk = c.guest && userIdSet.has(String(c.guest));
        const hOk = c.host && userIdSet.has(String(c.host));
        console.log(`  ${c._id} | ${c.listingType}:${c.listingTitle} | guest=${c.guest} (${gOk ? "OK" : "MISSING"}) | host=${c.host} (${hOk ? "OK" : "MISSING"}) | msgs=${(c.messages || []).length}`);
    }

    const [props, exps, svcs, notifs, reports, verifs, approvals, audits] = await Promise.all([
        Property.find({}).select("_id host title status legacyHomeId").lean(),
        Experience.find({}).select("_id host title status").lean(),
        Service.find({}).select("_id host title category status").lean(),
        Notification.find({}).select("_id user title read").lean(),
        Report.find({}).select("_id reporter targetId status").lean(),
        HostVerification.find({}).select("_id host status").lean(),
        ApprovalHistory.find({}).select("_id actorId listingId").lean(),
        AuditLog.find({}).select("_id actorId action").lean(),
    ]);

    const orphanProps = props.filter((p) => !p.host || !userIdSet.has(String(p.host)));
    const orphanExps = exps.filter((e) => !e.host || !userIdSet.has(String(e.host)));
    const orphanSvcs = svcs.filter((s) => !s.host || !userIdSet.has(String(s.host)));
    const orphanNotifs = notifs.filter((n) => !n.user || !userIdSet.has(String(n.user)));
    const orphanReports = reports.filter((r) => r.reporter && !userIdSet.has(String(r.reporter)));
    const orphanVerifs = verifs.filter((v) => !v.host || !userIdSet.has(String(v.host)));

    console.log(`\n=== OTHER COLLECTIONS ===`);
    console.log(`  Properties: ${props.length} (orphaned host: ${orphanProps.length})`);
    console.log(`  Experiences: ${exps.length} (orphaned host: ${orphanExps.length})`);
    console.log(`  Services: ${svcs.length} (orphaned host: ${orphanSvcs.length})`);
    console.log(`  Notifications: ${notifs.length} (orphaned user: ${orphanNotifs.length})`);
    console.log(`  Reports: ${reports.length} (orphaned reporter: ${orphanReports.length})`);
    console.log(`  HostVerifications: ${verifs.length} (orphaned host: ${orphanVerifs.length})`);
    console.log(`  ApprovalHistory: ${approvals.length}, AuditLog: ${audits.length}`);
}

main()
    .then(() => process.exit(0))
    .catch((err) => {
        console.error(err);
        process.exit(1);
    });
