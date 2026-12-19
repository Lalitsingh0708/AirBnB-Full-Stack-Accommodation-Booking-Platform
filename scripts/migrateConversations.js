/**
 * Idempotent Migration Script: Links pre-existing Conversation documents
 * to canonical MongoDB listingId / listingType / listingTitle / listingThumbnail
 * and computes unreadByHost / unreadByGuest without altering message history.
 *
 * Usage:
 *   node scripts/migrateConversations.js
 */
import "dotenv/config";
import mongoose from "mongoose";
import connectDB from "../config/db.js";
import Conversation from "../models/Conversation.js";
import { countUnreadForRole, resolveListingContext } from "../services/messagingService.js";

async function waitForDB(timeoutMs = 15000) {
    const start = Date.now();
    while (mongoose.connection.readyState !== 1) {
        if (Date.now() - start > timeoutMs) throw new Error("Timed out waiting for MongoDB connection.");
        await new Promise((r) => setTimeout(r, 250));
    }
}

async function run() {
    await connectDB();
    await waitForDB();

    const conversations = await Conversation.find({});
    console.log(`[MigrateConversations] Inspecting ${conversations.length} conversation(s)...`);

    let updated = 0;
    for (const conv of conversations) {
        let dirty = false;
        const cType = ["property", "experience", "service"].includes(conv.listingType) ? conv.listingType : "property";
        if (conv.listingType !== cType) {
            conv.listingType = cType;
            dirty = true;
        }

        if (!conv.listingId) {
            const lookupKey = conv.legacyListingId || conv.property;
            if (lookupKey) {
                const ctx = await resolveListingContext(cType, lookupKey);
                if (ctx) {
                    conv.listingId = ctx.listingId;
                    conv.legacyListingId = ctx.legacyListingId || String(lookupKey);
                    conv.listingTitle = conv.listingTitle && conv.listingTitle !== "StayNest Listing" ? conv.listingTitle : ctx.listingTitle;
                    conv.listingThumbnail = conv.listingThumbnail || conv.propertyPhoto || ctx.listingThumbnail;
                    dirty = true;
                }
            }
        }

        if ((!conv.listingTitle || conv.listingTitle === "StayNest Listing") && conv.propertyTitle) {
            conv.listingTitle = conv.propertyTitle;
            dirty = true;
        }
        if (!conv.listingThumbnail && conv.propertyPhoto) {
            conv.listingThumbnail = conv.propertyPhoto;
            dirty = true;
        }

        const hostUnread = countUnreadForRole(conv.messages, "host");
        const guestUnread = countUnreadForRole(conv.messages, "guest");
        if (conv.unreadByHost !== hostUnread || conv.unreadByGuest !== guestUnread) {
            conv.unreadByHost = hostUnread;
            conv.unreadByGuest = guestUnread;
            dirty = true;
        }

        if (dirty) {
            await conv.save();
            updated++;
            console.log(`[MigrateConversations] Updated conversation ${conv._id} -> ${conv.listingType}:${conv.listingId} ("${conv.listingTitle}")`);
        }
    }

    console.log(`[MigrateConversations] Done. Updated ${updated} conversation(s).`);
    await Promise.race([
        mongoose.disconnect().catch(() => {}),
        new Promise((r) => setTimeout(r, 1500)),
    ]);
    process.exit(0);
}

run().catch(async (err) => {
    console.error("[MigrateConversations] Error:", err);
    await Promise.race([
        mongoose.disconnect().catch(() => {}),
        new Promise((r) => setTimeout(r, 1500)),
    ]);
    process.exit(1);
});
