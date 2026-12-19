import mongoose from "mongoose";
import Conversation from "../models/Conversation.js";
import Property from "../models/Property.js";
import Experience from "../models/Experience.js";
import Service from "../models/Service.js";
import User from "../models/User.js";
import { io } from "../utils/socket.js";
import { findPropertyByAnyId } from "./listingSyncService.js";
import { normalizeListingStatus } from "../utils/listingStatus.js";

const DEFAULT_FALLBACK_IMG = {
    property: "/images/isometric-house.jpg",
    experience: "/images/experiences/art_and_design.png",
    service: "/images/services/chef.png",
};

export function formatCategoryLabel(listingType) {
    if (listingType === "experience") return "Experience";
    if (listingType === "service") return "Service";
    return "Property";
}

export function buildListingUrl(listingType, listingId, legacyListingId = null) {
    if (listingType === "experience") return `/host/experience/${listingId}/details`;
    if (listingType === "service") return `/setup/services/${listingId}/details`;
    return `/homes/${legacyListingId || listingId}`;
}

/**
 * Resolves a Property, Experience, or Service by ObjectId (or legacyHomeId for properties).
 */
export async function resolveListingContext(listingType = "property", idOrLegacyId) {
    const cleanType = ["property", "experience", "service"].includes(String(listingType).toLowerCase())
        ? String(listingType).toLowerCase()
        : "property";
    const cleanId = String(idOrLegacyId || "").trim();
    if (!cleanId) return null;

    if (cleanType === "property") {
        const prop = await findPropertyByAnyId(cleanId);
        if (!prop) return null;
        return {
            listingId: prop._id,
            listingType: "property",
            legacyListingId: prop.legacyHomeId || String(prop._id),
            listingTitle: prop.title || "StayNest Property",
            listingThumbnail: (prop.photos && prop.photos[0]) || DEFAULT_FALLBACK_IMG.property,
            hostId: prop.host,
        };
    }

    if (!mongoose.Types.ObjectId.isValid(cleanId)) return null;

    if (cleanType === "experience") {
        const exp = await Experience.findById(cleanId).lean();
        if (!exp) return null;
        return {
            listingId: exp._id,
            listingType: "experience",
            legacyListingId: null,
            listingTitle: exp.title || `${exp.category || "StayNest"} Experience`,
            listingThumbnail: (exp.photos && exp.photos[0]) || DEFAULT_FALLBACK_IMG.experience,
            hostId: exp.host,
        };
    }

    const svc = await Service.findById(cleanId).lean();
    if (!svc) return null;
    return {
        listingId: svc._id,
        listingType: "service",
        legacyListingId: null,
        listingTitle: svc.title || `${svc.category || "StayNest"} Service`,
        listingThumbnail: (svc.photos && svc.photos[0]) || DEFAULT_FALLBACK_IMG.service,
        hostId: svc.host,
    };
}

/**
 * Computes unread message count for a participant role from the messages array
 * (and keeps cached counters synchronized).
 */
export function countUnreadForRole(messages = [], role = "host") {
    const targetSenderRole = role === "host" ? "guest" : "host";
    return (messages || []).filter((m) => m.senderRole === targetSenderRole && !m.read).length;
}

/**
 * Finds or creates a unique conversation for (hostId, guestId, listingId, listingType),
 * seamlessly migrating any matching legacy conversation on the fly without duplicating history.
 */
export async function findOrCreateListingConversation({
    guestId,
    listingType = "property",
    listingIdOrLegacyId,
    bookingId = null,
    fallbackContext = null,
}) {
    let ctx = await resolveListingContext(listingType, listingIdOrLegacyId);
    if (!ctx && fallbackContext) {
        ctx = fallbackContext;
    }
    if (!ctx) return null;

    let hostId = ctx.hostId;
    if (!hostId || !mongoose.Types.ObjectId.isValid(hostId)) {
        const fallbackHost = (await User.findOne({ role: "host" }).select("_id").lean()) || (await User.findOne({}).select("_id").lean());
        if (!fallbackHost) return null;
        hostId = fallbackHost._id;
    }

    // 1. Canonical lookup
    const canonicalFilter = ctx.listingId
        ? {
              guest: guestId,
              host: hostId,
              listingId: ctx.listingId,
              listingType: ctx.listingType,
          }
        : null;

    let conv = canonicalFilter ? await Conversation.findOne(canonicalFilter) : null;

    // 2. Legacy fallback lookup (for older property conversations stored only with `property: String`)
    if (!conv && ctx.listingType === "property") {
        const legacyKeys = [ctx.legacyListingId, ctx.listingId ? String(ctx.listingId) : null].filter(Boolean);
        if (legacyKeys.length) {
            conv = await Conversation.findOne({
                guest: guestId,
                property: { $in: legacyKeys },
                $or: [{ listingType: "property" }, { listingType: { $exists: false } }, { listingType: null }],
            });
        }
    }

    if (conv) {
        let dirty = false;
        if (ctx.listingId && String(conv.listingId || "") !== String(ctx.listingId)) {
            conv.listingId = ctx.listingId;
            dirty = true;
        }
        if (conv.listingType !== ctx.listingType) {
            conv.listingType = ctx.listingType;
            dirty = true;
        }
        if (ctx.legacyListingId && !conv.legacyListingId) {
            conv.legacyListingId = ctx.legacyListingId;
            dirty = true;
        }
        if (ctx.listingTitle && (!conv.listingTitle || conv.listingTitle === "StayNest Listing")) {
            conv.listingTitle = ctx.listingTitle;
            dirty = true;
        }
        if (ctx.listingThumbnail && !conv.listingThumbnail) {
            conv.listingThumbnail = ctx.listingThumbnail;
            dirty = true;
        }
        if (bookingId && !conv.booking) {
            conv.booking = bookingId;
            dirty = true;
        }
        if (dirty) await conv.save();
        return conv;
    }

    conv = await Conversation.create({
        guest: guestId,
        host: hostId,
        listingId: ctx.listingId || null,
        listingType: ctx.listingType,
        legacyListingId: ctx.legacyListingId || null,
        listingTitle: ctx.listingTitle,
        listingThumbnail: ctx.listingThumbnail,
        property: String(ctx.legacyListingId || ctx.listingId || ""),
        propertyTitle: ctx.listingTitle,
        propertyPhoto: ctx.listingThumbnail,
        booking: bookingId || null,
        messages: [],
        lastMessage: "",
        lastMessageAt: new Date(),
        unreadByHost: 0,
        unreadByGuest: 0,
    });

    return conv;
}

/**
 * Appends a message to a conversation, updates unread counters, and emits Socket.io events.
 */
export async function appendMessageToConversation({ conversation, senderUser, senderRole, text }) {
    const cleanText = String(text || "").trim();
    if (!cleanText) {
        const err = new Error("Message cannot be empty.");
        err.statusCode = 400;
        throw err;
    }

    const now = new Date();
    const newMsg = {
        sender: senderUser._id,
        senderRole,
        text: cleanText,
        read: false,
        readAt: null,
        createdAt: now,
    };

    conversation.messages.push(newMsg);
    conversation.lastMessage = cleanText;
    conversation.lastMessageAt = now;
    conversation.unreadByHost = countUnreadForRole(conversation.messages, "host");
    conversation.unreadByGuest = countUnreadForRole(conversation.messages, "guest");
    await conversation.save();

    const savedMsg = conversation.messages[conversation.messages.length - 1];
    const recipientId = senderRole === "host" ? conversation.guest : conversation.host;
    const recipientUnread = senderRole === "host" ? conversation.unreadByGuest : conversation.unreadByHost;

    try {
        io?.to(`conversation_${conversation._id}`)?.emit("new_message", {
            conversationId: String(conversation._id),
            listingId: conversation.listingId ? String(conversation.listingId) : null,
            listingType: conversation.listingType || "property",
            listingTitle: conversation.listingTitle || conversation.propertyTitle,
            message: savedMsg,
            sender: {
                _id: String(senderUser._id),
                name: senderUser.name,
                role: senderRole,
            },
        });

        if (recipientId) {
            io?.to(`user_${recipientId}`)?.emit("incoming_message_notification", {
                conversationId: String(conversation._id),
                listingId: conversation.listingId ? String(conversation.listingId) : null,
                listingType: conversation.listingType || "property",
                listingTitle: conversation.listingTitle || conversation.propertyTitle,
                text: cleanText,
                senderName: senderUser.name,
                senderRole,
                unreadCount: recipientUnread,
                createdAt: now,
            });
        }
    } catch (sockErr) {
        console.error("[Socket] Error broadcasting message:", sockErr.message);
    }

    return savedMsg;
}

/**
 * Marks all unread messages sent by the opposing participant as read and broadcasts a read receipt.
 */
export async function markConversationRead({ conversationId, readerUserId }) {
    if (!mongoose.Types.ObjectId.isValid(conversationId)) return null;
    const conv = await Conversation.findById(conversationId);
    if (!conv) return null;

    const readerStr = String(readerUserId);
    const isHost = String(conv.host) === readerStr;
    const isGuest = String(conv.guest) === readerStr;
    if (!isHost && !isGuest) {
        const err = new Error("Forbidden: Not a conversation participant.");
        err.statusCode = 403;
        throw err;
    }

    const readerRole = isHost ? "host" : "guest";
    const opposingRole = isHost ? "guest" : "host";
    const now = new Date();
    const markedIds = [];

    for (const msg of conv.messages) {
        if (msg.senderRole === opposingRole && !msg.read) {
            msg.read = true;
            msg.readAt = now;
            if (msg._id) markedIds.push(String(msg._id));
        }
    }

    if (isHost) {
        conv.unreadByHost = 0;
        conv.hostLastReadAt = now;
    } else {
        conv.unreadByGuest = 0;
        conv.guestLastReadAt = now;
    }

    if (markedIds.length > 0 || (isHost ? conv.unreadByHost : conv.unreadByGuest) === 0) {
        await conv.save();
    }

    if (markedIds.length > 0) {
        try {
            io?.to(`conversation_${conv._id}`)?.emit("messages_read", {
                conversationId: String(conv._id),
                listingId: conv.listingId ? String(conv.listingId) : null,
                listingType: conv.listingType || "property",
                readerRole,
                readAt: now,
                messageIds: markedIds,
            });
            const otherUserId = isHost ? conv.guest : conv.host;
            io?.to(`user_${otherUserId}`)?.emit("messages_read", {
                conversationId: String(conv._id),
                readerRole,
                readAt: now,
                messageIds: markedIds,
            });
        } catch (sockErr) {
            console.error("[Socket] Error broadcasting read receipt:", sockErr.message);
        }
    }

    return conv;
}

/**
 * Builds the 3-level listing-centric Host Inbox structure:
 * Categories (Properties, Experiences, Services) -> Host Listings -> Guest Conversations -> Active Chat.
 */
export async function getHostListingInboxData(hostUserId, { listingType = "", listingId = "", conversationId = "" } = {}) {
    const [properties, experiences, services, rawConversations] = await Promise.all([
        Property.find({ host: hostUserId }).sort({ updatedAt: -1 }).lean(),
        Experience.find({ host: hostUserId }).sort({ updatedAt: -1 }).lean(),
        Service.find({ host: hostUserId }).sort({ updatedAt: -1 }).lean(),
        Conversation.find({ host: hostUserId })
            .populate("guest", "name email profilePhoto")
            .sort({ lastMessageAt: -1 })
            .lean(),
    ]);

    // Map listings into uniform sidebar items
    const listingMap = new Map();
    const legacyHomeIdToCanonical = new Map();

    const registerListing = (item) => {
        const key = `${item.listingType}:${item.listingId}`;
        listingMap.set(key, item);
        return item;
    };

    const propItems = properties.map((p) => {
        const idStr = String(p._id);
        if (p.legacyHomeId) legacyHomeIdToCanonical.set(String(p.legacyHomeId), idStr);
        legacyHomeIdToCanonical.set(idStr, idStr);
        return registerListing({
            listingId: idStr,
            listingType: "property",
            categoryLabel: "Property",
            legacyListingId: p.legacyHomeId || idStr,
            title: p.title || "Untitled Property",
            thumbnail: (p.photos && p.photos[0]) || DEFAULT_FALLBACK_IMG.property,
            status: normalizeListingStatus(p.status),
            viewUrl: `/homes/${p.legacyHomeId || idStr}`,
            unreadCount: 0,
            conversationCount: 0,
            lastActivityAt: null,
            conversations: [],
        });
    });

    const expItems = experiences.map((e) =>
        registerListing({
            listingId: String(e._id),
            listingType: "experience",
            categoryLabel: "Experience",
            legacyListingId: null,
            title: e.title || `${e.category || "Experience"} Draft`,
            thumbnail: (e.photos && e.photos[0]) || DEFAULT_FALLBACK_IMG.experience,
            status: normalizeListingStatus(e.status),
            viewUrl: `/host/experience/${e._id}/details`,
            unreadCount: 0,
            conversationCount: 0,
            lastActivityAt: null,
            conversations: [],
        })
    );

    const svcItems = services.map((s) =>
        registerListing({
            listingId: String(s._id),
            listingType: "service",
            categoryLabel: "Service",
            legacyListingId: null,
            title: s.title || `${s.category || "Service"} Draft`,
            thumbnail: (s.photos && s.photos[0]) || DEFAULT_FALLBACK_IMG.service,
            status: normalizeListingStatus(s.status),
            viewUrl: `/setup/services/${s._id}/details`,
            unreadCount: 0,
            conversationCount: 0,
            lastActivityAt: null,
            conversations: [],
        })
    );

    // Attach conversations cleanly to their exact listing bucket
    const orphanConversations = [];
    for (const conv of rawConversations) {
        const cType = ["property", "experience", "service"].includes(conv.listingType) ? conv.listingType : "property";
        let resolvedListingId = conv.listingId ? String(conv.listingId) : null;
        if (!resolvedListingId && cType === "property") {
            const legacyKey = String(conv.legacyListingId || conv.property || "").trim();
            resolvedListingId = legacyHomeIdToCanonical.get(legacyKey) || null;
        }

        const unread = countUnreadForRole(conv.messages, "host");
        const formattedConv = {
            ...conv,
            _id: String(conv._id),
            listingId: resolvedListingId,
            listingType: cType,
            categoryLabel: formatCategoryLabel(cType),
            listingTitle: conv.listingTitle || conv.propertyTitle || "StayNest Listing",
            listingThumbnail: conv.listingThumbnail || conv.propertyPhoto || DEFAULT_FALLBACK_IMG[cType],
            unreadCount: unread,
        };

        const bucket = resolvedListingId ? listingMap.get(`${cType}:${resolvedListingId}`) : null;
        if (bucket) {
            bucket.conversations.push(formattedConv);
            bucket.conversationCount++;
            bucket.unreadCount += unread;
            if (!bucket.lastActivityAt || new Date(conv.lastMessageAt) > new Date(bucket.lastActivityAt)) {
                bucket.lastActivityAt = conv.lastMessageAt;
            }
        } else {
            orphanConversations.push(formattedConv);
        }
    }

    // If a legacy conversation references a deleted/external property, create a fallback entry under Properties so zero history is lost
    for (const orphan of orphanConversations) {
        const key = `${orphan.listingType}:${orphan.legacyListingId || orphan.property || orphan._id}`;
        let bucket = listingMap.get(key);
        if (!bucket) {
            bucket = registerListing({
                listingId: String(orphan.listingId || orphan.legacyListingId || orphan.property || orphan._id),
                listingType: orphan.listingType,
                categoryLabel: orphan.categoryLabel,
                legacyListingId: orphan.legacyListingId || orphan.property || null,
                title: orphan.listingTitle,
                thumbnail: orphan.listingThumbnail,
                status: "PUBLISHED",
                viewUrl: buildListingUrl(orphan.listingType, orphan.listingId || orphan.property, orphan.legacyListingId || orphan.property),
                unreadCount: 0,
                conversationCount: 0,
                lastActivityAt: null,
                conversations: [],
            });
            if (orphan.listingType === "experience") expItems.push(bucket);
            else if (orphan.listingType === "service") svcItems.push(bucket);
            else propItems.push(bucket);
        }
        bucket.conversations.push(orphan);
        bucket.conversationCount++;
        bucket.unreadCount += orphan.unreadCount;
        if (!bucket.lastActivityAt || new Date(orphan.lastMessageAt) > new Date(bucket.lastActivityAt)) {
            bucket.lastActivityAt = orphan.lastMessageAt;
        }
    }

    // Sort listings inside each category so listings with unread messages / active threads appear first
    const sortListings = (arr) =>
        arr.sort((a, b) => {
            if (b.unreadCount !== a.unreadCount) return b.unreadCount - a.unreadCount;
            if (b.conversationCount !== a.conversationCount) return b.conversationCount - a.conversationCount;
            const ta = a.lastActivityAt ? new Date(a.lastActivityAt).getTime() : 0;
            const tb = b.lastActivityAt ? new Date(b.lastActivityAt).getTime() : 0;
            return tb - ta;
        });

    sortListings(propItems);
    sortListings(expItems);
    sortListings(svcItems);

    const allListings = [...propItems, ...expItems, ...svcItems];

    // Resolve selected conversation and selected listing
    let activeConversation = null;
    let selectedListing = null;

    if (conversationId) {
        for (const item of allListings) {
            const hit = item.conversations.find((c) => c._id === String(conversationId));
            if (hit) {
                selectedListing = item;
                activeConversation = hit;
                break;
            }
        }
    }

    if (!selectedListing && listingId) {
        const cleanType = ["property", "experience", "service"].includes(listingType) ? listingType : "";
        selectedListing =
            allListings.find(
                (item) =>
                    (item.listingId === String(listingId) || item.legacyListingId === String(listingId)) &&
                    (!cleanType || item.listingType === cleanType)
            ) || null;
    }

    const totalUnread = allListings.reduce((acc, l) => acc + l.unreadCount, 0);

    return {
        categories: {
            properties: propItems,
            experiences: expItems,
            services: svcItems,
        },
        selectedListing,
        guestConversations: selectedListing ? selectedListing.conversations : [],
        activeConversation,
        totalUnread,
    };
}

/**
 * Builds the Guest Inbox view data (showing Host + Listing Name + Category per thread).
 */
export async function getGuestInboxData(guestUserId, selectedConvId = "") {
    const rawConversations = await Conversation.find({ guest: guestUserId })
        .populate("host", "name email profilePhoto")
        .sort({ lastMessageAt: -1 })
        .lean();

    const conversations = rawConversations.map((conv) => {
        const cType = ["property", "experience", "service"].includes(conv.listingType) ? conv.listingType : "property";
        const unread = countUnreadForRole(conv.messages, "guest");
        return {
            ...conv,
            _id: String(conv._id),
            listingId: conv.listingId ? String(conv.listingId) : null,
            listingType: cType,
            categoryLabel: formatCategoryLabel(cType),
            listingTitle: conv.listingTitle || conv.propertyTitle || "StayNest Listing",
            listingThumbnail: conv.listingThumbnail || conv.propertyPhoto || DEFAULT_FALLBACK_IMG[cType],
            listingUrl: buildListingUrl(cType, conv.listingId || conv.property, conv.legacyListingId || conv.property),
            unreadCount: unread,
        };
    });

    let activeConversation = null;
    if (selectedConvId) {
        activeConversation = conversations.find((c) => c._id === String(selectedConvId)) || null;
    }

    const totalUnread = conversations.reduce((acc, c) => acc + c.unreadCount, 0);

    return {
        conversations,
        activeConversation,
        totalUnread,
    };
}
