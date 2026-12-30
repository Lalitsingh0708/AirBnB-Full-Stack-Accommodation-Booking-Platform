import { Home } from "../models/01_homesModel.js";
import Booking from "../models/Booking.js";
import Conversation from "../models/Conversation.js";
import User from "../models/User.js";
import Experience from "../models/Experience.js";
import Property from "../models/Property.js";
import HostVerification from "../models/HostVerification.js";
import Notification from "../models/Notification.js";
import mongoose from "mongoose";
import { io } from "../utils/socket.js";
import {
    createPropertyFromSubmission,
    fetchHostPropertiesAsHomes,
    findPropertyByAnyId,
    mapPropertyToHomeView,
    updatePropertyWithModeration,
} from "../services/listingSyncService.js";
import { normalizeListingStatus } from "../utils/listingStatus.js";
import {
    appendMessageToConversation,
    buildListingUrl,
    findOrCreateListingConversation,
    formatCategoryLabel,
    getHostListingInboxData,
    markConversationRead,
} from "../services/messagingService.js";
import { isEmailConfigured, sendBookingCancellationEmail, sendHostGuestMessageEmail } from "../utils/emailService.js";

async function loadHostOwnedHomes(userId, cb) {
    if (mongoose.connection.readyState === 1 && userId) {
        try {
            const dbHomes = await fetchHostPropertiesAsHomes(userId);
            return cb(dbHomes);
        } catch (err) {
            console.error("[HostController] Error fetching MongoDB properties:", err.message);
        }
    }
    return Home.fetchAll((homes) => {
        cb((homes || []).filter((h) => String(h.hostId) === String(userId)));
    });
}

// GET /host - Host Overview Dashboard (Isolated per host with Revenue Analytics)
export const getHostDashboard = (req, res) => {
    const userId = req.user ? String(req.user._id) : null;
    loadHostOwnedHomes(userId, async (hostHomes) => {

        // Calculate unique cities host has properties in
        const hostCities = [...new Set(hostHomes.map(h => h.city || h.houseAddress.split(',').pop().trim()).filter(Boolean))];

        let hostBookings = [];
        let totalRevenue = 0;
        let totalNightsBooked = 0;
        let confirmedCount = 0;

        try {
            if (userId) {
                const hostKeys = hostHomes.flatMap((h) => [String(h._id || ""), String(h.id || "")]).filter(Boolean);
                const rawBookings = await Booking.find({
                    $or: [
                        ...(mongoose.Types.ObjectId.isValid(userId) ? [{ host: userId }] : []),
                        ...(hostKeys.length ? [{ property: { $in: hostKeys } }] : []),
                    ],
                    status: { $ne: "cancelled" },
                })
                    .populate("guest", "_id")
                    .sort({ createdAt: -1 })
                    .lean();

                hostBookings = rawBookings.filter((b) => Boolean(b.guest));
                hostBookings.forEach((b) => {
                    totalRevenue += Number(b.totalAmount) || 0;
                    totalNightsBooked += Number(b.totalNights) || 1;
                    confirmedCount++;
                });
            }
        } catch (e) {
            console.error("Error computing host analytics:", e);
        }

        // Monthly revenue distribution (past 6 months — real DB totals only)
        const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        const now = new Date();
        const monthlyRevenue = [];
        const monthlyLabels = [];

        for (let i = 5; i >= 0; i--) {
            const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
            const mLabel = monthNames[d.getMonth()];
            monthlyLabels.push(mLabel);

            let mRev = 0;
            hostBookings.forEach((b) => {
                const bDate = new Date(b.createdAt || b.checkIn);
                if (bDate.getMonth() === d.getMonth() && bDate.getFullYear() === d.getFullYear()) {
                    mRev += Number(b.totalAmount) || 0;
                }
            });
            monthlyRevenue.push(mRev);
        }

        const chartData = monthlyRevenue;
        const displayRevenue = totalRevenue;
        const displayNights = totalNightsBooked;
        const occupancyRate = hostHomes.length > 0 && displayNights > 0
            ? Math.min(100, Math.round((displayNights / (hostHomes.length * 30)) * 100))
            : 0;

        res.render("host/02_hostIndex.ejs", {
            hostHomes,
            totalHomes: hostHomes.length,
            hostCities,
            totalRevenue: displayRevenue,
            totalNightsBooked: displayNights,
            confirmedCount,
            occupancyRate,
            monthlyLabels,
            chartData,
            currentPage: "host-dashboard",
            isHostNav: true,
            user: req.user,
        });
    });
};

function toKolkataDateIso(val) {
    const dt = new Date(val);
    if (isNaN(dt.getTime())) return "";
    return dt.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }); // YYYY-MM-DD
}

// GET /host/today - Today & Upcoming Reservations (Accurate Date Separation)
export const getHostToday = async (req, res) => {
    const userId = req.user ? String(req.user._id) : null;
    loadHostOwnedHomes(userId, async (hostHomes) => {
        let todayBookings = [];
        let upcomingBookings = [];
        const todayIso = toKolkataDateIso(new Date());

        try {
            if (userId) {
                const hostKeys = hostHomes.flatMap((h) => [String(h._id || ""), String(h.id || "")]).filter(Boolean);
                const rawBookings = await Booking.find({
                    $or: [
                        ...(mongoose.Types.ObjectId.isValid(userId) ? [{ host: userId }] : []),
                        ...(hostKeys.length ? [{ property: { $in: hostKeys } }] : []),
                    ],
                    status: { $ne: "cancelled" },
                })
                    .populate("guest", "name email profilePhoto")
                    .sort({ checkIn: 1 })
                    .lean();

                for (const b of rawBookings) {
                    if (!b.guest || !b.guest._id) continue;
                    const inIso = toKolkataDateIso(b.checkIn);
                    const outIso = toKolkataDateIso(b.checkOut);
                    if (!inIso || !outIso) continue;

                    if (inIso <= todayIso && outIso >= todayIso) {
                        let todayLabel = "Currently hosting";
                        if (inIso === todayIso && outIso === todayIso) todayLabel = "Same-day stay";
                        else if (inIso === todayIso) todayLabel = "Checking in today";
                        else if (outIso === todayIso) todayLabel = "Checking out today";
                        todayBookings.push({ ...b, todayLabel });
                    } else if (inIso > todayIso) {
                        upcomingBookings.push(b);
                    }
                }
            }
        } catch (e) {
            console.error("[HostToday] Error classifying reservations:", e.message);
            todayBookings = [];
            upcomingBookings = [];
        }

        res.render("host/today.ejs", {
            hostHomes,
            bookings: todayBookings,
            todayBookings,
            upcomingBookings,
            todayIso,
            currentPage: "host-today",
            isHostNav: true,
            user: req.user,
        });
    });
};

// GET /host/calendar - Host Bookings-First Calendar (All Properties or Single Property)
export const getHostCalendar = (req, res) => {
    const userId = req.user ? String(req.user._id) : null;
    loadHostOwnedHomes(userId, async (hostHomes) => {
        const requestedId = String(req.query.listing || "all").trim();
        let selectedProperty = null;
        let selectedPropertyId = "all";

        if (requestedId && requestedId !== "all") {
            selectedProperty =
                hostHomes.find((h) => String(h._id) === requestedId || String(h.id) === requestedId) || null;
            if (selectedProperty) {
                selectedPropertyId = String(selectedProperty._id || selectedProperty.id);
            }
        }

        let allBookings = [];
        try {
            const allKeys = hostHomes.flatMap((h) => [String(h._id || ""), String(h.id || "")]).filter(Boolean);
            const filter = selectedProperty
                ? {
                      property: {
                          $in: [String(selectedProperty._id || ""), String(selectedProperty.id || "")].filter(Boolean),
                      },
                      status: { $ne: "cancelled" },
                  }
                : {
                      $or: [
                          ...(userId && mongoose.Types.ObjectId.isValid(userId) ? [{ host: userId }] : []),
                          ...(allKeys.length ? [{ property: { $in: allKeys } }] : []),
                      ],
                      status: { $ne: "cancelled" },
                  };

            if (filter.property || (filter.$or && filter.$or.length > 0)) {
                allBookings = await Booking.find(filter)
                    .populate("guest", "name email profilePhoto")
                    .sort({ checkIn: 1 })
                    .lean();
            }
        } catch (err) {
            console.error("[HostCalendar] Error fetching host bookings:", err.message);
        }

        // Attach per-property booking count across all host bookings when viewing "all"
        if (!selectedProperty) {
            const countsMap = new Map();
            allBookings.forEach((b) => {
                const key = String(b.property || "");
                countsMap.set(key, (countsMap.get(key) || 0) + 1);
            });
            hostHomes.forEach((h) => {
                const k1 = String(h._id || "");
                const k2 = String(h.id || "");
                h.bookingCount = (countsMap.get(k1) || 0) + (k2 && k2 !== k1 ? (countsMap.get(k2) || 0) : 0);
            });
        }

        res.render("host/calendar.ejs", {
            hostHomes,
            selectedPropertyId,
            selectedProperty,
            initialBookings: allBookings,
            currentPage: "host-calendar",
            isHostNav: true,
            user: req.user,
        });
    });
};

// GET /host/api/calendar/:propertyId - Fetch bookings (and property details when not 'all')
export const getHostCalendarDataApi = async (req, res) => {
    try {
        const targetId = String(req.params.propertyId || "").trim();
        if (targetId === "all") {
            const userId = String(req.user._id);
            const hostHomes = await fetchHostPropertiesAsHomes(userId);
            const allKeys = hostHomes.flatMap((h) => [String(h._id || ""), String(h.id || "")]).filter(Boolean);
            const bookings = await Booking.find({
                $or: [{ host: req.user._id }, ...(allKeys.length ? [{ property: { $in: allKeys } }] : [])],
                status: { $ne: "cancelled" },
            })
                .populate("guest", "name email profilePhoto")
                .sort({ checkIn: 1 })
                .lean();

            return res.json({
                success: true,
                mode: "all",
                property: null,
                bookings,
            });
        }

        const prop = await findPropertyByAnyId(targetId);
        if (!prop) {
            return res.status(404).json({ success: false, message: "Property not found." });
        }
        if (String(prop.host) !== String(req.user._id)) {
            return res.status(403).json({ success: false, message: "Forbidden: Not your property." });
        }

        const keys = [String(prop._id), prop.legacyHomeId].filter(Boolean);
        const bookings = await Booking.find({
            property: { $in: keys },
            status: { $ne: "cancelled" },
        })
            .populate("guest", "name email profilePhoto")
            .sort({ checkIn: 1 })
            .lean();

        return res.json({
            success: true,
            mode: "single",
            property: mapPropertyToHomeView(prop),
            bookings,
        });
    } catch (err) {
        console.error("[HostCalendar] getHostCalendarDataApi error:", err);
        return res.status(500).json({ success: false, message: "Failed to load calendar data." });
    }
};

// POST /host/api/calendar/:propertyId/date - Block/unblock or set custom nightly prices for date(s)
export const postHostCalendarDateUpdate = async (req, res) => {
    try {
        const prop = await findPropertyByAnyId(req.params.propertyId);
        if (!prop) {
            return res.status(404).json({ success: false, message: "Property not found." });
        }
        if (String(prop.host) !== String(req.user._id)) {
            return res.status(403).json({ success: false, message: "Forbidden: Not your property." });
        }

        const { dates, action, customPrice } = req.body || {};
        const dateList = (Array.isArray(dates) ? dates : [dates])
            .map((d) => String(d || "").trim())
            .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));

        if (dateList.length === 0) {
            return res.status(400).json({ success: false, message: "Select at least one valid date (YYYY-MM-DD)." });
        }
        if (!["block", "unblock", "set_price", "reset_price"].includes(action)) {
            return res.status(400).json({ success: false, message: "Invalid calendar action." });
        }

        if (action === "block") {
            const keys = [String(prop._id), prop.legacyHomeId].filter(Boolean);
            const bookings = await Booking.find({
                property: { $in: keys },
                status: { $ne: "cancelled" },
            }).select("checkIn checkOut").lean();

            const conflict = dateList.find((dateStr) => {
                const dayStart = new Date(`${dateStr}T00:00:00.000Z`);
                const dayEnd = new Date(`${dateStr}T23:59:59.999Z`);
                return bookings.some((b) => new Date(b.checkIn) <= dayEnd && new Date(b.checkOut) > dayStart);
            });
            if (conflict) {
                return res.status(409).json({
                    success: false,
                    message: `Cannot block ${conflict} because an active guest booking exists.`,
                });
            }
        }

        const blockedSet = new Set(Array.isArray(prop.blockedDates) ? prop.blockedDates : []);
        if (!(prop.customPrices instanceof Map)) {
            prop.customPrices = new Map(Object.entries(prop.customPrices || {}));
        }

        if (action === "block") {
            dateList.forEach((d) => blockedSet.add(d));
        } else if (action === "unblock") {
            dateList.forEach((d) => blockedSet.delete(d));
        } else if (action === "set_price") {
            const parsedPrice = Number(customPrice);
            if (!Number.isFinite(parsedPrice) || parsedPrice < 100) {
                return res.status(400).json({ success: false, message: "Nightly price must be at least ₹100." });
            }
            const rounded = Math.round(parsedPrice);
            dateList.forEach((d) => prop.customPrices.set(d, rounded));
        } else if (action === "reset_price") {
            dateList.forEach((d) => prop.customPrices.delete(d));
        }

        prop.blockedDates = Array.from(blockedSet).sort();
        prop.markModified("customPrices");
        await prop.save();

        const viewProp = mapPropertyToHomeView(prop);
        return res.json({
            success: true,
            blockedDates: viewProp.blockedDates,
            customPrices: viewProp.customPrices,
        });
    } catch (err) {
        console.error("[HostCalendar] postHostCalendarDateUpdate error:", err);
        return res.status(500).json({ success: false, message: "Failed to update calendar dates." });
    }
};

// POST /host/api/calendar/:propertyId/base-pricing - Update default weekday & weekend markup
export const postHostCalendarBasePricing = async (req, res) => {
    try {
        const prop = await findPropertyByAnyId(req.params.propertyId);
        if (!prop) {
            return res.status(404).json({ success: false, message: "Property not found." });
        }
        if (String(prop.host) !== String(req.user._id)) {
            return res.status(403).json({ success: false, message: "Forbidden: Not your property." });
        }

        const basePrice = Number(req.body?.pricePerNight);
        const weekendAdj = Number(req.body?.weekendAdjustment ?? 0);

        if (!Number.isFinite(basePrice) || basePrice < 100) {
            return res.status(400).json({ success: false, message: "Base nightly price must be at least ₹100." });
        }
        if (!Number.isFinite(weekendAdj) || weekendAdj < 0 || weekendAdj > 100) {
            return res.status(400).json({ success: false, message: "Weekend markup must be between 0% and 100%." });
        }

        prop.pricePerNight = Math.round(basePrice);
        prop.weekendAdjustment = Math.round(weekendAdj);
        prop.weekendPrice = Math.round(prop.pricePerNight * (1 + prop.weekendAdjustment / 100));
        await prop.save();

        return res.json({
            success: true,
            property: mapPropertyToHomeView(prop),
        });
    } catch (err) {
        console.error("[HostCalendar] postHostCalendarBasePricing error:", err);
        return res.status(500).json({ success: false, message: "Failed to update default pricing." });
    }
};

function wantsJsonResponse(req) {
    return Boolean(
        req.xhr ||
        req.originalUrl?.includes("/api/") ||
        req.headers.accept?.includes("application/json") ||
        req.is("application/json")
    );
}

// GET /host/messages - Listing-Centric Host Inbox (Properties / Experiences / Services -> Listings -> Guests -> Chat)
export const getHostMessages = async (req, res) => {
    const userId = req.user ? req.user._id : null;
    let inboxData = {
        categories: { properties: [], experiences: [], services: [] },
        selectedListing: null,
        guestConversations: [],
        activeConversation: null,
        totalUnread: 0,
    };

    try {
        if (userId) {
            inboxData = await getHostListingInboxData(userId, {
                listingType: req.query.type || "",
                listingId: req.query.listing || "",
                conversationId: req.query.c || "",
            });

            if (inboxData.activeConversation && inboxData.activeConversation.unreadCount > 0) {
                await markConversationRead({
                    conversationId: inboxData.activeConversation._id,
                    readerUserId: userId,
                });
                const cleared = inboxData.activeConversation.unreadCount;
                inboxData.activeConversation.unreadCount = 0;
                inboxData.activeConversation.unreadByHost = 0;
                (inboxData.activeConversation.messages || []).forEach((m) => {
                    if (m.senderRole === "guest" && !m.read) {
                        m.read = true;
                        m.readAt = new Date();
                    }
                });
                if (inboxData.selectedListing) {
                    inboxData.selectedListing.unreadCount = Math.max(0, inboxData.selectedListing.unreadCount - cleared);
                }
                inboxData.totalUnread = Math.max(0, inboxData.totalUnread - cleared);
            }
        }
    } catch (err) {
        console.error("Error fetching host listing-centric inbox:", err);
    }

    res.render("host/messages.ejs", {
        categories: inboxData.categories,
        selectedListing: inboxData.selectedListing,
        guestConversations: inboxData.guestConversations,
        conversations: inboxData.guestConversations,
        activeConversation: inboxData.activeConversation,
        totalUnread: inboxData.totalUnread,
        currentPage: "host-messages",
        isHostNav: true,
        user: req.user,
    });
};

// GET /host/api/messages/inbox - Full listing-centric host inbox JSON
export const getHostMessagesInboxApi = async (req, res) => {
    try {
        const inboxData = await getHostListingInboxData(req.user._id, {
            listingType: req.query.type || "",
            listingId: req.query.listing || "",
            conversationId: req.query.c || "",
        });
        return res.json({ success: true, ...inboxData });
    } catch (err) {
        console.error("Error in getHostMessagesInboxApi:", err);
        return res.status(500).json({ success: false, message: "Failed to load inbox." });
    }
};

// GET /host/api/messages/listing/:listingType/:listingId - Guest conversations ONLY for a specific listing
export const getHostListingConversationsApi = async (req, res) => {
    try {
        const { listingType, listingId } = req.params;
        if (!["property", "experience", "service"].includes(listingType)) {
            return res.status(400).json({ success: false, message: "Invalid listing type." });
        }
        const inboxData = await getHostListingInboxData(req.user._id, { listingType, listingId });
        const allListings = [
            ...inboxData.categories.properties,
            ...inboxData.categories.experiences,
            ...inboxData.categories.services,
        ];
        const matched = allListings.find(
            (item) =>
                item.listingType === listingType &&
                (item.listingId === String(listingId) || item.legacyListingId === String(listingId))
        );
        if (!matched) {
            return res.status(404).json({ success: false, message: "Listing not found for this host." });
        }
        return res.json({
            success: true,
            selectedListing: matched,
            guestConversations: matched.conversations,
            totalUnread: inboxData.totalUnread,
        });
    } catch (err) {
        console.error("Error in getHostListingConversationsApi:", err);
        return res.status(500).json({ success: false, message: "Failed to load listing conversations." });
    }
};

// GET /host/api/messages/conversation/:conversationId - Fetch single conversation & mark read
export const getHostConversationApi = async (req, res) => {
    try {
        const { conversationId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(conversationId)) {
            return res.status(400).json({ success: false, message: "Invalid conversation ID." });
        }
        const existing = await Conversation.findById(conversationId).lean();
        if (!existing) {
            return res.status(404).json({ success: false, message: "Conversation not found." });
        }
        if (String(existing.host) !== String(req.user._id)) {
            return res.status(403).json({ success: false, message: "Forbidden: You do not own this conversation." });
        }

        await markConversationRead({ conversationId, readerUserId: req.user._id });
        const updated = await Conversation.findById(conversationId)
            .populate("guest", "name email profilePhoto")
            .lean();

        const cType = ["property", "experience", "service"].includes(updated.listingType) ? updated.listingType : "property";
        return res.json({
            success: true,
            conversation: {
                ...updated,
                _id: String(updated._id),
                listingId: updated.listingId ? String(updated.listingId) : null,
                listingType: cType,
                categoryLabel: formatCategoryLabel(cType),
                listingTitle: updated.listingTitle || updated.propertyTitle || "StayNest Listing",
                listingThumbnail: updated.listingThumbnail || updated.propertyPhoto || "",
                listingUrl: buildListingUrl(cType, updated.listingId || updated.property, updated.legacyListingId || updated.property),
                unreadCount: 0,
            },
        });
    } catch (err) {
        console.error("Error in getHostConversationApi:", err);
        return res.status(err.statusCode || 500).json({ success: false, message: err.message || "Failed to load conversation." });
    }
};

// POST /host/api/messages/conversation/:conversationId/read
export const postHostConversationReadApi = async (req, res) => {
    try {
        const { conversationId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(conversationId)) {
            return res.status(400).json({ success: false, message: "Invalid conversation ID." });
        }
        const existing = await Conversation.findById(conversationId).select("host");
        if (!existing) {
            return res.status(404).json({ success: false, message: "Conversation not found." });
        }
        if (String(existing.host) !== String(req.user._id)) {
            return res.status(403).json({ success: false, message: "Forbidden: You do not own this conversation." });
        }
        await markConversationRead({ conversationId, readerUserId: req.user._id });
        return res.json({ success: true, conversationId: String(conversationId), unreadCount: 0 });
    } catch (err) {
        console.error("Error in postHostConversationReadApi:", err);
        return res.status(err.statusCode || 500).json({ success: false, message: err.message || "Failed to mark read." });
    }
};

// POST /host/messages/reply - Host sends a real reply to guest (supports JSON & form submit)
export const postHostMessageReply = async (req, res) => {
    const userId = req.user ? req.user._id : null;
    const { conversationId, messageText } = req.body || {};
    const isJson = wantsJsonResponse(req);

    if (!userId || !conversationId || !mongoose.Types.ObjectId.isValid(conversationId)) {
        if (isJson) return res.status(400).json({ success: false, message: "Invalid conversation ID." });
        return res.redirect("/host/messages");
    }
    if (!messageText || !String(messageText).trim()) {
        if (isJson) return res.status(400).json({ success: false, message: "Message cannot be empty." });
        return res.redirect(`/host/messages?c=${conversationId}`);
    }

    try {
        const conversation = await Conversation.findById(conversationId);
        if (!conversation) {
            if (isJson) return res.status(404).json({ success: false, message: "Conversation not found." });
            return res.redirect("/host/messages");
        }
        if (String(conversation.host) !== String(userId)) {
            if (isJson) return res.status(403).json({ success: false, message: "Forbidden: Not your conversation." });
            return res.redirect("/host/messages");
        }

        const savedMsg = await appendMessageToConversation({
            conversation,
            senderUser: req.user,
            senderRole: "host",
            text: messageText,
        });

        if (isJson) {
            return res.json({
                success: true,
                conversationId: String(conversation._id),
                listingId: conversation.listingId ? String(conversation.listingId) : null,
                listingType: conversation.listingType || "property",
                message: savedMsg,
            });
        }

        const lType = conversation.listingType || "property";
        const lId = conversation.listingId ? String(conversation.listingId) : String(conversation.property || "");
        return res.redirect(`/host/messages?type=${encodeURIComponent(lType)}&listing=${encodeURIComponent(lId)}&c=${conversation._id}`);
    } catch (err) {
        console.error("Error saving host reply message:", err);
        if (isJson) return res.status(err.statusCode || 500).json({ success: false, message: err.message || "Failed to send message." });
        return res.redirect("/host/messages");
    }
};

// GET /host/verify-phone - Dedicated Phone Verification Page (Matching Airbnb Host Design)
export const getVerifyPhonePage = (req, res) => {
    res.render("host/verifyPhone.ejs", {
        currentPage: "host-today",
        isHostNav: true,
        user: req.user,
    });
};

// POST /host/send-phone-otp - Generate & Dispatch Real OTP (Random 4-Digit Code)
export const postSendPhoneOtp = async (req, res) => {
    const userId = req.user ? req.user._id : null;
    const { phone } = req.body;

    if (!userId || !phone || !phone.trim()) {
        return res.status(400).json({ success: false, message: "Phone number is required." });
    }

    try {
        // Generate real random 4-digit code (e.g. 7492)
        const realOtp = Math.floor(1000 + Math.random() * 9000).toString();
        const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes validity

        await User.findByIdAndUpdate(userId, {
            phoneOtp: {
                code: realOtp,
                expiresAt: expiresAt,
            },
        });

        console.log(`\n========================================================`);
        console.log(`[StayNest SMS Gateway] Real OTP Generated:`);
        console.log(`To Phone Number : ${phone.trim()}`);
        console.log(`Verification OTP: >>> ${realOtp} <<<`);
        console.log(`Expires At      : ${expiresAt.toLocaleTimeString()}`);
        console.log(`========================================================\n`);

        return res.json({
            success: true,
            message: `Verification code sent to ${phone.trim()}`,
            realOtp: realOtp, // Delivered to frontend for simulated push alert / dev verification
            expiresInSeconds: 300
        });
    } catch (err) {
        console.error("Error generating phone OTP:", err);
        return res.status(500).json({ success: false, message: "Could not send OTP. Please try again." });
    }
};

// POST /host/verify-phone-otp - Validate Real OTP
export const postVerifyPhoneOtp = async (req, res) => {
    const userId = req.user ? req.user._id : null;
    const { phone, otp } = req.body;

    if (!userId || !phone || !otp) {
        return res.status(400).json({ success: false, message: "Phone number and OTP are required." });
    }

    try {
        const user = await User.findById(userId);
        if (!user || !user.phoneOtp || !user.phoneOtp.code) {
            return res.status(400).json({ success: false, message: "No active OTP found. Please request a new code." });
        }

        // Check expiration
        if (new Date() > new Date(user.phoneOtp.expiresAt)) {
            return res.status(400).json({ success: false, message: "OTP has expired. Please request a new code." });
        }

        // Check code match
        if (user.phoneOtp.code !== String(otp).trim()) {
            return res.status(400).json({ success: false, message: "Incorrect OTP entered. Please try again." });
        }

        // Valid OTP -> Save verified phone
        user.phone = phone.trim();
        user.isPhoneVerified = true;
        user.phoneOtp = { code: null, expiresAt: null };
        await user.save();

        console.log(`[StayNest Phone Verified] User ${user.email} verified phone: ${phone.trim()}`);

        return res.json({
            success: true,
            message: "Phone number verified successfully!",
            phone: user.phone
        });
    } catch (err) {
        console.error("Error verifying phone OTP:", err);
        return res.status(500).json({ success: false, message: "Verification failed. Please try again." });
    }
};

// POST /host/verify-phone - Fallback direct save
export const postVerifyPhone = async (req, res) => {
    const userId = req.user ? req.user._id : null;
    const { phone } = req.body;

    if (!userId || !phone || !phone.trim()) {
        return res.status(400).json({ success: false, message: "Phone number is required." });
    }

    try {
        await User.findByIdAndUpdate(userId, { phone: phone.trim(), isPhoneVerified: true });
        return res.json({ success: true, message: "Phone number confirmed successfully!", phone: phone.trim() });
    } catch (err) {
        console.error("Error verifying host phone:", err);
        return res.status(500).json({ success: false, message: "Could not save phone number." });
    }
};

// GET /host/view-home & /host/listings - Manage Listings Table/Grid (Isolated per host)
export const getHostHomesList = (req, res) => {
    const userId = req.user ? String(req.user._id) : null;
    loadHostOwnedHomes(userId, async (hostHomes) => {
        let hostExperiences = [];
        let hostServices = [];
        let hostVerification = null;
        let hostNotifications = [];
        try {
            if (userId) {
                [hostExperiences, hostServices, hostVerification, hostNotifications] = await Promise.all([
                    Experience.find({ host: req.user._id }).sort({ updatedAt: -1 }).lean(),
                    Service.find({ host: req.user._id }).sort({ updatedAt: -1 }).lean(),
                    HostVerification.findOne({ host: req.user._id }).lean(),
                    Notification.find({ recipient: req.user._id }).sort({ createdAt: -1 }).limit(8).lean(),
                ]);
                hostExperiences = hostExperiences.map((e) => ({ ...e, status: normalizeListingStatus(e.status) }));
                hostServices = hostServices.map((s) => ({ ...s, status: normalizeListingStatus(s.status) }));
            }
        } catch (e) {
            console.error("Error fetching host experiences/services in getHostHomesList:", e);
        }

        const unreadNotificationCount = hostNotifications.filter((n) => !n.read).length;

        res.render("host/04_HostViewHomes.ejs", {
            registeredHome: hostHomes,
            hostHomes,
            hostExperiences,
            hostServices,
            hostVerification,
            hostNotifications,
            unreadNotificationCount,
            currentPage: "host-listings",
            isHostNav: true,
            user: req.user,
        });
    });
};

// GET /host/add-home - Multi-Step Airbnb-Style Listing Wizard
export const getAddHome = (req, res) => {
    res.render("host/03_addHome.ejs", {
        currentPage: "host",
        user: req.user,
    });
};

// GET /host/add-experience - Redirects to Experience Onboarding Flow
export const getAddExperience = (req, res) => {
    res.redirect("/host/experience/category");
};

import Service from "../models/Service.js";
import { LISTING_STATUS } from "../utils/listingStatus.js";

// GET /host/add-service - Host a Service Wizard
export const getAddService = async (req, res) => {
    try {
        const draftService = await Service.findOne({
            host: req.user._id,
            status: { $in: [LISTING_STATUS.DRAFT, "draft"] },
        }).sort({ updatedAt: -1 });

        res.render("host/addService.ejs", {
            currentPage: "host-listings",
            user: req.user,
            draftService,
        });
    } catch (err) {
        console.error("Error in getAddService:", err);
        res.render("host/addService.ejs", {
            currentPage: "host-listings",
            user: req.user,
            draftService: null,
        });
    }
};

// POST /host/add-service - Process Service Category & Location Submission
export const postAddService = async (req, res) => {
    try {
        const { category, city, state } = req.body;
        if (!category) {
            return res.status(400).json({ success: false, message: "Service category is required" });
        }

        let service = await Service.findOne({
            host: req.user._id,
            status: { $in: [LISTING_STATUS.DRAFT, "draft"] },
        }).sort({ updatedAt: -1 });

        if (service) {
            service.category = category;
            if (city) {
                service.location = service.location || {};
                service.location.city = city.trim();
                if (state) service.location.state = state.trim();
            }
            await service.save();
        } else {
            service = await Service.create({
                host: req.user._id,
                category,
                location: {
                    city: city ? city.trim() : "",
                    state: state ? state.trim() : "",
                    country: "India",
                },
                status: LISTING_STATUS.DRAFT,
            });
        }

        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                serviceId: service._id,
                category: service.category,
                city: service.location?.city || "",
                nextUrl: `/setup/services/${service._id}/host-experience`,
            });
        }

        return res.redirect(`/setup/services/${service._id}/host-experience`);
    } catch (err) {
        console.error("Error in postAddService:", err);
        return res.status(500).json({ success: false, message: "Failed to save service" });
    }
};

// POST /host/add-home - Process Multi-Step Listing Submission
export const postAddHome = (req, res) => {
    const {
        homeName,
        homePrice,
        housePhoto,
        homeAddress,
        city = "",
        state = "",
        propertyType = "House",
        placeType = "An entire place",
        latitude = 28.6139,
        longitude = 77.2090,
        showPreciseLocation = true,
        description = "",
        maxGuests = 4,
        bedrooms = 2,
        beds = 2,
        bathrooms = 2,
        amenities,
        highlights,
        photos,
        bookingSettings = "approve_first_5",
        weekendPrice,
        weekendAdjustment = 6,
        discounts,
        discountNewListing,
        discountLastMinute,
        discountWeekly,
        discountMonthly,
        safetyDetails,
        securityCameras,
        noiseMonitors,
        weapons,
        residentialAddress,
        residentialCountry,
        residentialFlat,
        residentialStreet,
        residentialLandmark,
        residentialDistrict,
        residentialCity,
        residentialState,
        residentialPinCode,
    } = req.body;

    // Normalize amenities
    let amenitiesList = [];
    if (Array.isArray(amenities)) {
        amenitiesList = amenities;
    } else if (typeof amenities === "string" && amenities.trim()) {
        amenitiesList = amenities.split(',').map(s => s.trim()).filter(Boolean);
    } else {
        amenitiesList = ["wifi", "ac", "parking"];
    }

    // Normalize highlights
    let highlightsList = [];
    if (Array.isArray(highlights)) {
        highlightsList = highlights;
    } else if (typeof highlights === "string" && highlights.trim()) {
        highlightsList = highlights.split(',').map(s => s.trim()).filter(Boolean);
    }

    // Normalize photos
    let photosList = [];
    if (Array.isArray(photos)) {
        photosList = photos;
    } else if (typeof photos === "string" && photos.trim()) {
        try {
            photosList = JSON.parse(photos);
        } catch (e) {
            photosList = photos.split(',').map(s => s.trim()).filter(Boolean);
        }
    }
    if (!photosList.length && housePhoto) {
        photosList = [housePhoto];
    }

    // Normalize discounts
    let discountsObj = {
        newListingPromotion: true,
        lastMinuteDiscount: 7,
        weeklyDiscount: 10,
        monthlyDiscount: 20,
    };
    if (typeof discounts === "string" && discounts.trim()) {
        try {
            discountsObj = JSON.parse(discounts);
        } catch (e) {
            // keep default
        }
    } else if (typeof discounts === "object" && discounts !== null) {
        discountsObj = discounts;
    } else if (discountNewListing !== undefined || discountLastMinute !== undefined) {
        discountsObj = {
            newListingPromotion: discountNewListing === 'true' || discountNewListing === true || discountNewListing === 'on',
            lastMinuteDiscount: Number(discountLastMinute) !== undefined ? Number(discountLastMinute) : 7,
            weeklyDiscount: Number(discountWeekly) !== undefined ? Number(discountWeekly) : 10,
            monthlyDiscount: Number(discountMonthly) !== undefined ? Number(discountMonthly) : 20,
        };
    }

    // Normalize safetyDetails
    let safetyDetailsObj = {
        securityCameras: false,
        noiseMonitors: false,
        weapons: false,
    };
    if (typeof safetyDetails === "string" && safetyDetails.trim()) {
        try {
            safetyDetailsObj = JSON.parse(safetyDetails);
        } catch (e) {
            // keep default
        }
    } else if (typeof safetyDetails === "object" && safetyDetails !== null) {
        safetyDetailsObj = safetyDetails;
    } else {
        safetyDetailsObj = {
            securityCameras: securityCameras === 'true' || securityCameras === true || securityCameras === 'on',
            noiseMonitors: noiseMonitors === 'true' || noiseMonitors === true || noiseMonitors === 'on',
            weapons: weapons === 'true' || weapons === true || weapons === 'on',
        };
    }

    // Normalize residentialAddress
    let residentialAddressObj = {
        country: "India",
        flat: "",
        street: "",
        landmark: "",
        district: "",
        city: "",
        state: "",
        pinCode: "",
    };
    if (typeof residentialAddress === "string" && residentialAddress.trim()) {
        try {
            residentialAddressObj = JSON.parse(residentialAddress);
        } catch (e) {
            // keep default
        }
    } else if (typeof residentialAddress === "object" && residentialAddress !== null) {
        residentialAddressObj = residentialAddress;
    } else {
        residentialAddressObj = {
            country: residentialCountry || "India",
            flat: (residentialFlat || "").trim(),
            street: (residentialStreet || "").trim(),
            landmark: (residentialLandmark || "").trim(),
            district: (residentialDistrict || "").trim(),
            city: (residentialCity || "").trim(),
            state: (residentialState || "").trim(),
            pinCode: (residentialPinCode || "").trim(),
        };
    }

    // Build clean comprehensive location
    let fullLocation = (homeAddress || "").trim();
    if (city && !fullLocation.toLowerCase().includes(city.toLowerCase())) {
        fullLocation = `${fullLocation}, ${city}`;
    }
    if (state && !fullLocation.toLowerCase().includes(state.toLowerCase())) {
        fullLocation = `${fullLocation}, ${state}`;
    }

    const calculatedBasePrice = Number(homePrice) || 2321;
    const calculatedWeekendPct = Number(weekendAdjustment) || 6;
    const calculatedWeekendPrice = Number(weekendPrice) || Math.round(calculatedBasePrice * (1 + calculatedWeekendPct / 100));

    const home = new Home(
        homeName || "Untitled Luxury Stay",
        calculatedBasePrice,
        housePhoto || (photosList[0] || "https://images.unsplash.com/photo-1580587771525-78b9dba3b914?w=1200&auto=format&fit=crop&q=80"),
        fullLocation || city || "India",
        {
            city: city.trim(),
            state: state.trim(),
            hostId: req.user ? String(req.user._id) : null,
            hostName: req.user ? req.user.name : "StayNest Host",
            propertyType,
            placeType,
            latitude: Number(latitude) || 28.6139,
            longitude: Number(longitude) || 77.2090,
            showPreciseLocation: showPreciseLocation === 'true' || showPreciseLocation === true || showPreciseLocation === '1',
            description,
            maxGuests: Number(maxGuests) || 4,
            bedrooms: Number(bedrooms) || 2,
            beds: Number(beds) || 2,
            bathrooms: Number(bathrooms) || 2,
            amenities: amenitiesList,
            highlights: highlightsList,
            photos: photosList,
            bookingSettings: bookingSettings || "approve_first_5",
            weekendAdjustment: calculatedWeekendPct,
            weekendPrice: calculatedWeekendPrice,
            discounts: discountsObj,
            safetyDetails: safetyDetailsObj,
            residentialAddress: residentialAddressObj,
        }
    );

    home.status = "PENDING";
    home.save(async (err) => {
        if (err) {
            console.error("Error saving listing:", err);
        }
        try {
            if (mongoose.connection.readyState === 1 && req.user) {
                await createPropertyFromSubmission(home, req.user);
            }
        } catch (syncErr) {
            console.error("Error syncing new stay to MongoDB Property:", syncErr.message);
        }
        res.redirect("/host/view-home");
    });
};

// GET /host/edit/:id - Edit Listing Form (Only owner allowed)
export const getEditHome = async (req, res) => {
    const homeId = req.params.id;
    const userId = req.user ? String(req.user._id) : null;

    if (mongoose.connection.readyState === 1) {
        const prop = await findPropertyByAnyId(homeId);
        if (prop) {
            if (String(prop.host) !== userId) {
                return res.redirect("/host/view-home");
            }
            return res.render("host/01_editHome.ejs", {
                home: mapPropertyToHomeView(prop),
                currentPage: "host",
                user: req.user,
            });
        }
    }

    Home.findById(homeId, (home) => {
        if (!home) {
            console.log("Listing not found for editing:", homeId);
            return res.redirect("/host/view-home");
        }

        // Ownership check
        if (home.hostId && String(home.hostId) !== userId) {
            console.log("Unauthorized edit attempt by user:", userId, "on home:", homeId);
            return res.redirect("/host/view-home");
        }

        res.render("host/01_editHome.ejs", {
            home,
            currentPage: "host",
            user: req.user,
        });
    });
};

// POST /host/edit/:id or POST /host/edit-home - Save Listing Edits
export const postEditHome = async (req, res) => {
    const homeId = req.params.id || req.body.id;
    const userId = req.user ? String(req.user._id) : null;

    const {
        homeName,
        homePrice,
        housePhoto,
        homeAddress,
        city,
        state,
        propertyType,
        placeType,
        latitude,
        longitude,
        showPreciseLocation,
        description,
        maxGuests,
        bedrooms,
        beds,
        bathrooms,
        amenities,
    } = req.body;

    let amenitiesList = undefined;
    if (amenities !== undefined) {
        if (Array.isArray(amenities)) {
            amenitiesList = amenities;
        } else if (typeof amenities === "string" && amenities.trim()) {
            amenitiesList = [amenities];
        } else {
            amenitiesList = [];
        }
    }

    const updatePayload = {
        houseName: homeName,
        housePrice: homePrice,
        housePhoto: housePhoto,
        houseAddress: homeAddress,
        city: city,
        state: state,
        propertyType,
        placeType,
        latitude: latitude !== undefined ? Number(latitude) : undefined,
        longitude: longitude !== undefined ? Number(longitude) : undefined,
        showPreciseLocation: showPreciseLocation !== undefined ? (showPreciseLocation === 'true' || showPreciseLocation === true || showPreciseLocation === '1') : undefined,
        description,
        maxGuests: maxGuests ? Number(maxGuests) : undefined,
        bedrooms: bedrooms ? Number(bedrooms) : undefined,
        beds: beds ? Number(beds) : undefined,
        bathrooms: bathrooms ? Number(bathrooms) : undefined,
        amenities: amenitiesList,
    };

    if (mongoose.connection.readyState === 1) {
        const prop = await findPropertyByAnyId(homeId);
        if (prop) {
            if (String(prop.host) !== userId) {
                return res.redirect("/host/view-home");
            }
            try {
                await updatePropertyWithModeration(homeId, updatePayload, req.user);
            } catch (syncErr) {
                console.error("Error updating MongoDB Property:", syncErr.message);
            }
        }
    }

    Home.findById(homeId, (home) => {
        if (!home) {
            return res.redirect("/host/view-home");
        }

        // Ownership check
        if (home.hostId && String(home.hostId) !== userId) {
            console.log("Unauthorized edit POST attempt by user:", userId);
            return res.redirect("/host/view-home");
        }

        Home.updateById(homeId, updatePayload, (err) => {
            if (err) {
                console.error("Error updating listing:", err);
            }
            res.redirect("/host/view-home");
        });
    });
};

// POST /host/delete/:id - Delete Listing (Only owner allowed)
export const postDeleteHome = async (req, res) => {
    const homeId = req.params.id;
    const userId = req.user ? String(req.user._id) : null;

    if (mongoose.connection.readyState === 1) {
        const prop = await findPropertyByAnyId(homeId);
        if (prop) {
            if (String(prop.host) !== userId) {
                return res.redirect("/host/view-home");
            }
            await Property.deleteOne({ _id: prop._id });
        }
    }

    Home.findById(homeId, (home) => {
        if (!home) {
            return res.redirect("/host/view-home");
        }

        // Ownership check
        if (home.hostId && String(home.hostId) !== userId) {
            console.log("Unauthorized delete attempt by user:", userId);
            return res.redirect("/host/view-home");
        }

        Home.deleteById(homeId, (err) => {
            if (err) {
                console.error("Error deleting listing:", err);
            }
            res.redirect("/host/view-home");
        });
    });
};

async function findAuthorizedHostBooking(bookingId, userId) {
    if (!mongoose.Types.ObjectId.isValid(bookingId)) {
        return { error: { status: 400, message: "Invalid booking ID." } };
    }
    const booking = await Booking.findById(bookingId).populate(
        "guest",
        "name email phone profilePhoto customerProfile hostProfile"
    );
    if (!booking) {
        return { error: { status: 404, message: "Booking not found." } };
    }

    const hostHomes = await new Promise((resolve) => loadHostOwnedHomes(userId, resolve));
    const ownedKeys = new Set(hostHomes.flatMap((h) => [String(h._id || ""), String(h.id || "")]).filter(Boolean));
    const isBookingHost = booking.host && String(booking.host) === String(userId);
    const isPropertyHost = ownedKeys.has(String(booking.property || ""));

    if (!isBookingHost && !isPropertyHost) {
        return { error: { status: 403, message: "Unauthorized: You do not own this reservation." } };
    }

    return { booking };
}

function getIndiaDateTime(value = new Date()) {
    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
    }).formatToParts(value);
    const part = (type) => parts.find((item) => item.type === type)?.value || "";
    return {
        date: `${part("year")}-${part("month")}-${part("day")}`,
        minutes: Number(part("hour")) * 60 + Number(part("minute")),
    };
}

function isCheckInAllowed(booking, now = new Date()) {
    const today = getIndiaDateTime(now);
    const checkInDate = getIndiaDateTime(new Date(booking.checkIn)).date;
    const checkOutDate = getIndiaDateTime(new Date(booking.checkOut)).date;
    return today.date >= checkInDate &&
        today.date < checkOutDate &&
        (today.date !== checkInDate || today.minutes >= 14 * 60);
}

function isCheckOutAllowed(booking, now = new Date()) {
    if (!booking.checkInAt) return false;
    const today = getIndiaDateTime(now);
    const checkOut = getIndiaDateTime(new Date(booking.checkOut));
    return today.date > checkOut.date ||
        (today.date === checkOut.date && today.minutes >= 11 * 60);
}

async function findAuthorizedHostBookingByIdentifier(identifier, userId) {
    let value = String(identifier || "").trim();
    if (value.length > 2000) {
        return { error: { status: 400, message: "Invalid booking QR or ID." } };
    }

    if (value.startsWith("{")) {
        try {
            const qrPayload = JSON.parse(value);
            value = String(qrPayload.bookingId || qrPayload.voucher || "").trim();
        } catch {
            return { error: { status: 400, message: "The scanned QR code is not a valid StayNest booking voucher." } };
        }
    }

    if (mongoose.Types.ObjectId.isValid(value)) {
        return findAuthorizedHostBooking(value, userId);
    }

    const referenceMatch = /^STAY-([A-F0-9]{8})$/i.exec(value);
    if (!referenceMatch) {
        return { error: { status: 400, message: "Enter a valid booking ID or StayNest voucher reference." } };
    }

    const hostHomes = await new Promise((resolve) => loadHostOwnedHomes(userId, resolve));
    const ownedKeys = [...new Set(hostHomes.flatMap((home) => [String(home._id || ""), String(home.id || "")]).filter(Boolean))];
    const ownershipFilter = {
        $or: [
            ...(mongoose.Types.ObjectId.isValid(userId) ? [{ host: userId }] : []),
            ...(ownedKeys.length ? [{ property: { $in: ownedKeys } }] : []),
        ],
    };
    const matches = await Booking.find({
        $and: [
            ownershipFilter,
            {
                $expr: {
                    $eq: [
                        { $toUpper: { $substr: [{ $toString: "$_id" }, 16, 8] } },
                        referenceMatch[1].toUpperCase(),
                    ],
                },
            },
        ],
    }).select("_id").limit(2).lean();

    if (matches.length > 1) {
        return { error: { status: 409, message: "This short reference is ambiguous. Please use the full booking ID or scan the current voucher QR." } };
    }
    if (!matches.length) {
        return { error: { status: 404, message: "No booking found for that voucher reference." } };
    }
    return findAuthorizedHostBooking(String(matches[0]._id), userId);
}

function resolveGuestPhone(guestUser) {
    if (!guestUser) return "";
    return String(
        guestUser.phone ||
            guestUser.customerProfile?.phone ||
            guestUser.hostProfile?.phone ||
            ""
    ).trim();
}

async function fetchHostBookingsData(userId) {
    return new Promise((resolve) => {
        loadHostOwnedHomes(userId, async (hostHomes) => {
            let bookingsList = [];
            try {
                const hostKeys = hostHomes.flatMap((h) => [String(h._id || ""), String(h.id || "")]).filter(Boolean);
                const rawBookings = await Booking.find({
                    $or: [
                        ...(mongoose.Types.ObjectId.isValid(userId) ? [{ host: userId }] : []),
                        ...(hostKeys.length ? [{ property: { $in: hostKeys } }] : []),
                    ],
                })
                    .populate("guest", "name email phone profilePhoto customerProfile hostProfile")
                    .sort({ createdAt: -1 })
                    .lean();

                const homeMap = new Map();
                hostHomes.forEach((h) => {
                    if (h._id) homeMap.set(String(h._id), h);
                    if (h.id) homeMap.set(String(h.id), h);
                });

                bookingsList = rawBookings
                    .filter((b) => b.guest && b.guest.email)
                    .map((b) => {
                        const matchedHome = homeMap.get(String(b.property || ""));
                        const checkInStr = b.checkIn
                            ? new Date(b.checkIn).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" })
                            : "";
                        const checkOutStr = b.checkOut
                            ? new Date(b.checkOut).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" })
                            : "";
                        return {
                            _id: String(b._id),
                            property: String(b.property || ""),
                            propertyTitle: b.propertyTitle || matchedHome?.houseName || "StayNest Property",
                            propertyCity: b.propertyCity || matchedHome?.city || "",
                            propertyPhoto: b.propertyPhoto || matchedHome?.housePhoto || "/images/isometric-house.jpg",
                            guestId: String(b.guest._id),
                            guestName: b.guest.name || "StayNest Guest",
                            guestEmail: b.guest.email || "",
                            guestPhone: resolveGuestPhone(b.guest),
                            guestPhoto: b.guest.profilePhoto || "",
                            checkInIso: b.checkIn ? getIndiaDateTime(new Date(b.checkIn)).date : "",
                            checkOutIso: b.checkOut ? getIndiaDateTime(new Date(b.checkOut)).date : "",
                            checkInStr,
                            checkOutStr,
                            checkInAtStr: b.checkInAt
                                ? new Date(b.checkInAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })
                                : "",
                            checkOutAtStr: b.checkOutAt
                                ? new Date(b.checkOutAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })
                                : "",
                            canCheckOut: isCheckOutAllowed(b),
                            totalNights: Number(b.totalNights || 1),
                            guests: Number(b.guests || 1),
                            totalAmount: Number(b.totalAmount || 0),
                            couponCode: b.couponCode || "",
                            discountAmount: Number(b.discountAmount || 0),
                            status: b.status || "confirmed",
                            paymentMethod: String(b.paymentMethod || "pay_on_arrival").replace(/_/g, " ").toUpperCase(),
                            paymentStatus: b.paymentStatus || "paid",
                            cancellationReason: b.cancellationReason || "",
                            cancelledBy: b.cancelledBy || null,
                            cancelledAtStr: b.cancelledAt
                                ? new Date(b.cancelledAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
                                : "",
                            checkedInAt: b.checkedInAt || null,
                            checkedOutAt: b.checkedOutAt || null,
                            createdAtStr: b.createdAt
                                ? new Date(b.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
                                : "",
                        };
                    });
            } catch (err) {
                console.error("[HostBookings] Error loading host bookings:", err);
            }

            const stats = {
                total: bookingsList.length,
                confirmed: bookingsList.filter((b) => b.status === "confirmed").length,
                completed: bookingsList.filter((b) => b.status === "completed").length,
                cancelled: bookingsList.filter((b) => b.status === "cancelled").length,
                revenue: bookingsList
                    .filter((b) => b.status !== "cancelled")
                    .reduce((acc, b) => acc + (Number(b.totalAmount) || 0), 0),
            };
            resolve({ bookingsList, stats });
        });
    });
}

function escapeCsvCell(val) {
    const str = String(val ?? "");
    return `"${str.replace(/"/g, '""')}"`;
}

// GET /host/bookings - Full Host Bookings Management Center
export const getHostBookingsPage = async (req, res) => {
    const userId = req.user ? String(req.user._id) : null;
    const { bookingsList, stats } = await fetchHostBookingsData(userId);
    res.render("host/bookings.ejs", {
        bookings: bookingsList,
        stats,
        emailConfig: isEmailConfigured(),
        currentPage: "host-bookings",
        isHostNav: true,
        user: req.user,
    });
};

// GET /host/bookings/export.csv - Download host reservations & net payouts CSV
export const getHostBookingsExportCsv = async (req, res) => {
    try {
        const userId = req.user ? String(req.user._id) : null;
        const { bookingsList } = await fetchHostBookingsData(userId);
        const headers = [
            "Booking ID",
            "Listing",
            "City",
            "Guest Name",
            "Guest Email",
            "Guest Phone",
            "Check In",
            "Check Out",
            "Nights",
            "Guests",
            "Gross Total (INR)",
            "Platform Fee 3% (INR)",
            "Net Payout (INR)",
            "Promo Code",
            "Discount (INR)",
            "Payment Method",
            "Payment Status",
            "Booking Status",
            "Booked On",
        ];
        const rows = bookingsList.map((b) => {
            const gross = b.status === "cancelled" ? 0 : Number(b.totalAmount || 0);
            const fee = Math.round(gross * 0.03);
            const net = gross - fee;
            return [
                b._id,
                b.propertyTitle,
                b.propertyCity,
                b.guestName,
                b.guestEmail,
                b.guestPhone,
                b.checkInIso,
                b.checkOutIso,
                b.totalNights,
                b.guests,
                gross,
                fee,
                net,
                b.couponCode,
                b.discountAmount,
                b.paymentMethod,
                b.paymentStatus,
                b.status,
                b.createdAtStr,
            ].map(escapeCsvCell).join(",");
        });

        const csvContent = [headers.map(escapeCsvCell).join(","), ...rows].join("\r\n");
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="staynest-host-earnings-${new Date().toISOString().slice(0, 10)}.csv"`);
        return res.status(200).send(csvContent);
    } catch (err) {
        console.error("[HostBookings] CSV export error:", err);
        return res.status(500).send("Failed to export host earnings CSV.");
    }
};

// POST /host/api/bookings/check-in - Validate and record a host check-in from a voucher or booking ID
export const postHostBookingCheckInApi = async (req, res) => {
    try {
        const userId = req.user ? String(req.user._id) : null;
        const authResult = await findAuthorizedHostBookingByIdentifier(req.body?.identifier, userId);
        if (authResult.error) {
            return res.status(authResult.error.status).json({ success: false, message: authResult.error.message });
        }

        const { booking } = authResult;
        if (booking.status !== "confirmed") {
            return res.status(409).json({ success: false, message: "Only confirmed bookings can be checked in." });
        }
        if (booking.checkInAt) {
            return res.status(409).json({ success: false, message: "This guest has already been checked in." });
        }
        const now = new Date();
        if (!isCheckInAllowed(booking, now)) {
            return res.status(409).json({
                success: false,
                message: "Check-in is available from 2:00 PM on the booked check-in date until the day before check-out (India time).",
            });
        }

        const updatedBooking = await Booking.findOneAndUpdate(
            { _id: booking._id, status: "confirmed", checkInAt: null },
            { $set: { checkInAt: now, checkedInBy: userId } },
            { new: true }
        );
        if (!updatedBooking) {
            return res.status(409).json({ success: false, message: "This booking was updated by another action. Refresh and try again." });
        }

        return res.json({
            success: true,
            message: `${booking.guest?.name || "Guest"} checked in successfully.`,
            bookingId: String(updatedBooking._id),
        });
    } catch (err) {
        console.error("[HostBookings] Check-in error:", err);
        return res.status(500).json({ success: false, message: "Unable to check in this guest right now." });
    }
};

// POST /host/api/bookings/:bookingId/check-out - Complete a checked-in booking after its checkout time
export const postHostBookingCheckOutApi = async (req, res) => {
    try {
        const userId = req.user ? String(req.user._id) : null;
        const { bookingId } = req.params;
        const authResult = await findAuthorizedHostBooking(bookingId, userId);
        if (authResult.error) {
            return res.status(authResult.error.status).json({ success: false, message: authResult.error.message });
        }

        const { booking } = authResult;
        if (booking.status !== "confirmed") {
            return res.status(409).json({ success: false, message: "Only confirmed bookings can be checked out." });
        }
        if (!booking.checkInAt) {
            return res.status(409).json({ success: false, message: "Check in this guest before checking them out." });
        }
        if (!isCheckOutAllowed(booking)) {
            return res.status(409).json({
                success: false,
                message: "Checkout is available from 11:00 AM on the booked checkout date (India time).",
            });
        }

        const now = new Date();
        const updatedBooking = await Booking.findOneAndUpdate(
            { _id: booking._id, status: "confirmed", checkInAt: { $ne: null }, checkOutAt: null },
            { $set: { status: "completed", checkOutAt: now, checkedOutBy: userId } },
            { new: true }
        );
        if (!updatedBooking) {
            return res.status(409).json({ success: false, message: "This booking was updated by another action. Refresh and try again." });
        }

        return res.json({
            success: true,
            message: `${booking.guest?.name || "Guest"} checked out. The booking is now completed.`,
            bookingId: String(updatedBooking._id),
        });
    } catch (err) {
        console.error("[HostBookings] Check-out error:", err);
        return res.status(500).json({ success: false, message: "Unable to check out this guest right now." });
    }
};

// POST /host/api/bookings/:bookingId/cancel - Cancel booking with host reason + notify guest (Email, Chat, Notification & SMS log)
export const postHostCancelBookingApi = async (req, res) => {
    try {
        const userId = req.user ? String(req.user._id) : null;
        const { bookingId } = req.params;
        const cleanReason = String(req.body?.reason || "").trim();

        if (cleanReason.length < 3) {
            return res.status(400).json({ success: false, message: "Please write a clear cancellation reason (at least 3 characters)." });
        }
        if (cleanReason.length > 500) {
            return res.status(400).json({ success: false, message: "Cancellation reason cannot exceed 500 characters." });
        }

        const authResult = await findAuthorizedHostBooking(bookingId, userId);
        if (authResult.error) {
            return res.status(authResult.error.status).json({ success: false, message: authResult.error.message });
        }

        const { booking } = authResult;
        if (booking.status === "cancelled") {
            return res.status(400).json({ success: false, message: "This booking is already cancelled." });
        }
        if (booking.status !== "confirmed" || booking.checkInAt) {
            return res.status(409).json({ success: false, message: "A guest who has checked in or checked out cannot be cancelled by the host." });
        }

        const cancellationTime = new Date();
        const updatedBooking = await Booking.findOneAndUpdate(
            { _id: booking._id, status: "confirmed", checkInAt: null },
            {
                $set: {
                    status: "cancelled",
                    cancellationReason: cleanReason,
                    cancelledBy: "host",
                    cancelledAt: cancellationTime,
                    ...(booking.paymentStatus === "paid" ? { paymentStatus: "refunded" } : {}),
                },
            },
            { new: true }
        );
        if (!updatedBooking) {
            return res.status(409).json({ success: false, message: "This booking was updated by another action. Refresh and try again." });
        }
        booking.status = updatedBooking.status;
        booking.cancellationReason = updatedBooking.cancellationReason;
        booking.cancelledBy = updatedBooking.cancelledBy;
        booking.cancelledAt = updatedBooking.cancelledAt;
        booking.paymentStatus = updatedBooking.paymentStatus;

        const guestUser = booking.guest;
        const guestEmail = guestUser?.email || "";
        const guestName = guestUser?.name || "Valued Guest";
        const guestPhone = resolveGuestPhone(guestUser);
        const hostName = req.user?.name || "Your StayNest Host";

        // 1. Send "Your booking is cancelled" email with host's reason & full booking details
        const emailResult = await sendBookingCancellationEmail({
            toEmail: guestEmail,
            guestName,
            hostName,
            propertyTitle: booking.propertyTitle,
            propertyCity: booking.propertyCity,
            checkIn: booking.checkIn,
            checkOut: booking.checkOut,
            guests: booking.guests || 1,
            totalAmount: booking.totalAmount,
            paymentMethod: booking.paymentMethod || "",
            refunded: booking.paymentStatus === "refunded",
            reason: cleanReason,
            bookingId: String(booking._id),
            guestPhone,
        });

        // 2. Post cancellation update directly into guest-host StayNest conversation
        let conversationId = null;
        if (guestUser && guestUser._id) {
            try {
                const checkInStr = new Date(booking.checkIn).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
                const checkOutStr = new Date(booking.checkOut).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
                const conv = await findOrCreateListingConversation({
                    guestId: guestUser._id,
                    listingType: "property",
                    listingIdOrLegacyId: booking.property,
                    bookingId: booking._id,
                    fallbackContext: {
                        listingId: mongoose.Types.ObjectId.isValid(booking.property) ? booking.property : null,
                        listingType: "property",
                        legacyListingId: String(booking.property),
                        listingTitle: booking.propertyTitle || "StayNest Property",
                        listingThumbnail: booking.propertyPhoto || "",
                        hostId: req.user._id,
                    },
                });
                if (conv) {
                    conversationId = String(conv._id);
                    await appendMessageToConversation({
                        conversation: conv,
                        senderUser: req.user,
                        senderRole: "host",
                        text: `Your booking at ${booking.propertyTitle} (${checkInStr} – ${checkOutStr}) has been cancelled. Reason: ${cleanReason}`,
                    });
                }
            } catch (convErr) {
                console.error("[HostBookings] Conversation notice failed:", convErr.message);
            }

            // 3. Create in-app notification for guest
            try {
                await Notification.create({
                    recipient: guestUser._id,
                    recipientRole: "guest",
                    type: "BOOKING_CANCELLED",
                    title: "Your booking is cancelled",
                    message: `${hostName} cancelled your reservation at ${booking.propertyTitle}. Reason: ${cleanReason}`,
                    link: "/bookings",
                    meta: { bookingId: String(booking._id) },
                });
            } catch (notifErr) {
                console.error("[HostBookings] Notification creation failed:", notifErr.message);
            }
        }

        // 4. Optional SMS log if guest phone exists
        if (guestPhone) {
            console.log(`[StayNest SMS Gateway] Booking Cancelled SMS -> To: ${guestPhone} | Msg: "Your StayNest booking for ${booking.propertyTitle} is cancelled. Reason: ${cleanReason}"`);
        }

        return res.json({
            success: true,
            message: "Booking cancelled and guest notified.",
            booking: {
                _id: String(booking._id),
                status: booking.status,
                paymentStatus: booking.paymentStatus,
                cancellationReason: booking.cancellationReason,
                cancelledBy: booking.cancelledBy,
            },
            emailSent: Boolean(emailResult?.success && !emailResult?.skipped),
            emailSkipped: Boolean(emailResult?.skipped),
            emailError: emailResult?.error || null,
            conversationId,
            guestPhone,
        });
    } catch (err) {
        console.error("[HostBookings] Error cancelling booking:", err);
        return res.status(500).json({ success: false, message: "Failed to cancel booking." });
    }
};

// POST /host/api/bookings/:bookingId/message - Message booking guest (in-app chat, optional email copy & phone SMS log)
export const postHostMessageBookingGuestApi = async (req, res) => {
    try {
        const userId = req.user ? String(req.user._id) : null;
        const { bookingId } = req.params;
        const cleanMsg = String(req.body?.messageText || "").trim();
        const customPhone = String(req.body?.phone || "").trim();
        const sendEmailCopy = req.body?.sendEmail !== false && req.body?.sendEmail !== "false";

        if (!cleanMsg) {
            return res.status(400).json({ success: false, message: "Message cannot be empty." });
        }
        if (cleanMsg.length > 1000) {
            return res.status(400).json({ success: false, message: "Message cannot exceed 1000 characters." });
        }

        const authResult = await findAuthorizedHostBooking(bookingId, userId);
        if (authResult.error) {
            return res.status(authResult.error.status).json({ success: false, message: authResult.error.message });
        }

        const { booking } = authResult;
        const guestUser = booking.guest;
        if (!guestUser || !guestUser._id) {
            return res.status(404).json({ success: false, message: "Guest account no longer exists." });
        }

        const targetPhone = customPhone || resolveGuestPhone(guestUser);
        const conv = await findOrCreateListingConversation({
            guestId: guestUser._id,
            listingType: "property",
            listingIdOrLegacyId: booking.property,
            bookingId: booking._id,
            fallbackContext: {
                listingId: mongoose.Types.ObjectId.isValid(booking.property) ? booking.property : null,
                listingType: "property",
                legacyListingId: String(booking.property),
                listingTitle: booking.propertyTitle || "StayNest Property",
                listingThumbnail: booking.propertyPhoto || "",
                hostId: req.user._id,
            },
        });

        if (!conv) {
            return res.status(500).json({ success: false, message: "Unable to create conversation thread." });
        }

        const savedMsg = await appendMessageToConversation({
            conversation: conv,
            senderUser: req.user,
            senderRole: "host",
            text: cleanMsg,
        });

        if (targetPhone) {
            console.log(`[StayNest SMS Gateway] Host Message SMS -> To: ${targetPhone} | From: ${req.user?.name || "Host"} | Msg: "${cleanMsg}"`);
        }

        let emailResult = null;
        if (sendEmailCopy && guestUser.email) {
            emailResult = await sendHostGuestMessageEmail({
                toEmail: guestUser.email,
                guestName: guestUser.name || "Valued Guest",
                hostName: req.user?.name || "Your StayNest Host",
                hostEmail: req.user?.email || "",
                propertyTitle: booking.propertyTitle,
                propertyCity: booking.propertyCity || "",
                bookingId: String(booking._id),
                checkIn: booking.checkIn,
                checkOut: booking.checkOut,
                guests: booking.guests || 1,
                totalAmount: booking.totalAmount,
                paymentMethod: booking.paymentMethod || "",
                paymentStatus: booking.paymentStatus || "",
                guestPhone: targetPhone,
                messageText: cleanMsg,
            });
        }

        return res.json({
            success: true,
            conversationId: String(conv._id),
            message: savedMsg,
            phoneUsed: targetPhone,
            emailSent: Boolean(emailResult?.success && !emailResult?.skipped),
            emailSkipped: Boolean(emailResult?.skipped),
            emailError: emailResult?.error || null,
        });
    } catch (err) {
        console.error("[HostBookings] Error messaging booking guest:", err);
        return res.status(500).json({ success: false, message: "Failed to send message to guest." });
    }
};

// Helper: parse raw booking ID, #STAY-XXXXXXXX ref, or QR JSON payload
function parseCheckInCode(rawInput = "") {
    let raw = String(rawInput || "").trim();
    if (!raw) return "";
    if (raw.startsWith("{")) {
        try {
            const parsed = JSON.parse(raw);
            raw = String(parsed.bookingId || parsed.id || parsed.ref || raw).trim();
        } catch {}
    }
    raw = raw.replace(/^#?STAY-/i, "").trim();
    return raw;
}

// GET /host/check-in - Dedicated Guest Check-In / Check-Out Desk
export const getHostCheckInPage = async (req, res) => {
    const userId = req.user ? String(req.user._id) : null;
    const { bookingsList } = await fetchHostBookingsData(userId);
    res.render("host/checkInOut.ejs", {
        bookings: bookingsList,
        todayIso: new Date().toISOString().slice(0, 10),
        currentPage: "host-checkin",
        isHostNav: true,
        user: req.user,
    });
};

// POST /host/api/check-in/lookup - Lookup booking by Booking ID or Voucher QR code
export const postHostCheckInLookupApi = async (req, res) => {
    try {
        const userId = req.user ? String(req.user._id) : null;
        const code = parseCheckInCode(req.body?.code || "");
        if (!code || code.length < 4) {
            return res.status(400).json({ success: false, message: "Please enter a valid Booking ID or #STAY- reference." });
        }

        let booking = null;
        if (mongoose.Types.ObjectId.isValid(code)) {
            const authRes = await findAuthorizedHostBooking(code, userId);
            if (authRes.error) {
                return res.status(authRes.error.status).json({ success: false, message: authRes.error.message });
            }
            booking = authRes.booking;
        } else {
            const hostHomes = await new Promise((resolve) => loadHostOwnedHomes(userId, resolve));
            const hostKeys = hostHomes.flatMap((h) => [String(h._id || ""), String(h.id || "")]).filter(Boolean);
            const candidates = await Booking.find({
                $or: [
                    ...(mongoose.Types.ObjectId.isValid(userId) ? [{ host: userId }] : []),
                    ...(hostKeys.length ? [{ property: { $in: hostKeys } }] : []),
                ],
            })
                .populate("guest", "name email phone customerProfile hostProfile")
                .sort({ createdAt: -1 })
                .limit(200);
            const suffix = code.toLowerCase();
            booking = candidates.find((b) => String(b._id).toLowerCase().endsWith(suffix)) || null;
        }

        if (!booking) {
            return res.status(404).json({ success: false, message: "No reservation found for this Booking ID / QR code." });
        }

        return res.json({
            success: true,
            booking: {
                _id: String(booking._id),
                ref: `#STAY-${String(booking._id).slice(-8).toUpperCase()}`,
                propertyTitle: booking.propertyTitle,
                propertyCity: booking.propertyCity,
                guestName: booking.guest?.name || "StayNest Guest",
                guestEmail: booking.guest?.email || "",
                guestPhone: resolveGuestPhone(booking.guest),
                checkInStr: booking.checkIn ? new Date(booking.checkIn).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "",
                checkOutStr: booking.checkOut ? new Date(booking.checkOut).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "",
                guests: booking.guests || 1,
                totalNights: booking.totalNights || 1,
                totalAmount: Number(booking.totalAmount || 0),
                paymentMethod: String(booking.paymentMethod || "pay_on_arrival").replace(/_/g, " ").toUpperCase(),
                paymentStatus: booking.paymentStatus || "pending",
                status: booking.status || "confirmed",
                checkedInAt: booking.checkedInAt || null,
                checkedOutAt: booking.checkedOutAt || null,
            },
        });
    } catch (err) {
        console.error("[HostCheckIn] Lookup error:", err);
        return res.status(500).json({ success: false, message: "Failed to verify booking." });
    }
};

// POST /host/api/check-in/:bookingId/action - Mark Check-In or Check-Out
export const postHostCheckInActionApi = async (req, res) => {
    try {
        const userId = req.user ? String(req.user._id) : null;
        const { bookingId } = req.params;
        const action = String(req.body?.action || "").toLowerCase().trim();
        if (!["checkin", "checkout"].includes(action)) {
            return res.status(400).json({ success: false, message: "Invalid action. Use checkin or checkout." });
        }

        const authRes = await findAuthorizedHostBooking(bookingId, userId);
        if (authRes.error) {
            return res.status(authRes.error.status).json({ success: false, message: authRes.error.message });
        }

        const { booking } = authRes;
        if (booking.status === "cancelled") {
            return res.status(400).json({ success: false, message: "Cannot check-in/out a cancelled reservation." });
        }

        if (action === "checkin") {
            if (!booking.checkedInAt) booking.checkedInAt = new Date();
        } else {
            if (!booking.checkedInAt) booking.checkedInAt = new Date();
            booking.checkedOutAt = new Date();
            booking.status = "completed";
            if (booking.paymentStatus === "pending") {
                booking.paymentStatus = "paid";
            }
        }
        await booking.save();

        return res.json({
            success: true,
            message: action === "checkin" ? "Guest checked in successfully!" : "Guest checked out & stay completed!",
            booking: {
                _id: String(booking._id),
                status: booking.status,
                paymentStatus: booking.paymentStatus,
                checkedInAt: booking.checkedInAt,
                checkedOutAt: booking.checkedOutAt,
            },
        });
    } catch (err) {
        console.error("[HostCheckIn] Action error:", err);
        return res.status(500).json({ success: false, message: "Failed to update check-in/out status." });
    }
};