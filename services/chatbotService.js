import { GoogleGenAI } from "@google/genai";
import mongoose from "mongoose";
import Property from "../models/Property.js";
import Experience from "../models/Experience.js";
import Service from "../models/Service.js";
import Booking from "../models/Booking.js";
import { LISTING_STATUS } from "../utils/listingStatus.js";

function getGeminiClient() {
    const key = String(process.env.GEMINI_API_KEY || "").trim();
    if (!key) return null;
    return new GoogleGenAI({ apiKey: key });
}

function buildLinksFromText(text, listings = []) {
    const out = [];
    const seen = new Set();
    const lower = String(text || "").toLowerCase();

    for (const item of listings) {
        if (!item.url || seen.has(item.url)) continue;
        if (text.includes(item.url) || (item.title && lower.includes(item.title.toLowerCase()))) {
            seen.add(item.url);
            out.push({ label: item.title, url: item.url });
            if (out.length >= 4) break;
        }
    }
    return out;
}

/**
 * Queries real StayNest listings and (when logged in) strictly the authenticated user's own bookings.
 */
async function gatherLiveStayNestContext(user = null) {
    let propertyList = [];
    let experienceList = [];
    let serviceList = [];
    let userBookings = [];
    let hostUpcomingBookings = [];

    if (mongoose.connection.readyState === 1) {
        const [props, exps, svcs] = await Promise.all([
            Property.find({ status: LISTING_STATUS.PUBLISHED })
                .select("_id legacyHomeId title city state propertyType pricePerNight weekendPrice weekendAdjustment maxGuests bedrooms bathrooms")
                .sort({ updatedAt: -1 })
                .limit(25)
                .lean(),
            Experience.find({ status: LISTING_STATUS.PUBLISHED })
                .select("_id title category price city state")
                .limit(10)
                .lean(),
            Service.find({ status: LISTING_STATUS.PUBLISHED })
                .select("_id title category price location")
                .limit(10)
                .lean(),
        ]);

        propertyList = props.map((p) => ({
            type: "property",
            title: p.title,
            city: p.city || "",
            state: p.state || "",
            propertyType: p.propertyType || "Stay",
            pricePerNightINR: p.pricePerNight,
            maxGuests: p.maxGuests || 4,
            bedrooms: p.bedrooms ?? 2,
            url: `/homes/${p.legacyHomeId || p._id}`,
        }));

        experienceList = exps.map((e) => ({
            type: "experience",
            title: e.title || e.category,
            category: e.category,
            city: e.city || "",
            priceINR: e.price || 0,
        }));

        serviceList = svcs.map((s) => ({
            type: "service",
            title: s.title || s.category,
            category: s.category,
            city: s.location?.city || "",
            priceINR: s.price || 0,
        }));

        if (user && user._id) {
            const myBookingsRaw = await Booking.find({ guest: user._id })
                .select("propertyTitle propertyCity checkIn checkOut totalAmount totalNights guests status paymentStatus")
                .sort({ checkIn: -1 })
                .limit(6)
                .lean();

            userBookings = myBookingsRaw.map((b) => ({
                propertyTitle: b.propertyTitle,
                city: b.propertyCity,
                checkIn: b.checkIn ? new Date(b.checkIn).toISOString().slice(0, 10) : "",
                checkOut: b.checkOut ? new Date(b.checkOut).toISOString().slice(0, 10) : "",
                guests: b.guests,
                totalAmountINR: b.totalAmount,
                status: b.status,
                paymentStatus: b.paymentStatus,
            }));

            if (user.role === "host") {
                const todayIso = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
                const hostBookingsRaw = await Booking.find({
                    host: user._id,
                    status: { $ne: "cancelled" },
                })
                    .populate("guest", "name")
                    .select("propertyTitle checkIn checkOut totalAmount status guest")
                    .sort({ checkIn: 1 })
                    .limit(10)
                    .lean();

                hostUpcomingBookings = hostBookingsRaw
                    .filter((b) => b.guest && b.checkOut && new Date(b.checkOut).toISOString().slice(0, 10) >= todayIso)
                    .map((b) => ({
                        guestName: b.guest.name,
                        propertyTitle: b.propertyTitle,
                        checkIn: new Date(b.checkIn).toISOString().slice(0, 10),
                        checkOut: new Date(b.checkOut).toISOString().slice(0, 10),
                        totalAmountINR: b.totalAmount,
                    }));
            }
        }
    }

    return { propertyList, experienceList, serviceList, userBookings, hostUpcomingBookings };
}

function buildSmartFallbackReply(message, ctx, user) {
    const q = String(message || "").toLowerCase();

    if (q.includes("booking") || q.includes("reservation") || q.includes("upcoming")) {
        if (!user) {
            return {
                reply: "Please log in to your StayNest account so I can check your personal bookings and reservations.",
                links: [{ label: "Log in", url: "/auth/login" }],
            };
        }
        if (user.role === "host" && ctx.hostUpcomingBookings.length > 0 && (q.includes("host") || q.includes("guest"))) {
            const first = ctx.hostUpcomingBookings[0];
            return {
                reply: `You have ${ctx.hostUpcomingBookings.length} upcoming/active host booking(s). Next: ${first.guestName} at ${first.propertyTitle} (${first.checkIn} to ${first.checkOut}, ₹${Number(first.totalAmountINR || 0).toLocaleString("en-IN")}).`,
                links: [
                    { label: "Host Today & Upcoming", url: "/host/today" },
                    { label: "Bookings Calendar", url: "/host/calendar" },
                ],
            };
        }
        if (ctx.userBookings.length === 0) {
            return {
                reply: "You do not have any StayNest bookings yet. Browse our verified stays to book your next trip!",
                links: [{ label: "Explore Stays", url: "/" }],
            };
        }
        const summary = ctx.userBookings
            .slice(0, 3)
            .map((b) => `• ${b.propertyTitle} (${b.checkIn} to ${b.checkOut}) — ₹${Number(b.totalAmountINR || 0).toLocaleString("en-IN")} [${b.status}]`)
            .join("\n");
        return {
            reply: `Here are your latest StayNest bookings:\n${summary}`,
            links: [{ label: "My Bookings", url: "/bookings" }],
        };
    }

    if (q.includes("message") || q.includes("host") || q.includes("contact")) {
        return {
            reply: user?.role === "host"
                ? "You can view all guest inquiries organized by Properties, Experiences, and Services in your Host Messages inbox."
                : "Open any property page and click 'Chat with Host', or view all your listing conversations in Messages.",
            links: [{ label: "Open Messages", url: user?.role === "host" ? "/host/messages" : "/messages" }],
        };
    }

    const matchedProps = ctx.propertyList.filter((p) => {
        const hay = `${p.title} ${p.city} ${p.state} ${p.propertyType}`.toLowerCase();
        return q.split(/\s+/).some((w) => w.length >= 3 && hay.includes(w));
    });
    const picks = (matchedProps.length > 0 ? matchedProps : ctx.propertyList).slice(0, 3);
    if (picks.length > 0) {
        const lines = picks
            .map((p) => `• ${p.title} (${p.city || "India"}) — ₹${Number(p.pricePerNightINR || 0).toLocaleString("en-IN")}/night`)
            .join("\n");
        return {
            reply: `Here are available verified stays on StayNest right now:\n${lines}`,
            links: picks.map((p) => ({ label: p.title, url: p.url })),
        };
    }

    return {
        reply: "Welcome to StayNest! Ask me about available stays, prices by city, your bookings, or how to message a host.",
        links: [{ label: "Browse Stays", url: "/" }],
    };
}

/**
 * Generates an AI Concierge reply backed by Google Gemini and live StayNest database context.
 */
export async function generateChatbotReply({ message, history = [], user = null, currentPath = "/" }) {
    const ctx = await gatherLiveStayNestContext(user);
    const ai = getGeminiClient();

    if (!ai) {
        const fb = buildSmartFallbackReply(message, ctx, user);
        return { reply: fb.reply, links: fb.links, provider: "fallback" };
    }

    const systemInstruction = `
You are StayNest Concierge, an intelligent, friendly AI travel & lifestyle assistant for StayNest (an Indian stays, experiences, and services platform).

How to answer:
1. Answer ALL user questions helpfully and accurately using your full knowledge — including places to visit, sightseeing spots, trip itineraries, food, best time to visit, local tips, or any general question. NEVER refuse a travel/places/general question just because a city is not in StayNest's database.
2. When the user is planning a trip, asking where to stay, or asking about stays/experiences/services:
   - First answer their question completely (e.g., if they ask "places to visit in Rishikesh", give great real sightseeing places in Rishikesh).
   - Then recommend matching listings from PUBLISHED_PROPERTIES, PUBLISHED_EXPERIENCES, and PUBLISHED_SERVICES below if relevant.
   - If StayNest has listings in that city, highlight them with real prices and links like [Property Title](/homes/id).
   - If StayNest doesn't have a listing in that exact city yet, clearly say StayNest doesn't currently have a stay listed there and optionally suggest 1-2 nearby or popular StayNest stays, experiences, or services from the catalog below.
3. Strict Truthfulness for StayNest Inventory & Bookings:
   - Never invent fake StayNest properties, experiences, services, prices, reviews, or /homes/... URLs. Only cite StayNest listings that appear in PUBLISHED_PROPERTIES, PUBLISHED_EXPERIENCES, or PUBLISHED_SERVICES.
   - For personal booking/reservation questions: only cite USER_BOOKINGS (if logged in as guest) or HOST_UPCOMING_BOOKINGS (if logged in as host). If not logged in, politely ask them to log in. Address the user by USER_NAME, never confusing USER_NAME with guestName inside HOST_UPCOMING_BOOKINGS.
4. Formatting & Tone:
   - Keep replies clear, scannable, and concise (under ~200 words), matching the user's language (English or Hinglish naturally).
   - Do NOT put backticks around URLs. Use [Title](/homes/id) or mention the exact listing title so clickable chips appear below.
   - Helpful routes: Explore Stays (/), Search (/search), Guest Bookings (/bookings), Guest Messages (/messages), Host Today (/host/today), Host Calendar (/host/calendar), Host Messages (/host/messages).

CURRENT_PAGE: ${currentPath}
LOGGED_IN: ${Boolean(user)}
USER_ROLE: ${user?.role || "guest_anonymous"}
USER_NAME: ${user?.name || "Visitor"}
PUBLISHED_PROPERTIES: ${JSON.stringify(ctx.propertyList)}
PUBLISHED_EXPERIENCES: ${JSON.stringify(ctx.experienceList)}
PUBLISHED_SERVICES: ${JSON.stringify(ctx.serviceList)}
USER_BOOKINGS: ${JSON.stringify(ctx.userBookings)}
HOST_UPCOMING_BOOKINGS: ${JSON.stringify(ctx.hostUpcomingBookings)}
`.trim();

    const formattedHistory = (Array.isArray(history) ? history : [])
        .slice(-8)
        .filter((h) => h && h.text && String(h.text).trim())
        .map((h) => ({
            role: h.role === "model" ? "model" : "user",
            parts: [{ text: String(h.text).trim().slice(0, 1000) }],
        }));

    const contents = [
        ...formattedHistory,
        { role: "user", parts: [{ text: String(message || "").trim().slice(0, 1000) }] },
    ];

    const candidateModels = [...new Set([
        String(process.env.GEMINI_MODEL || "").trim(),
        "gemini-3.5-flash-lite",
        "gemini-2.5-flash",
    ].filter(Boolean))];

    try {
        let replyText = "";
        let lastErr = null;
        for (const model of candidateModels) {
            try {
                const response = await ai.models.generateContent({
                    model,
                    contents,
                    config: {
                        systemInstruction,
                        temperature: 0.5,
                        maxOutputTokens: 700,
                    },
                });
                replyText = (response && response.text ? String(response.text) : "").trim();
                if (replyText) break;
            } catch (modelErr) {
                lastErr = modelErr;
                const msg = String(modelErr?.message || "");
                const isNotFound = msg.includes("404") || msg.includes("NOT_FOUND") || msg.includes("no longer available");
                if (!isNotFound) throw modelErr;
            }
        }

        if (!replyText) {
            if (lastErr) throw lastErr;
            const fb = buildSmartFallbackReply(message, ctx, user);
            return { reply: fb.reply, links: fb.links, provider: "fallback" };
        }

        const links = buildLinksFromText(replyText, ctx.propertyList);
        return { reply: replyText, links, provider: "gemini" };
    } catch (err) {
        console.error("[ChatbotService] Gemini API call failed, using grounded fallback:", err.message);
        const fb = buildSmartFallbackReply(message, ctx, user);
        return { reply: fb.reply, links: fb.links, provider: "fallback" };
    }
}
