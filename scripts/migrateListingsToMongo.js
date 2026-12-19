/**
 * Idempotent Migration Script: Syncs legacy data/homes.json properties and
 * normalizes Experience & Service statuses into canonical MongoDB states.
 *
 * Usage:
 *   node scripts/migrateListingsToMongo.js
 */
import dotenv from "dotenv";
import fs from "fs";
import path from "path";
import mongoose from "mongoose";
import connectDB from "../config/db.js";
import paths from "../utils/pathUtil.js";
import Property from "../models/Property.js";
import Experience from "../models/Experience.js";
import Service from "../models/Service.js";
import User from "../models/User.js";
import { amenitiesArrayToSchema, normalizePropertyType } from "../services/listingSyncService.js";
import { LISTING_STATUS, normalizeListingStatus } from "../utils/listingStatus.js";

dotenv.config();

async function waitForConnection(timeoutMs = 15000) {
    const start = Date.now();
    while (mongoose.connection.readyState !== 1) {
        if (Date.now() - start > timeoutMs) {
            throw new Error("Timed out waiting for MongoDB connection.");
        }
        await new Promise((r) => setTimeout(r, 250));
    }
}

async function runMigration() {
    await connectDB();
    await waitForConnection();

    const fallbackHost =
        (await User.findOne({ role: "host" }).sort({ createdAt: 1 })) ||
        (await User.findOne({}).sort({ createdAt: 1 }));

    if (!fallbackHost) {
        throw new Error("No users found in MongoDB to own migrated properties.");
    }

    const homesFilePath = path.join(paths, "data", "homes.json");
    if (fs.existsSync(homesFilePath)) {
        const raw = fs.readFileSync(homesFilePath, "utf8");
        const homes = JSON.parse(raw || "[]");
        console.log(`[Migration] Found ${homes.length} homes in data/homes.json.`);

        for (const home of homes) {
            const legacyId = String(home.id).trim();
            const safeTitle = String(home.houseName || "StayNest Luxury Stay").trim();
            const paddedTitle = safeTitle.length >= 5 ? safeTitle.slice(0, 100) : `${safeTitle} Stay`.slice(0, 100);
            const rawDesc = String(home.description || "").trim();
            const safeDesc = rawDesc.length >= 20
                ? rawDesc.slice(0, 2000)
                : "An exquisite architectural retreat offering serene views, bespoke amenities, and unmatched comfort for guests.";

            let ownerId = fallbackHost._id;
            if (home.hostId && mongoose.Types.ObjectId.isValid(home.hostId)) {
                const exists = await User.exists({ _id: home.hostId });
                if (exists) ownerId = new mongoose.Types.ObjectId(home.hostId);
            }

            let prop = await Property.findOne({
                $or: [{ legacyHomeId: legacyId }, { title: paddedTitle }],
            });

            if (!prop) {
                await Property.create({
                    legacyHomeId: legacyId,
                    title: paddedTitle,
                    description: safeDesc,
                    propertyType: normalizePropertyType(home.propertyType),
                    placeType: home.placeType || "An entire place",
                    address: String(home.houseAddress || home.city || "India").trim(),
                    city: String(home.city || "New Delhi").trim() || "New Delhi",
                    state: String(home.state || "India").trim() || "India",
                    pricePerNight: Math.max(1, Number(home.housePrice) || 3500),
                    maxGuests: Math.min(20, Math.max(1, Number(home.maxGuests) || 4)),
                    bedrooms: Math.min(20, Math.max(0, Number(home.bedrooms ?? 2))),
                    beds: Math.max(1, Number(home.beds) || 2),
                    bathrooms: Math.min(20, Math.max(1, Number(home.bathrooms) || 2)),
                    amenities: amenitiesArrayToSchema(home.amenities),
                    photos: Array.isArray(home.photos) && home.photos.length
                        ? home.photos
                        : (home.housePhoto ? [home.housePhoto] : []),
                    highlights: Array.isArray(home.highlights) ? home.highlights : [],
                    bookingSettings: home.bookingSettings === "instant_book" ? "instant_book" : "approve_first_5",
                    weekendPrice: Number(home.weekendPrice) || 2460,
                    weekendAdjustment: Number(home.weekendAdjustment) || 6,
                    discounts: home.discounts,
                    safetyDetails: home.safetyDetails,
                    residentialAddress: home.residentialAddress,
                    latitude: Number(home.latitude) || 28.6139,
                    longitude: Number(home.longitude) || 77.2090,
                    showPreciseLocation: home.showPreciseLocation !== false,
                    host: ownerId,
                    status: LISTING_STATUS.PUBLISHED,
                    approvedAt: home.createdAt ? new Date(home.createdAt) : new Date(),
                    publishedAt: home.createdAt ? new Date(home.createdAt) : new Date(),
                    submittedAt: home.createdAt ? new Date(home.createdAt) : new Date(),
                    isAvailable: true,
                });
                console.log(`[Migration] Created PUBLISHED Property for legacyId=${legacyId}: ${paddedTitle}`);
            } else {
                prop.legacyHomeId = prop.legacyHomeId || legacyId;
                const current = normalizeListingStatus(prop.status);
                // Legacy pre-existing stays that were already live become PUBLISHED unless explicitly rejected/suspended
                if (current === LISTING_STATUS.APPROVED) {
                    prop.status = LISTING_STATUS.PUBLISHED;
                    prop.publishedAt = prop.publishedAt || new Date();
                    prop.approvedAt = prop.approvedAt || new Date();
                } else {
                    prop.status = current;
                }
                await prop.save();
                console.log(`[Migration] Linked Property ${prop._id} (legacyId=${legacyId}, status=${prop.status})`);
            }
        }
    }

    // Normalize all Experiences & Services to uppercase canonical statuses
    const exps = await Experience.find({});
    for (const exp of exps) {
        const normalized = normalizeListingStatus(exp.status);
        let changed = exp.status !== normalized;
        exp.status = normalized;
        if ((normalized === LISTING_STATUS.PENDING || normalized === LISTING_STATUS.UNDER_REVIEW) && !exp.submittedAt) {
            exp.submittedAt = exp.updatedAt || exp.createdAt || new Date();
            changed = true;
        }
        if (changed) await exp.save();
    }
    console.log(`[Migration] Normalized ${exps.length} Experience documents.`);

    const svcs = await Service.find({});
    for (const svc of svcs) {
        const normalized = normalizeListingStatus(svc.status);
        let changed = svc.status !== normalized;
        svc.status = normalized;
        if ((normalized === LISTING_STATUS.PENDING || normalized === LISTING_STATUS.UNDER_REVIEW) && !svc.submittedAt) {
            svc.submittedAt = svc.updatedAt || svc.createdAt || new Date();
            changed = true;
        }
        if (changed) await svc.save();
    }
    console.log(`[Migration] Normalized ${svcs.length} Service documents.`);

    await mongoose.disconnect();
    console.log("[Migration] Complete.");
    process.exit(0);
}

runMigration().catch(async (err) => {
    console.error("[Migration] Error:", err.message || err);
    await Promise.race([
        mongoose.disconnect().catch(() => {}),
        new Promise((r) => setTimeout(r, 1500)),
    ]);
    process.exit(1);
});
