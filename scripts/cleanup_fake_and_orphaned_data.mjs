import "dotenv/config";
import fs from "fs";
import path from "path";
import mongoose from "mongoose";
import connectDB from "../config/db.js";
import paths from "../utils/pathUtil.js";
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

async function waitForDB(timeoutMs = 15000) {
    const start = Date.now();
    while (mongoose.connection.readyState !== 1) {
        if (Date.now() - start > timeoutMs) throw new Error("MongoDB connection timeout");
        await new Promise((r) => setTimeout(r, 200));
    }
}

async function run() {
    await connectDB();
    await waitForDB();

    // 1. Delete seeded/fake demo accounts (@example.com, @staynest.com, @staynest.test)
    const fakeUsers = await User.find({
        email: { $regex: /(@example\.com$|@staynest\.com$|@staynest\.test$)/i },
    })
        .select("_id email name role")
        .lean();

    if (fakeUsers.length > 0) {
        const fakeIds = fakeUsers.map((u) => u._id);
        await User.deleteMany({ _id: { $in: fakeIds } });
        console.log(`[Cleanup] Removed ${fakeUsers.length} fake/seed user(s):`, fakeUsers.map((u) => u.email));
    } else {
        console.log("[Cleanup] No fake/seed user accounts found.");
    }

    // 2. Collect all remaining real registered user IDs
    const realUsers = await User.find({}).select("_id email name").lean();
    const realUserIdSet = new Set(realUsers.map((u) => String(u._id)));
    const realUserObjectIds = realUsers.map((u) => u._id);
    console.log(`[Cleanup] Remaining registered users: ${realUsers.length}`);

    // 3. Delete all reviews without a registered guestId (e.g., Aarav Sharma / seed reviews)
    const revDel = await ReviewModel.deleteMany({
        $or: [
            { guestId: null },
            { guestId: { $exists: false } },
            { guestId: { $nin: realUserObjectIds } },
        ],
    });
    console.log(`[Cleanup] Deleted fake/unregistered-user reviews from MongoDB: ${revDel.deletedCount}`);

    // 4. Delete all bookings whose guest is missing or not a registered user
    const bookDel = await Booking.deleteMany({
        $or: [
            { guest: null },
            { guest: { $exists: false } },
            { guest: { $nin: realUserObjectIds } },
        ],
    });
    console.log(`[Cleanup] Deleted fake/unregistered-user bookings: ${bookDel.deletedCount}`);

    // 5. Delete conversations where either guest or host does not exist in Users
    const convDel = await Conversation.deleteMany({
        $or: [
            { guest: { $nin: realUserObjectIds } },
            { host: { $nin: realUserObjectIds } },
        ],
    });
    console.log(`[Cleanup] Deleted orphaned conversations: ${convDel.deletedCount}`);

    // 6. Delete orphaned notifications, reports, verifications, and listings
    const notifDel = await Notification.deleteMany({
        $or: [{ user: null }, { user: { $nin: realUserObjectIds } }],
    });
    const reportDel = await Report.deleteMany({
        reporter: { $exists: true, $ne: null, $nin: realUserObjectIds },
    });
    const verifDel = await HostVerification.deleteMany({
        $or: [{ host: null }, { host: { $nin: realUserObjectIds } }],
    });
    const propDel = await Property.deleteMany({ host: { $nin: realUserObjectIds } });
    const expDel = await Experience.deleteMany({ host: { $nin: realUserObjectIds } });
    const svcDel = await Service.deleteMany({ host: { $nin: realUserObjectIds } });

    console.log(
        `[Cleanup] Deleted orphaned records -> Notifications: ${notifDel.deletedCount}, Reports: ${reportDel.deletedCount}, Verifications: ${verifDel.deletedCount}, Properties: ${propDel.deletedCount}, Experiences: ${expDel.deletedCount}, Services: ${svcDel.deletedCount}`
    );

    // 7. Reset local data/reviews.json to empty array []
    const reviewsFile = path.join(paths, "data", "reviews.json");
    if (fs.existsSync(reviewsFile)) {
        fs.writeFileSync(reviewsFile, JSON.stringify([], null, 2));
        console.log("[Cleanup] Cleared local data/reviews.json");
    }

    // 8. Final verification summary
    const [remBookings, remReviews, remConvs, remNotifs] = await Promise.all([
        Booking.find({}).select("_id propertyTitle guest totalAmount").populate("guest", "email name").lean(),
        ReviewModel.find({}).lean(),
        Conversation.find({}).select("_id listingTitle guest host").lean(),
        Notification.countDocuments({}),
    ]);

    console.log(`\n[Cleanup] Final MongoDB State -> Users: ${realUsers.length}, Bookings: ${remBookings.length}, Reviews: ${remReviews.length}, Conversations: ${remConvs.length}, Notifications: ${remNotifs}`);
    remBookings.forEach((b) => console.log(`  Remaining Booking: ${b._id} | ${b.propertyTitle} | guest=${b.guest?.email} | ₹${b.totalAmount}`));
    void realUserIdSet;
}

run()
    .then(() => process.exit(0))
    .catch((err) => {
        console.error("[Cleanup] FAILED:", err);
        process.exit(1);
    });
