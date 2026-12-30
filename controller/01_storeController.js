import { Home } from "../models/01_homesModel.js"; // Home models 
import { FavouriteHomes } from "../models/02_favouriteModel.js";
import User from "../models/User.js";
import mongoose from "mongoose";
import Conversation from "../models/Conversation.js";
import Booking from "../models/Booking.js";
import Coupon, { resolveAndComputeCoupon } from "../models/Coupon.js";
import ReviewModel, { ReviewStore } from "../models/Review.js";
import Property from "../models/Property.js";
import Experience from "../models/Experience.js";
import Service from "../models/Service.js";
import Report from "../models/Report.js";
import Notification from "../models/Notification.js";
import { getGlobalAdminSettings } from "../models/AdminSettings.js";
import {
    fetchPublishedPropertiesAsHomes,
    findPropertyByAnyId,
    mapPropertyToHomeView,
    notifyAdmins,
} from "../services/listingSyncService.js";
import { LISTING_STATUS, normalizeListingStatus } from "../utils/listingStatus.js";
import Razorpay from "razorpay";
import crypto from "crypto";
import QRCode from "qrcode";
import {
    sendBookingCancellationEmail,
    sendBookingConfirmationEmail,
    sendHostNewBookingAlertEmail,
} from "../utils/emailService.js";
import { io } from "../utils/socket.js";
import {
    appendMessageToConversation,
    buildListingUrl,
    findOrCreateListingConversation,
    formatCategoryLabel,
    getGuestInboxData,
    markConversationRead,
    resolveListingContext,
} from "../services/messagingService.js";

function getRazorpayClient() {
    const keyId = String(process.env.RAZORPAY_KEY_ID || "").trim();
    const keySecret = String(process.env.RAZORPAY_KEY_SECRET || "").trim();
    if (!keyId || !keySecret) return null;
    return new Razorpay({ key_id: keyId, key_secret: keySecret });
}

async function loadPublicHomes(cb) {
    if (mongoose.connection.readyState === 1) {
        try {
            const dbHomes = await fetchPublishedPropertiesAsHomes();
            return cb(dbHomes);
        } catch (err) {
            console.error("[StoreController] Failed querying published properties:", err.message);
        }
    }
    return Home.fetchAll((homes) => {
        const visible = (homes || []).filter((h) => !h.status || normalizeListingStatus(h.status) === LISTING_STATUS.PUBLISHED);
        cb(visible);
    });
}

async function resolvePublicHomeById(id, currentUser = null, allowOwnerPreview = false) {
    if (mongoose.connection.readyState === 1) {
        try {
            const prop = await findPropertyByAnyId(id);
            if (!prop) return null;
            const normStatus = normalizeListingStatus(prop.status);
            const isOwnerOrAdmin =
                allowOwnerPreview &&
                currentUser &&
                (currentUser.role === "admin" || String(prop.host) === String(currentUser._id));
            if (normStatus !== LISTING_STATUS.PUBLISHED && !isOwnerOrAdmin) {
                return null;
            }
            const view = mapPropertyToHomeView(prop);
            view.isPreviewOnly = normStatus !== LISTING_STATUS.PUBLISHED;
            return view;
        } catch (err) {
            console.error("[StoreController] resolvePublicHomeById error:", err.message);
        }
    }
    return new Promise((resolve) => {
        Home.findById(id, (home) => {
            if (!home) return resolve(null);
            const normStatus = home.status ? normalizeListingStatus(home.status) : LISTING_STATUS.PUBLISHED;
            const isOwnerOrAdmin =
                allowOwnerPreview &&
                currentUser &&
                (currentUser.role === "admin" || String(home.hostId) === String(currentUser._id));
            if (normStatus !== LISTING_STATUS.PUBLISHED && !isOwnerOrAdmin) {
                return resolve(null);
            }
            resolve(home);
        });
    });
}

export const getHomesList =  (req , res)=>{
    loadPublicHomes((registeredHome) => {
        res.render("host/02_hostHome.ejs", { registeredHome: registeredHome });
    }) ;
}

export const postAddHome = (req , res)=>{
    loadPublicHomes(async (registeredHome) => {
        let filteredHomes = [...registeredHome];
        const { destination, category, guests } = req.query;

        if (destination && destination.trim()) {
            const q = destination.trim().toLowerCase();
            filteredHomes = filteredHomes.filter(h => 
                (h.city && h.city.toLowerCase().includes(q)) ||
                (h.houseAddress && h.houseAddress.toLowerCase().includes(q)) ||
                (h.houseName && h.houseName.toLowerCase().includes(q))
            );
        }

        if (guests && Number(guests) > 0) {
            filteredHomes = filteredHomes.filter(h => (Number(h.maxGuests) || 4) >= Number(guests));
        }

        const activeCat = String(category || "all").toLowerCase();
        if (activeCat === "experiences" || activeCat === "services") {
            filteredHomes = [];
        } else if (activeCat !== "all" && activeCat !== "homes") {
            filteredHomes = filteredHomes.filter(h => 
                (h.propertyType && h.propertyType.toLowerCase().includes(activeCat)) ||
                (h.houseName && h.houseName.toLowerCase().includes(activeCat))
            );
        }

        const allKeys = filteredHomes.flatMap((h) => [String(h.id || ""), String(h._id || "")]).filter(Boolean);
        const statsMap = await ReviewStore.getStatsForProperties(allKeys);
        filteredHomes = filteredHomes.map((h) => {
            const st = statsMap.get(String(h.id)) || statsMap.get(String(h._id)) || { reviewCount: 0, avgRating: 0 };
            return { ...h, reviewCount: st.reviewCount, avgRating: st.avgRating };
        });

        let mapExperiences = [];
        let mapServices = [];
        if (mongoose.connection.readyState === 1) {
            try {
                const destLower = destination && destination.trim() ? destination.trim().toLowerCase() : "";
                const guestNum = guests && Number(guests) > 0 ? Number(guests) : 0;
                const [pubExps, pubSvcs] = await Promise.all([
                    Experience.find({ status: LISTING_STATUS.PUBLISHED })
                        .select("_id title category subCategory description pricePerGuest durationHours maxGroupSize photos location")
                        .sort({ updatedAt: -1 })
                        .lean(),
                    Service.find({ status: LISTING_STATUS.PUBLISHED })
                        .select("_id title category description price photos location offerings")
                        .sort({ updatedAt: -1 })
                        .lean(),
                ]);

                mapExperiences = (pubExps || [])
                    .filter((e) => {
                        if (guestNum > 0 && (Number(e.maxGroupSize) || 10) < guestNum) return false;
                        if (!destLower) return true;
                        const locStr = `${e.title || ""} ${e.category || ""} ${e.subCategory || ""} ${e.location?.city || ""} ${e.location?.state || ""} ${e.location?.address || ""}`.toLowerCase();
                        return locStr.includes(destLower);
                    })
                    .map((e) => ({
                        id: String(e._id),
                        listingType: "experience",
                        houseName: e.title || e.category || "StayNest Experience",
                        subtitle: e.subCategory || e.category || "Experience",
                        description: e.description || "",
                        durationHours: e.durationHours || 2,
                        maxGroupSize: e.maxGroupSize || 10,
                        housePrice: e.pricePerGuest || 999,
                        housePhoto: (e.photos && e.photos[0]) || "https://images.unsplash.com/photo-1513519245088-0e12902e5a38?w=600&auto=format&fit=crop&q=80",
                        houseAddress: e.location?.address || [e.location?.city, e.location?.state].filter(Boolean).join(", ") || "India",
                        city: e.location?.city || "",
                        mapLat: e.location?.latitude || null,
                        mapLng: e.location?.longitude || null,
                    }));

                mapServices = (pubSvcs || [])
                    .filter((s) => {
                        if (!destLower) return true;
                        const locStr = `${s.title || ""} ${s.category || ""} ${s.location?.city || ""} ${s.location?.state || ""} ${s.location?.address || ""}`.toLowerCase();
                        return locStr.includes(destLower);
                    })
                    .map((s) => ({
                        id: String(s._id),
                        listingType: "service",
                        houseName: s.title || s.category || "StayNest Service",
                        subtitle: s.category || "Service",
                        description: s.description || "",
                        housePrice: s.price || 999,
                        housePhoto: (s.photos && s.photos[0]) || "https://images.unsplash.com/photo-1540555700478-4be289fbecef?w=600&auto=format&fit=crop&q=80",
                        houseAddress: s.location?.address || [s.location?.city, s.location?.state].filter(Boolean).join(", ") || "India",
                        city: s.location?.city || "",
                        mapLat: s.location?.lat || null,
                        mapLng: s.location?.lng || null,
                    }));
            } catch (err) {
                console.error("[StoreController] Error loading map experiences/services:", err.message);
            }
        }

        res.render("store/04_viewHomes" , { 
            registeredHome: filteredHomes,
            mapExperiences,
            mapServices,
            searchQuery: { destination: destination || '', guests: guests || '', category: category || 'all' },
            category: activeCat,
            currentPage: 'stays',
            user: req.user
        }) ;
    }) ;
} ;

export const getSearchResults = (req, res) => {
    loadPublicHomes(async (registeredHome) => {
        let filteredHomes = [...registeredHome];
        const {
            destination,
            dates,
            checkin,
            checkout,
            guests,
            category,
            amenity,
            amenities,
            propertyType,
            minPrice,
            maxPrice,
            minRating,
            instantBook,
            verifiedHost,
            sort,
        } = req.query;

        // 1. Destination filter (matches city, address, houseName, state)
        if (destination && destination.trim()) {
            const q = destination.trim().toLowerCase();
            filteredHomes = filteredHomes.filter(h => 
                (h.city && h.city.toLowerCase().includes(q)) ||
                (h.houseAddress && h.houseAddress.toLowerCase().includes(q)) ||
                (h.houseName && h.houseName.toLowerCase().includes(q)) ||
                (h.state && h.state.toLowerCase().includes(q))
            );
        }

        // 2. Guests filter
        if (guests && Number(guests) > 0) {
            filteredHomes = filteredHomes.filter(h => (Number(h.maxGuests) || 4) >= Number(guests));
        }

        // 3. Category & Property Type filter
        if (category && category !== 'all' && category !== 'homes') {
            const cat = category.toLowerCase();
            filteredHomes = filteredHomes.filter(h => 
                (h.propertyType && h.propertyType.toLowerCase().includes(cat)) ||
                (h.houseName && h.houseName.toLowerCase().includes(cat))
            );
        }
        if (propertyType && propertyType !== 'all') {
            const pt = propertyType.trim().toLowerCase();
            filteredHomes = filteredHomes.filter(h =>
                (h.propertyType && h.propertyType.toLowerCase().includes(pt)) ||
                (h.houseName && h.houseName.toLowerCase().includes(pt))
            );
        }

        // 4. Single & Multi-Amenity filter
        const requestedAmenities = [
            ...(amenity ? [amenity] : []),
            ...(Array.isArray(amenities) ? amenities : (amenities ? String(amenities).split(',') : [])),
        ]
            .map((a) => String(a || '').trim().toLowerCase())
            .filter(Boolean);

        const amenityMatcherMap = {
            washing_machine: ['wash', 'washer', 'laundry'],
            'washing machine': ['wash', 'washer', 'laundry'],
            wifi: ['wifi', 'internet', 'workspace'],
            kitchen: ['kitchen'],
            ac: ['ac', 'air conditioning'],
            'air conditioning': ['ac', 'air conditioning'],
            pool: ['pool', 'jacuzzi'],
            parking: ['parking'],
        };

        for (const reqAm of requestedAmenities) {
            if (reqAm === 'bathrooms' || reqAm === '1+ bathrooms') {
                filteredHomes = filteredHomes.filter((h) => (Number(h.bathrooms) || 1) >= 1);
                continue;
            }
            const keywords = amenityMatcherMap[reqAm] || [reqAm];
            filteredHomes = filteredHomes.filter((h) =>
                Array.isArray(h.amenities) &&
                h.amenities.some((am) => {
                    const lower = String(am || '').toLowerCase();
                    return keywords.some((kw) => lower.includes(kw));
                })
            );
        }

        // 5. Price range filtering
        if (minPrice && !isNaN(Number(minPrice))) {
            filteredHomes = filteredHomes.filter(h => Number(h.housePrice) >= Number(minPrice));
        }
        if (maxPrice && !isNaN(Number(maxPrice))) {
            filteredHomes = filteredHomes.filter(h => Number(h.housePrice) <= Number(maxPrice));
        }

        // 5b. Instant Book & Verified Host filtering
        if (instantBook === 'true') {
            filteredHomes = filteredHomes.filter(h => h.instantBook === true);
        }
        if (verifiedHost === 'true') {
            filteredHomes = filteredHomes.filter(h =>
                h.host && (h.host.identityVerificationStatus === 'verified' || h.host.hostStatus === 'approved')
            );
        }

        // City coordinates map for accurate pins on Leaflet
        const cityCoords = {
            'delhi': { lat: 28.6139, lng: 77.2090 },
            'new delhi': { lat: 28.6139, lng: 77.2090 },
            'gurugram': { lat: 28.4595, lng: 77.0266 },
            'noida': { lat: 28.5355, lng: 77.3910 },
            'manali': { lat: 32.2432, lng: 77.1892 },
            'solang valley': { lat: 32.3166, lng: 77.1578 },
            'nasogi': { lat: 32.2396, lng: 77.1750 },
            'agra': { lat: 27.1767, lng: 78.0081 },
            'jaipur': { lat: 26.9124, lng: 75.7873 },
            'phagwara': { lat: 31.2240, lng: 75.7708 },
            'khajurla': { lat: 31.2584, lng: 75.7042 },
            'goa': { lat: 15.4909, lng: 73.8278 },
            'chandigarh': { lat: 30.7333, lng: 76.7794 },
            'mumbai': { lat: 19.0760, lng: 72.8777 },
            'bengaluru': { lat: 12.9716, lng: 77.5946 }
        };

        let mapCenter = { lat: 28.6139, lng: 77.2090, zoom: 12 };
        if (destination && destination.trim()) {
            const destLower = destination.trim().toLowerCase();
            for (const [cName, cCoord] of Object.entries(cityCoords)) {
                if (destLower.includes(cName) || cName.includes(destLower)) {
                    mapCenter = { lat: cCoord.lat, lng: cCoord.lng, zoom: 12 };
                    break;
                }
            }
        } else if (filteredHomes.length > 0 && filteredHomes[0].latitude && filteredHomes[0].longitude) {
            mapCenter = { lat: Number(filteredHomes[0].latitude), lng: Number(filteredHomes[0].longitude), zoom: 12 };
        }

        const allSearchKeys = filteredHomes.flatMap((h) => [String(h.id || ""), String(h._id || "")]).filter(Boolean);
        const searchStatsMap = await ReviewStore.getStatsForProperties(allSearchKeys);

        // Coordinates jitter for pins + attach review metrics
        filteredHomes = filteredHomes.map((h, idx) => {
            let lat = Number(h.latitude);
            let lng = Number(h.longitude);
            if (!lat || !lng || isNaN(lat) || isNaN(lng)) {
                const c = (h.city || '').toLowerCase();
                if (cityCoords[c]) {
                    lat = cityCoords[c].lat;
                    lng = cityCoords[c].lng;
                } else {
                    lat = mapCenter.lat;
                    lng = mapCenter.lng;
                }
                const offsetLat = ((idx % 4) - 1.5) * 0.02;
                const offsetLng = (((idx * 2) % 4) - 1.5) * 0.025;
                lat += offsetLat;
                lng += offsetLng;
            }

            const st = searchStatsMap.get(String(h.id)) || searchStatsMap.get(String(h._id)) || { reviewCount: 0, avgRating: 0 };
            return {
                ...h,
                mapLat: lat,
                mapLng: lng,
                reviewCount: st.reviewCount,
                avgRating: st.avgRating,
            };
        });

        // 6. Minimum rating filter
        if (minRating && !isNaN(Number(minRating)) && Number(minRating) > 0) {
            const threshold = Number(minRating);
            filteredHomes = filteredHomes.filter((h) => Number(h.avgRating || 0) >= threshold);
        }

        // 7. Sorting
        if (sort === 'price_asc') {
            filteredHomes.sort((a, b) => Number(a.housePrice || 0) - Number(b.housePrice || 0));
        } else if (sort === 'price_desc') {
            filteredHomes.sort((a, b) => Number(b.housePrice || 0) - Number(a.housePrice || 0));
        } else if (sort === 'rating_desc') {
            filteredHomes.sort((a, b) => (Number(b.avgRating || 0) - Number(a.avgRating || 0)) || (Number(b.reviewCount || 0) - Number(a.reviewCount || 0)));
        } else if (sort === 'newest') {
            filteredHomes.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        }

        const displayDestination = destination && destination.trim() ? destination.trim() : 'India';

        res.render("store/searchHomes.ejs", {
            registeredHome: filteredHomes,
            allHomes: registeredHome,
            totalCount: filteredHomes.length,
            displayDestination: displayDestination,
            searchQuery: {
                destination: destination || '',
                dates: dates || '',
                checkin: checkin || '',
                checkout: checkout || '',
                guests: guests || '',
                category: category || 'all',
                amenity: amenity || '',
                amenities: requestedAmenities.join(','),
                propertyType: propertyType || '',
                minPrice: minPrice || '',
                maxPrice: maxPrice || '',
                minRating: minRating || '',
                instantBook: instantBook || '',
                verifiedHost: verifiedHost || '',
                sort: sort || 'recommended',
            },
            mapCenter: mapCenter,
            currentPage: 'search',
            isSearchResultsPage: true,
            user: req.user
        });
    });
};


export const getBookings = async (req , res)=>{
    try {
        // Strict per-user isolation: Only the logged-in user's own bookings are queried!
        if (!req.user) {
            return res.redirect("/auth/login?returnUrl=/bookings");
        }
        const bookings = await Booking.find({ guest: req.user._id }).sort({ createdAt: -1 }).lean();
        res.render("store/09_bookings.ejs", {
            bookings: bookings,
            user: req.user,
            isBookedNotice: req.query.booked === "true",
            isCancelledNotice: req.query.cancelled === "true",
            currentPage: "bookings"
        });
    } catch (err) {
        console.error("Error fetching bookings:", err);
        res.render("store/09_bookings.ejs", {
            bookings: [],
            user: req.user,
            isBookedNotice: false,
            isCancelledNotice: false,
            currentPage: "bookings"
        });
    }
};

export const getBookingVoucher = async (req, res) => {
    try {
        if (!req.user) {
            return res.redirect(`/auth/login?returnUrl=/bookings/${req.params.id}/voucher`);
        }
        const booking = await Booking.findById(req.params.id).populate("guest").lean();
        if (!booking) {
            return res.status(404).redirect("/bookings");
        }

        // Strict authorization: only guest who booked or admin can view voucher
        const guestIdStr = booking.guest ? String(booking.guest._id || booking.guest) : "";
        if (guestIdStr !== String(req.user._id) && req.user.role !== "admin") {
            return res.status(403).send("Unauthorized to view this booking voucher");
        }

        const refCode = `STAY-${booking._id.toString().slice(-8).toUpperCase()}`;
        const qrContent = JSON.stringify({
            bookingId: String(booking._id),
            voucher: refCode,
            guest: req.user.name,
            property: booking.propertyTitle,
            checkIn: booking.checkIn,
            checkOut: booking.checkOut,
            status: booking.status
        });

        const qrCodeDataUrl = await QRCode.toDataURL(qrContent, {
            color: {
                dark: "#143528",
                light: "#FFFFFF"
            },
            width: 180,
            margin: 1
        });

        res.render("store/bookingVoucher.ejs", {
            booking: booking,
            referenceCode: refCode,
            qrCodeDataUrl: qrCodeDataUrl,
            user: req.user,
            currentPage: "bookings"
        });
    } catch (e) {
        console.error("Error generating booking voucher:", e);
        res.redirect("/bookings");
    }
};

function toIsoDateStr(d) {
    const dt = new Date(d);
    if (isNaN(dt.getTime())) return null;
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, "0");
    const day = String(dt.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
}

async function getPropertyBookedRanges(home) {
    if (!home) return [];
    try {
        const keys = [String(home._id || ""), String(home.id || "")].filter(Boolean);
        const bookings = await Booking.find({
            property: { $in: keys },
            status: { $ne: "cancelled" },
        })
            .select("checkIn checkOut status")
            .lean();
        return bookings.map((b) => ({
            checkIn: toIsoDateStr(b.checkIn),
            checkOut: toIsoDateStr(b.checkOut),
            status: b.status,
        })).filter((b) => b.checkIn && b.checkOut);
    } catch (err) {
        console.error("[StoreController] getPropertyBookedRanges error:", err.message);
        return [];
    }
}

function validateBookingDates(checkInRaw, checkOutRaw) {
    const checkInIso = toIsoDateStr(checkInRaw);
    const checkOutIso = toIsoDateStr(checkOutRaw);
    if (!checkInIso || !checkOutIso) {
        return { valid: false, message: "Valid check-in and check-out dates are required." };
    }
    const todayIso = toIsoDateStr(new Date());
    if (checkInIso < todayIso) {
        return { valid: false, message: "Check-in date cannot be in the past." };
    }
    if (checkOutIso <= checkInIso) {
        return { valid: false, message: "Check-out date must be after check-in date." };
    }
    return { valid: true, checkInIso, checkOutIso };
}

function evaluateStayAvailabilityAndPricing(home, checkInStr, checkOutStr, bookedRanges = []) {
    const start = new Date(`${checkInStr}T00:00:00`);
    const end = new Date(`${checkOutStr}T00:00:00`);
    const basePrice = Math.max(100, Number(String(home?.housePrice ?? 2321).replace(/[^0-9.]/g, "")) || 2321);
    const weekendAdj = Number(home?.weekendAdjustment ?? 6);
    const computedWk = Math.round(basePrice * (1 + weekendAdj / 100));
    const rawWk = Number(home?.weekendPrice);
    const weekendPrice = (!rawWk || (rawWk === 2460 && basePrice !== 2321)) ? computedWk : rawWk;
    const blockedSet = new Set(Array.isArray(home?.blockedDates) ? home.blockedDates : []);
    const customPrices = home?.customPrices || {};

    if (isNaN(start.getTime()) || isNaN(end.getTime()) || end <= start) {
        return { nights: 1, subtotal: basePrice, avgPricePerNight: basePrice, isUnavailable: false };
    }

    const nights = Math.max(1, Math.round((end - start) / 86400000));
    let subtotal = 0;
    let isUnavailable = false;

    for (let i = 0; i < nights; i++) {
        const cur = new Date(start.getTime() + i * 86400000);
        const iso = toIsoDateStr(cur);
        const dow = cur.getDay();

        if (blockedSet.has(iso)) {
            isUnavailable = true;
        }
        if ((bookedRanges || []).some((b) => b.checkIn && b.checkOut && iso >= b.checkIn && iso < b.checkOut)) {
            isUnavailable = true;
        }

        if (customPrices && customPrices[iso] !== undefined && customPrices[iso] !== null) {
            subtotal += Number(customPrices[iso]);
        } else if (dow === 5 || dow === 6) {
            subtotal += weekendPrice;
        } else {
            subtotal += basePrice;
        }
    }

    return {
        nights,
        subtotal: Math.round(subtotal),
        avgPricePerNight: Math.round(subtotal / nights),
        isUnavailable,
    };
}

export const getCheckout = async (req, res) => {
    if (!req.user) {
        const returnUrl = encodeURIComponent(req.originalUrl || "/");
        return res.redirect(`/auth/login?returnUrl=${returnUrl}`);
    }
    const homeId = req.params.id;
    const { checkIn, checkOut, guests } = req.query;

    const home = await resolvePublicHomeById(homeId, req.user, false);
    if (!home) {
        return res.redirect("/");
    }

    const now = new Date();
    const tmr = new Date(now.getTime() + 86400000);
    const validCheckIn = (checkIn && /^\d{4}-\d{2}-\d{2}$/.test(checkIn)) ? checkIn : toIsoDateStr(now);
    const validCheckOut = (checkOut && /^\d{4}-\d{2}-\d{2}$/.test(checkOut)) ? checkOut : toIsoDateStr(tmr);
    const validGuests = Number(guests) || 1;

    const bookedRanges = await getPropertyBookedRanges(home);
    const pricing = evaluateStayAvailabilityAndPricing(home, validCheckIn, validCheckOut, bookedRanges);

    if (pricing.isUnavailable) {
        return res.redirect(`/homes/${home.id}?unavailable=true#availability-calendar`);
    }

    const checkoutReviews = await ReviewStore.getReviewsByPropertyId([home.id, home._id]);
    const checkoutScores = ReviewStore.calculateCategoryScores(checkoutReviews);

    res.render("store/checkout.ejs", {
        home,
        checkIn: validCheckIn,
        checkOut: validCheckOut,
        guests: validGuests,
        nights: pricing.nights,
        customSubtotal: pricing.subtotal,
        customAvgPricePerNight: pricing.avgPricePerNight,
        reviewStats: {
            reviewCount: checkoutReviews.length,
            avgRating: checkoutReviews.length > 0 ? checkoutScores.overall : 0,
        },
        user: req.user,
        currentPage: "checkout",
        razorpayKeyId: String(process.env.RAZORPAY_KEY_ID || "").trim(),
    });
};

export const postCreateRazorpayOrder = async (req, res) => {
    try {
        if (!req.user) {
            return res.status(401).json({ success: false, message: "Authentication required" });
        }

        const { homeId, totalAmount, checkIn, checkOut, guests, totalNights, pricePerNight } = req.body;
        if (!homeId) {
            return res.status(400).json({ success: false, message: "Property ID is required" });
        }

        const home = await resolvePublicHomeById(homeId, req.user, false);
        if (!home) {
            return res.status(404).json({ success: false, message: "Listing unavailable." });
        }

        if (checkIn && checkOut) {
            const dateCheck = validateBookingDates(checkIn, checkOut);
            if (!dateCheck.valid) {
                return res.status(400).json({ success: false, message: dateCheck.message });
            }
            const bookedRanges = await getPropertyBookedRanges(home);
            const availCheck = evaluateStayAvailabilityAndPricing(home, dateCheck.checkInIso, dateCheck.checkOutIso, bookedRanges);
            if (availCheck.isUnavailable) {
                return res.status(409).json({
                    success: false,
                    message: "Selected dates are already booked or blocked by the host.",
                });
            }
        }

        const parsedAmount = Math.round(Number(totalAmount));
        if (!parsedAmount || parsedAmount <= 0) {
            return res.status(400).json({ success: false, message: "Invalid booking amount" });
        }

        const couponCheck = await resolveAndComputeCoupon(req.body?.couponCode, parsedAmount);
        const payableAmount = couponCheck.valid ? couponCheck.finalAmount : parsedAmount;
        const amountInPaise = payableAmount * 100;
        const receiptId = `rcpt_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

        const razorpayClient = getRazorpayClient();
        if (!razorpayClient) {
            return res.status(503).json({ success: false, message: "Online payment gateway is not configured." });
        }

        const order = await razorpayClient.orders.create({
            amount: amountInPaise,
            currency: "INR",
            receipt: receiptId,
            notes: {
                homeId: String(homeId),
                guestId: String(req.user._id),
                checkIn: String(checkIn || ""),
                checkOut: String(checkOut || ""),
                guests: String(guests || "1"),
            },
        });

        res.json({
            success: true,
            orderId: order.id,
            amount: order.amount,
            currency: order.currency,
            keyId: String(process.env.RAZORPAY_KEY_ID || "").trim(),
            receipt: receiptId,
            user: {
                name: req.user.name,
                email: req.user.email,
                phone: req.user.phone || "",
            },
        });
    } catch (err) {
        console.error("Razorpay order creation error:", err);
        res.status(500).json({ success: false, message: "Failed to initiate payment gateway", error: err.message });
    }
};

export const postVerifyRazorpayPayment = async (req, res) => {
    try {
        if (!req.user) {
            return res.status(401).json({ success: false, message: "Authentication required" });
        }

        const {
            homeId,
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature,
            checkIn,
            checkOut,
            guests,
            totalNights,
            pricePerNight,
            totalAmount,
            paymentMethod,
            specialRequests,
            guestPhone,
            couponCode,
        } = req.body;

        if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
            return res.status(400).json({ success: false, message: "Missing payment verification parameters" });
        }

        // Verify HMAC SHA256 signature
        const secret = String(process.env.RAZORPAY_KEY_SECRET || "").trim();
        if (!secret) {
            return res.status(503).json({ success: false, message: "Online payment verification is not configured." });
        }
        const hmac = crypto.createHmac("sha256", secret);
        hmac.update(`${razorpay_order_id}|${razorpay_payment_id}`);
        const generatedSignature = hmac.digest("hex");

        if (generatedSignature !== razorpay_signature) {
            console.error("Signature verification mismatch!");
            return res.status(400).json({ success: false, message: "Payment verification failed. Invalid signature." });
        }

        // Find published home and create booking record
        const home = await resolvePublicHomeById(homeId, req.user, false);
        if (!home) {
            return res.status(404).json({ success: false, message: "Property is unavailable or not published." });
        }

        const dateCheck = validateBookingDates(checkIn, checkOut);
        if (!dateCheck.valid) {
            return res.status(400).json({ success: false, message: dateCheck.message });
        }

        // Idempotency: prevent duplicate bookings for the same Razorpay order/payment
        const existingPaidBooking = await Booking.findOne({
            $or: [{ razorpayOrderId: razorpay_order_id }, { razorpayPaymentId: razorpay_payment_id }],
        }).lean();
        if (existingPaidBooking) {
            return res.json({
                success: true,
                duplicate: true,
                bookingId: String(existingPaidBooking._id),
                redirectUrl: "/bookings?booked=true",
            });
        }

        const bookedRanges = await getPropertyBookedRanges(home);
        const availCheck = evaluateStayAvailabilityAndPricing(home, dateCheck.checkInIso, dateCheck.checkOutIso, bookedRanges);
        if (availCheck.isUnavailable) {
            return res.status(409).json({
                success: false,
                message: "Selected dates were just booked or are unavailable.",
            });
        }
        try {
                const guestUser = req.user;
                let hostUserId = null;
                if (home.hostId && mongoose.Types.ObjectId.isValid(home.hostId)) {
                    hostUserId = home.hostId;
                } else {
                    const fallbackHost = await User.findOne({ role: "host" });
                    if (fallbackHost) hostUserId = fallbackHost._id;
                }

                const baseSubtotalAndFee = Math.round(
                    (Number(pricePerNight) || Number(home.housePrice) || 2620) * (Number(totalNights) || 1) + 450
                );
                const rawPayAmount = Number(totalAmount) || baseSubtotalAndFee;
                const couponResult = await resolveAndComputeCoupon(couponCode, baseSubtotalAndFee);
                const finalBookingAmount = couponResult.valid ? couponResult.finalAmount : rawPayAmount;

                const newBooking = new Booking({
                    property: String(home.id),
                    guest: guestUser._id,
                    host: hostUserId,
                    checkIn: new Date(checkIn || Date.now()),
                    checkOut: new Date(checkOut || (Date.now() + 86400000)),
                    guests: Number(guests) || 1,
                    totalNights: Number(totalNights) || 1,
                    pricePerNight: Number(pricePerNight) || Number(home.housePrice) || 2620,
                    serviceFee: 450,
                    couponCode: couponResult.valid ? couponResult.code : null,
                    discountAmount: couponResult.valid ? couponResult.discountAmount : 0,
                    totalAmount: finalBookingAmount,
                    status: "confirmed",
                    paymentMethod: paymentMethod || "razorpay",
                    paymentStatus: "paid",
                    razorpayOrderId: razorpay_order_id,
                    razorpayPaymentId: razorpay_payment_id,
                    razorpaySignature: razorpay_signature,
                    specialRequests: specialRequests || "",
                    propertyTitle: home.houseName,
                    propertyCity: home.city || home.houseAddress || "India",
                    propertyPhoto: home.housePhoto || (home.photos && home.photos[0]) || "",
                });

                await newBooking.save();
                if (couponResult.valid) {
                    Coupon.updateOne({ code: couponResult.code }, { $inc: { usedCount: 1 } }).catch(() => {});
                }

                const effectiveGuestPhone = await persistUserPhoneIfProvided(guestUser, guestPhone);
                await dispatchBookingEmails({
                    guestUser,
                    guestPhone: effectiveGuestPhone,
                    hostId: hostUserId,
                    booking: newBooking,
                });

                // Send automatic confirmation message to host in Conversation
                if (hostUserId) {
                    try {
                        const conv = await findOrCreateListingConversation({
                            guestId: guestUser._id,
                            listingType: "property",
                            listingIdOrLegacyId: String(home.id),
                            bookingId: newBooking._id,
                            fallbackContext: {
                                listingId: mongoose.Types.ObjectId.isValid(home._id) ? home._id : null,
                                listingType: "property",
                                legacyListingId: String(home.id),
                                listingTitle: home.houseName || "StayNest Accommodation",
                                listingThumbnail: home.housePhoto || (home.photos && home.photos[0]) || "",
                                hostId: hostUserId,
                            },
                        });
                        if (conv) {
                            const confirmText = `Payment of ₹${newBooking.totalAmount.toLocaleString("en-IN")} received via Razorpay (${razorpay_payment_id}). Reservation Confirmed for ${new Date(checkIn).toLocaleDateString()} to ${new Date(checkOut).toLocaleDateString()} (${totalNights} nights, ${guests} guests).`;
                            await appendMessageToConversation({
                                conversation: conv,
                                senderUser: guestUser,
                                senderRole: "guest",
                                text: confirmText,
                            });
                        }
                    } catch (convErr) {
                        console.error("Error creating conversation message for booking:", convErr);
                    }
                }

                return res.json({
                    success: true,
                    bookingId: newBooking._id,
                    paymentId: razorpay_payment_id,
                    redirectUrl: "/bookings?booked=true",
                });
            } catch (saveErr) {
                console.error("Error saving verified booking:", saveErr);
                return res.status(500).json({ success: false, message: "Error completing booking record." });
            }
    } catch (err) {
        console.error("Payment verification route error:", err);
        res.status(500).json({ success: false, message: "Server error verifying payment", error: err.message });
    }
};

export const postCreateBooking = async (req, res) => {
    if (!req.user) {
        const returnUrl = encodeURIComponent(req.originalUrl || "/");
        return res.redirect(`/auth/login?returnUrl=${returnUrl}`);
    }
    const homeId = req.params.id;
    const {
        checkIn,
        checkOut,
        guests,
        totalNights,
        pricePerNight,
        totalAmount,
        paymentMethod,
        specialRequests,
        guestPhone,
        couponCode,
    } = req.body;

    const home = await resolvePublicHomeById(homeId, req.user, false);
    if (!home) {
        return res.redirect("/");
    }

    try {
            const dateCheck = validateBookingDates(checkIn, checkOut);
            if (!dateCheck.valid) {
                return res.redirect(`/homes/${home.id}?invalidDates=true#availability-calendar`);
            }
            const bookedRanges = await getPropertyBookedRanges(home);
            const pricing = evaluateStayAvailabilityAndPricing(home, dateCheck.checkInIso, dateCheck.checkOutIso, bookedRanges);

            if (pricing.isUnavailable) {
                return res.redirect(`/homes/${home.id}?unavailable=true#availability-calendar`);
            }

            const guestUser = req.user;
            let hostUserId = null;
            if (home.hostId && mongoose.Types.ObjectId.isValid(home.hostId)) {
                hostUserId = home.hostId;
            } else {
                const fallbackHost = await User.findOne({ role: "host" });
                if (fallbackHost) hostUserId = fallbackHost._id;
            }

            const isPayOnArrival = paymentMethod === "pay_on_arrival";
            const preDiscountTotal = pricing.subtotal + 450;
            const couponRes = await resolveAndComputeCoupon(couponCode, preDiscountTotal);
            const finalAmount = couponRes.valid ? couponRes.finalAmount : (Number(totalAmount) || preDiscountTotal);

            const newBooking = new Booking({
                property: String(home.id),
                guest: guestUser._id, // Strict per-user isolation
                host: hostUserId,
                checkIn: new Date(checkIn || Date.now()),
                checkOut: new Date(checkOut || (Date.now() + 86400000)),
                guests: Number(guests) || 1,
                totalNights: pricing.nights || Number(totalNights) || 1,
                pricePerNight: pricing.avgPricePerNight || Number(pricePerNight) || Number(home.housePrice) || 2620,
                serviceFee: 450,
                couponCode: couponRes.valid ? couponRes.code : null,
                discountAmount: couponRes.valid ? couponRes.discountAmount : 0,
                totalAmount: finalAmount,
                status: "confirmed",
                paymentMethod: paymentMethod || "pay_on_arrival",
                paymentStatus: isPayOnArrival ? "pending" : "paid",
                specialRequests: specialRequests || "",
                propertyTitle: home.houseName,
                propertyCity: home.city || home.houseAddress || "India",
                propertyPhoto: home.housePhoto || (home.photos && home.photos[0]) || "",
            });

            await newBooking.save();
            if (couponRes.valid) {
                Coupon.updateOne({ code: couponRes.code }, { $inc: { usedCount: 1 } }).catch(() => {});
            }

            const effectiveGuestPhone = await persistUserPhoneIfProvided(guestUser, guestPhone);
            await dispatchBookingEmails({
                guestUser,
                guestPhone: effectiveGuestPhone,
                hostId: hostUserId,
                booking: newBooking,
            });

            // Automatic confirmation message to host in Conversation
            if (hostUserId) {
                try {
                    const conv = await findOrCreateListingConversation({
                        guestId: guestUser._id,
                        listingType: "property",
                        listingIdOrLegacyId: String(home.id),
                        bookingId: newBooking._id,
                        fallbackContext: {
                            listingId: mongoose.Types.ObjectId.isValid(home._id) ? home._id : null,
                            listingType: "property",
                            legacyListingId: String(home.id),
                            listingTitle: home.houseName || "StayNest Accommodation",
                            listingThumbnail: home.housePhoto || (home.photos && home.photos[0]) || "",
                            hostId: hostUserId,
                        },
                    });
                    if (conv) {
                        const nightWord = Number(totalNights) === 1 ? "night" : "nights";
                        const guestWord = Number(guests) === 1 ? "guest" : "guests";
                        const payLabel = paymentMethod ? paymentMethod.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "Pay on Arrival";
                        const confirmText = `Booking Confirmed! Dates: ${new Date(checkIn).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} to ${new Date(checkOut).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} (${totalNights} ${nightWord}, ${guests} ${guestWord}) • Payment: ${payLabel}.`;
                        await appendMessageToConversation({
                            conversation: conv,
                            senderUser: guestUser,
                            senderRole: "guest",
                            text: confirmText,
                        });
                    }
                } catch (convErr) {
                    console.error("Error creating conversation message for booking:", convErr);
                }
            }

            res.redirect("/bookings?booked=true");
        } catch (err) {
            console.error("Error creating booking:", err);
            res.redirect(`/homes/${homeId}`);
        }
};

export const postCancelBooking = async (req, res) => {
    if (!req.user) {
        return res.redirect("/auth/login?returnUrl=/bookings");
    }
    const bookingId = req.params.id;
    try {
        // Strict ownership: user can ONLY cancel their own booking!
        const booking = await Booking.findOne({ _id: bookingId, guest: req.user._id });
        if (!booking) {
            return res.redirect("/bookings");
        }
        booking.status = "cancelled";
        booking.cancelledBy = "guest";
        booking.cancelledAt = new Date();
        booking.cancellationReason = booking.cancellationReason || "Cancelled by guest";
        if (booking.paymentStatus === "paid") {
            booking.paymentStatus = "refunded";
        }
        await booking.save();

        const guestPhone = String(req.user.phone || req.user.customerProfile?.phone || "").trim();
        let hostDoc = null;
        if (booking.host && mongoose.Types.ObjectId.isValid(String(booking.host))) {
            hostDoc = await User.findById(booking.host).select("name email").lean().catch(() => null);
        }

        const cancelMailPayload = {
            cancelledBy: "guest",
            guestName: req.user.name || "Valued Guest",
            hostName: hostDoc?.name || "StayNest Host",
            propertyTitle: booking.propertyTitle || "StayNest Accommodation",
            propertyCity: booking.propertyCity || "",
            checkIn: booking.checkIn,
            checkOut: booking.checkOut,
            guests: booking.guests || 1,
            totalAmount: booking.totalAmount,
            paymentMethod: booking.paymentMethod || "",
            refunded: booking.paymentStatus === "refunded",
            reason: booking.cancellationReason,
            bookingId: String(booking._id),
            guestPhone,
        };

        if (req.user.email) {
            sendBookingCancellationEmail({
                ...cancelMailPayload,
                toEmail: req.user.email,
                recipientRole: "guest",
            }).catch(() => {});
        }
        if (hostDoc?.email) {
            sendBookingCancellationEmail({
                ...cancelMailPayload,
                toEmail: hostDoc.email,
                recipientRole: "host",
            }).catch(() => {});
        }

        if (booking.host) {
            try {
                const lType = booking.listingType || "property";
                const conv = await findOrCreateListingConversation({
                    guestId: req.user._id,
                    listingType: lType,
                    listingIdOrLegacyId: String(booking.property),
                    bookingId: booking._id,
                    fallbackContext: {
                        listingId: mongoose.Types.ObjectId.isValid(String(booking.property)) ? booking.property : null,
                        listingType: lType,
                        legacyListingId: String(booking.property),
                        listingTitle: booking.propertyTitle || "StayNest Listing",
                        listingThumbnail: booking.propertyPhoto || "",
                        hostId: booking.host,
                    },
                });
                if (conv) {
                    await appendMessageToConversation({
                        conversation: conv,
                        senderUser: req.user,
                        senderRole: "guest",
                        text: `Reservation #STAY-${String(booking._id).slice(-8).toUpperCase()} for ${booking.propertyTitle} was cancelled by the guest.`,
                    });
                }
            } catch (convErr) {
                console.error("[StoreController] Guest cancel conversation note failed:", convErr.message);
            }
        }

        if (booking.host) {
            try {
                await Notification.create({
                    recipient: booking.host,
                    recipientRole: "host",
                    type: "BOOKING_CANCELLED",
                    title: "Booking cancelled by guest",
                    message: `${req.user.name || "A guest"} cancelled reservation #STAY-${String(booking._id).slice(-8).toUpperCase()} for ${booking.propertyTitle}.`,
                    link: "/host/bookings",
                    meta: { bookingId: String(booking._id) },
                });
            } catch {}
        }

        res.redirect("/bookings?cancelled=true");
    } catch (err) {
        console.error("Error cancelling booking:", err);
        res.redirect("/bookings");
    }
};

export const getFavroutelist = async (req, res) => {
    try {
        if (!req.user) {
            const returnUrl = encodeURIComponent(req.originalUrl || "/favourite-list");
            return res.redirect(`/auth/login?returnUrl=${returnUrl}`);
        }

        // Get fresh user record with savedProperties from Atlas
        const user = await User.findById(req.user._id).lean();
        const savedIds = (user?.savedProperties || user?.customerProfile?.savedProperties || []).map(String);
        const savedObjIds = savedIds.filter((id) => mongoose.Types.ObjectId.isValid(id));

        loadPublicHomes(async (registeredHome = []) => {
            const homeFavs = registeredHome
                .filter((home) => savedIds.includes(String(home.id)) || savedIds.includes(String(home._id)))
                .map((home) => ({
                    ...home,
                    detailUrl: `/homes/${home.id}`,
                    priceSuffix: "/ night",
                    listingBadge: "Stay",
                }));

            let typedFavs = [];
            if (savedObjIds.length > 0 && mongoose.connection.readyState === 1) {
                const [exps, svcs] = await Promise.all([
                    Experience.find({ _id: { $in: savedObjIds } }).lean(),
                    Service.find({ _id: { $in: savedObjIds } }).lean(),
                ]);
                typedFavs = [
                    ...(exps || []).map((e) => ({
                        id: String(e._id),
                        houseName: e.title || e.category || "StayNest Experience",
                        housePhoto: (e.photos && e.photos[0]) || "https://images.unsplash.com/photo-1513519245088-0e12902e5a38?w=600&auto=format&fit=crop&q=80",
                        houseAddress: e.location?.address || [e.location?.city, e.location?.state].filter(Boolean).join(", ") || "India",
                        housePrice: Number(e.pricePerGuest || 999),
                        detailUrl: `/experiences/${e._id}`,
                        priceSuffix: "/ guest",
                        listingBadge: "Experience",
                    })),
                    ...(svcs || []).map((s) => ({
                        id: String(s._id),
                        houseName: s.title || s.category || "StayNest Service",
                        housePhoto: (s.photos && s.photos[0]) || "https://images.unsplash.com/photo-1540555700478-4be289fbecef?w=600&auto=format&fit=crop&q=80",
                        houseAddress: s.location?.address || [s.location?.city, s.location?.state].filter(Boolean).join(", ") || "India",
                        housePrice: Number(s.price || 999),
                        detailUrl: `/services/${s._id}`,
                        priceSuffix: "/ session",
                        listingBadge: "Service",
                    })),
                ];
            }

            res.render("store/07_favourite-list", {
                favWithDetails: [...homeFavs, ...typedFavs],
                pageTitle: "Your Favourites",
                path: "/favourites",
                currentPage: "favourites",
                user: req.user,
            });
        });
    } catch (err) {
        console.error("Error fetching user favourites:", err);
        res.redirect("/");
    }
};

export const getIndex =  (req , res)=>{
    res.render("store/05_index.ejs");
}

export const getHomeDetails = async (req , res)=>{
    const homeid = req.params.id ;
    console.log("At home details page" , homeid) ;
    const home = await resolvePublicHomeById(homeid, req.user, true);
    if(!home){
        console.log("Home not found or unavailable:", homeid) ;
        res.status(404).render("01_404.ejs", { message: "This listing is currently unavailable." }) ;
        return ;
    }
        let hostUser = null;
        if (home.hostId && mongoose.Types.ObjectId.isValid(home.hostId)) {
            try {
                hostUser = await User.findById(home.hostId).select("name email phone profilePhoto isApproved createdAt").lean();
            } catch (err) {
                console.error("Error fetching host user:", err);
            }
        }
        if (!hostUser) {
            try {
                hostUser = await User.findOne({ role: "host" }).select("name email phone profilePhoto isApproved createdAt").lean();
            } catch (e) {}
        }

        let initialConversation = null;
        if (req.user && hostUser) {
            try {
                const ctx = await resolveListingContext("property", String(home.id));
                const legacyKeys = [String(home.id), ctx?.legacyListingId, ctx?.listingId ? String(ctx.listingId) : null].filter(Boolean);
                const orClauses = [];
                if (ctx?.listingId) {
                    orClauses.push({ listingType: "property", listingId: ctx.listingId });
                }
                if (legacyKeys.length) {
                    orClauses.push({
                        property: { $in: legacyKeys },
                        $or: [{ listingType: "property" }, { listingType: { $exists: false } }, { listingType: null }],
                    });
                }
                if (orClauses.length) {
                    initialConversation = await Conversation.findOne({
                        guest: req.user._id,
                        $or: orClauses,
                    }).lean();
                }
            } catch (err) {
                console.error("Error fetching initial conversation:", err);
            }
        }

        // Check if current logged-in user has booked this stay (Verified Guest check)
        let userHasBooked = false;
        if (req.user) {
            try {
                const booking = await Booking.findOne({
                    guest: req.user._id,
                    property: String(home.id),
                    status: { $in: ["confirmed", "completed"] }
                }).lean();
                userHasBooked = Boolean(booking);
            } catch (err) {
                console.error("Error checking user booking:", err);
            }
        }

        // Fetch real registered-user reviews for guest display
        let propertyReviews = [];
        try {
            propertyReviews = await ReviewStore.getReviewsByPropertyId([home.id, home._id]);
        } catch (revErr) {
            console.error("Error loading reviews:", revErr);
        }

        const categoryScores = ReviewStore.calculateCategoryScores(propertyReviews);
        const avgRating = propertyReviews.length > 0 ? categoryScores.overall : 0;
        const bookedRanges = await getPropertyBookedRanges(home);

        res.render("store/06_home-details", { 
            home: home, 
            hostUser: hostUser,
            conversation: initialConversation,
            bookedRanges: bookedRanges,
            unavailableError: req.query.unavailable === "true",
            reviews: propertyReviews,
            averageRating: avgRating,
            categoryScores: categoryScores,
            totalReviews: propertyReviews.length,
            user: req.user,
            userHasBooked: userHasBooked,
            reviewSuccess: req.query.reviewed === "true",
            reviewDeleted: req.query.deleted === "true",
            currentPage: "home-details"
        }) ;
} 

async function handleSaveListingReview({ req, res, listingType, listingId, redirectBase }) {
    if (!req.user) {
        return res.redirect(`/auth/login?returnUrl=${encodeURIComponent(`${redirectBase}#reviews`)}`);
    }
    const { rating, cleanliness, accuracy, checkIn, communication, location, value, comment, tag } = req.body || {};
    if (!comment || !String(comment).trim()) {
        return res.redirect(`${redirectBase}#reviews`);
    }

    let isVerifiedStay = false;
    try {
        const booking = await Booking.findOne({
            guest: req.user._id,
            property: String(listingId),
            status: { $in: ["confirmed", "completed"] },
        }).lean();
        isVerifiedStay = Boolean(booking);
    } catch {}

    const memberYears = req.user.createdAt ? Math.max(0, new Date().getFullYear() - new Date(req.user.createdAt).getFullYear()) : 0;
    const reviewerTenure = memberYears >= 1 ? `${memberYears} year${memberYears > 1 ? "s" : ""} on StayNest` : "New to StayNest";

    try {
        await ReviewStore.addReview({
            propertyId: String(listingId),
            listingType,
            guestId: req.user._id,
            guestName: req.user.name || "Guest",
            guestAvatar: req.user.profilePhoto || "",
            guestTenure: reviewerTenure,
            isVerifiedStay,
            rating: Number(rating) || 5,
            cleanliness: Number(cleanliness) || Number(rating) || 5,
            accuracy: Number(accuracy) || Number(rating) || 5,
            checkIn: Number(checkIn) || Number(rating) || 5,
            communication: Number(communication) || Number(rating) || 5,
            location: Number(location) || Number(rating) || 5,
            value: Number(value) || Number(rating) || 5,
            comment: String(comment).trim().slice(0, 1500),
            tag: tag || (listingType === "property" ? "Hospitality" : "Great Host"),
        });
    } catch (err) {
        console.error("Error adding review:", err.message);
    }

    return res.redirect(`${redirectBase}?reviewed=true#reviews`);
}

export const postAddReview = async (req, res) =>
    handleSaveListingReview({
        req,
        res,
        listingType: "property",
        listingId: req.params.id,
        redirectBase: `/homes/${req.params.id}`,
    });

export const postDeleteReview = async (req, res) => {
    const homeId = req.params.id;
    const reviewId = req.params.reviewId;
    if (!req.user) {
        return res.redirect(`/homes/${homeId}#reviews`);
    }
    try {
        await ReviewStore.deleteReview(reviewId, req.user._id);
    } catch (err) {
        console.error("Error deleting review:", err);
    }
    return res.redirect(`/homes/${homeId}?deleted=true#reviews`);
};

export const postAddListingReview = async (req, res) => {
    const type = ["experience", "service"].includes(String(req.params.type).toLowerCase())
        ? String(req.params.type).toLowerCase()
        : "experience";
    const id = req.params.id;
    const redirectBase = `/${type === "experience" ? "experiences" : "services"}/${id}`;
    return handleSaveListingReview({ req, res, listingType: type, listingId: id, redirectBase });
};

export const postDeleteListingReview = async (req, res) => {
    const type = ["experience", "service"].includes(String(req.params.type).toLowerCase())
        ? String(req.params.type).toLowerCase()
        : "experience";
    const id = req.params.id;
    const redirectBase = `/${type === "experience" ? "experiences" : "services"}/${id}`;
    if (!req.user) {
        return res.redirect(`${redirectBase}#reviews`);
    }
    try {
        await ReviewStore.deleteReview(req.params.reviewId, req.user._id);
    } catch {}
    return res.redirect(`${redirectBase}?deleted=true#reviews`);
}; 

export const postSendMessageToHost = async (req, res) => {
    if (!req.user) {
        return res.status(401).json({ success: false, message: "Please log in to chat with the host." });
    }
    const homeId = req.params.id;
    const { messageText } = req.body;
    if (!messageText || !messageText.trim()) {
        return res.status(400).json({ success: false, message: "Message cannot be empty." });
    }

    const home = await resolvePublicHomeById(homeId, req.user, false);
    if (!home) {
        return res.status(404).json({ success: false, message: "Listing not found." });
    }

    try {
        let hostId = home.hostId;
        let hostUser = null;
        if (hostId && mongoose.Types.ObjectId.isValid(hostId)) {
            hostUser = await User.findById(hostId);
        }
        if (!hostUser) {
            hostUser = (await User.findOne({ role: "host" })) || (await User.findOne({}));
        }
        if (!hostUser) {
            return res.status(400).json({ success: false, message: "Host account not found." });
        }

        const conversation = await findOrCreateListingConversation({
            guestId: req.user._id,
            listingType: "property",
            listingIdOrLegacyId: String(home.id),
            fallbackContext: {
                listingId: mongoose.Types.ObjectId.isValid(home._id) ? home._id : null,
                listingType: "property",
                legacyListingId: String(home.id),
                listingTitle: home.houseName || "StayNest Accommodation",
                listingThumbnail: home.housePhoto || (home.photos && home.photos[0]) || "",
                hostId: hostUser._id,
            },
        });

        const savedMsg = await appendMessageToConversation({
            conversation,
            senderUser: req.user,
            senderRole: "guest",
            text: messageText,
        });

        return res.json({
            success: true,
            message: "Message sent to host successfully!",
            newMessage: savedMsg,
            conversationId: String(conversation._id),
            listingId: conversation.listingId ? String(conversation.listingId) : null,
            listingType: conversation.listingType || "property",
        });
    } catch (err) {
        console.error("Error sending guest message:", err);
        return res.status(err.statusCode || 500).json({ success: false, message: err.message || "Failed to send message." });
    }
};

export const getPropertyMessages = async (req, res) => {
    if (!req.user) {
        return res.json({ success: false, messages: [], isLoggedIn: false });
    }
    const homeId = req.params.id;
    try {
        const ctx = await resolveListingContext("property", String(homeId));
        const legacyKeys = [String(homeId), ctx?.legacyListingId, ctx?.listingId ? String(ctx.listingId) : null].filter(Boolean);
        const orClauses = [];
        if (ctx?.listingId) {
            orClauses.push({ listingType: "property", listingId: ctx.listingId });
        }
        if (legacyKeys.length) {
            orClauses.push({
                property: { $in: legacyKeys },
                $or: [{ listingType: "property" }, { listingType: { $exists: false } }, { listingType: null }],
            });
        }

        let conversation = orClauses.length
            ? await Conversation.findOne({ guest: req.user._id, $or: orClauses }).lean()
            : null;

        if (conversation && req.query.markRead === "1") {
            await markConversationRead({ conversationId: conversation._id, readerUserId: req.user._id });
            conversation = await Conversation.findById(conversation._id).lean();
        }

        return res.json({
            success: true,
            isLoggedIn: true,
            messages: conversation ? conversation.messages : [],
            conversationId: conversation ? String(conversation._id) : null,
        });
    } catch (err) {
        console.error("Error fetching property messages:", err);
        return res.status(500).json({ success: false, messages: [] });
    }
};

// GET /messages - Guest Messages Inbox (Host + Listing + Category Context)
export const getGuestMessagesPage = async (req, res) => {
    try {
        const inboxData = await getGuestInboxData(req.user._id, req.query.c || "");

        if (inboxData.activeConversation && inboxData.activeConversation.unreadCount > 0) {
            await markConversationRead({
                conversationId: inboxData.activeConversation._id,
                readerUserId: req.user._id,
            });
            const cleared = inboxData.activeConversation.unreadCount;
            inboxData.activeConversation.unreadCount = 0;
            inboxData.activeConversation.unreadByGuest = 0;
            (inboxData.activeConversation.messages || []).forEach((m) => {
                if (m.senderRole === "host" && !m.read) {
                    m.read = true;
                    m.readAt = new Date();
                }
            });
            inboxData.totalUnread = Math.max(0, inboxData.totalUnread - cleared);
        }

        res.render("store/messages.ejs", {
            conversations: inboxData.conversations,
            activeConversation: inboxData.activeConversation,
            totalUnread: inboxData.totalUnread,
            currentPage: "guest-messages",
            pageTitle: "Messages | StayNest",
            user: req.user,
        });
    } catch (err) {
        console.error("Error loading guest messages page:", err);
        res.redirect("/");
    }
};

// GET /api/messages/conversation/:conversationId - Guest opens a thread & marks read
export const getGuestConversationApi = async (req, res) => {
    try {
        const { conversationId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(conversationId)) {
            return res.status(400).json({ success: false, message: "Invalid conversation ID." });
        }
        const existing = await Conversation.findById(conversationId).lean();
        if (!existing) {
            return res.status(404).json({ success: false, message: "Conversation not found." });
        }
        if (String(existing.guest) !== String(req.user._id)) {
            return res.status(403).json({ success: false, message: "Forbidden: Not your conversation." });
        }

        await markConversationRead({ conversationId, readerUserId: req.user._id });
        const updated = await Conversation.findById(conversationId)
            .populate("host", "name email profilePhoto")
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
        console.error("Error in getGuestConversationApi:", err);
        return res.status(err.statusCode || 500).json({ success: false, message: err.message || "Failed to load conversation." });
    }
};

// POST /api/messages/start - Contact Host for Property, Experience, or Service
export const postStartListingConversation = async (req, res) => {
    try {
        const { listingType = "property", listingId, messageText = "" } = req.body || {};
        if (!["property", "experience", "service"].includes(String(listingType))) {
            return res.status(400).json({ success: false, message: "Invalid listing type." });
        }
        if (!listingId) {
            return res.status(400).json({ success: false, message: "listingId is required." });
        }

        const conversation = await findOrCreateListingConversation({
            guestId: req.user._id,
            listingType: String(listingType),
            listingIdOrLegacyId: String(listingId),
        });

        if (!conversation) {
            return res.status(404).json({ success: false, message: "Listing not found." });
        }

        let newMessage = null;
        if (messageText && String(messageText).trim()) {
            newMessage = await appendMessageToConversation({
                conversation,
                senderUser: req.user,
                senderRole: "guest",
                text: messageText,
            });
        }

        return res.json({
            success: true,
            conversationId: String(conversation._id),
            listingType: conversation.listingType,
            listingId: conversation.listingId ? String(conversation.listingId) : null,
            listingTitle: conversation.listingTitle,
            newMessage,
            messages: conversation.messages,
            redirectUrl: `/messages?c=${conversation._id}`,
        });
    } catch (err) {
        console.error("Error in postStartListingConversation:", err);
        return res.status(err.statusCode || 500).json({ success: false, message: err.message || "Failed to start conversation." });
    }
};

// POST /api/messages/:conversationId/send - Guest replies inside a specific listing conversation
export const postGuestSendInConversation = async (req, res) => {
    try {
        const { conversationId } = req.params;
        const { messageText } = req.body || {};
        if (!mongoose.Types.ObjectId.isValid(conversationId)) {
            return res.status(400).json({ success: false, message: "Invalid conversation ID." });
        }
        const conversation = await Conversation.findById(conversationId);
        if (!conversation) {
            return res.status(404).json({ success: false, message: "Conversation not found." });
        }
        if (String(conversation.guest) !== String(req.user._id)) {
            return res.status(403).json({ success: false, message: "Forbidden: Not your conversation." });
        }

        const savedMsg = await appendMessageToConversation({
            conversation,
            senderUser: req.user,
            senderRole: "guest",
            text: messageText,
        });

        return res.json({
            success: true,
            conversationId: String(conversation._id),
            listingType: conversation.listingType || "property",
            listingId: conversation.listingId ? String(conversation.listingId) : null,
            message: savedMsg,
        });
    } catch (err) {
        console.error("Error in postGuestSendInConversation:", err);
        return res.status(err.statusCode || 500).json({ success: false, message: err.message || "Failed to send message." });
    }
};

// POST /api/messages/:conversationId/read - Mark conversation messages read for participant
export const postGuestMarkConversationRead = async (req, res) => {
    try {
        const { conversationId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(conversationId)) {
            return res.status(400).json({ success: false, message: "Invalid conversation ID." });
        }
        const conv = await Conversation.findById(conversationId).select("guest host");
        if (!conv) {
            return res.status(404).json({ success: false, message: "Conversation not found." });
        }
        const uid = String(req.user._id);
        if (String(conv.guest) !== uid && String(conv.host) !== uid) {
            return res.status(403).json({ success: false, message: "Forbidden: Not a participant." });
        }
        await markConversationRead({ conversationId, readerUserId: req.user._id });
        return res.json({ success: true, conversationId: String(conversationId), unreadCount: 0 });
    } catch (err) {
        console.error("Error in postGuestMarkConversationRead:", err);
        return res.status(err.statusCode || 500).json({ success: false, message: err.message || "Failed to mark conversation read." });
    }
};

export const postAddToFavourite = async (req, res) => {
    try {
        if (!req.user) {
            if (req.headers["accept"]?.includes("application/json") || req.xhr) {
                return res.status(401).json({ success: false, redirectUrl: "/auth/login?returnUrl=/favourite-list" });
            }
            return res.redirect("/auth/login?returnUrl=/favourite-list");
        }

        const homeId = String(req.body.id || "");
        if (!homeId) {
            return res.redirect("back");
        }

        const user = await User.findById(req.user._id);
        if (!user) {
            return res.redirect("/auth/login");
        }

        if (!Array.isArray(user.savedProperties)) {
            user.savedProperties = [];
        }

        const homeIdStr = String(homeId);
        const index = user.savedProperties.map(String).indexOf(homeIdStr);

        let isSaved = false;
        if (index > -1) {
            // Already in favourites -> Toggle OFF (remove)
            user.savedProperties.splice(index, 1);
            isSaved = false;
        } else {
            // Not in favourites -> Toggle ON (add)
            user.savedProperties.push(homeIdStr);
            isSaved = true;
        }

        // Also sync to customerProfile
        if (user.customerProfile) {
            user.customerProfile.savedProperties = user.savedProperties;
        }

        await user.save();

        if (req.headers["accept"]?.includes("application/json") || req.xhr) {
            return res.json({ success: true, isSaved: isSaved, totalSaved: user.savedProperties.length });
        }

        res.redirect("/favourite-list");
    } catch (err) {
        console.error("Error in postAddToFavourite:", err);
        res.redirect("/favourite-list");
    }
};

export const postCreateReport = async (req, res) => {
    try {
        const {
            listingCategory = "property",
            listingId = null,
            legacyHomeId = null,
            reasonCategory = "OTHER",
            severity = "MEDIUM",
            description = "",
            reporterName = "",
            reporterEmail = "",
        } = req.body || {};

        if (!description || !String(description).trim()) {
            return res.status(400).json({ success: false, message: "Please describe the issue with this listing." });
        }

        let targetDoc = null;
        let resolvedCategory = ["property", "experience", "service"].includes(listingCategory) ? listingCategory : "property";
        if (resolvedCategory === "property") {
            targetDoc = await findPropertyByAnyId(listingId || legacyHomeId);
        } else if (resolvedCategory === "experience" && mongoose.Types.ObjectId.isValid(listingId)) {
            targetDoc = await Experience.findById(listingId);
        } else if (resolvedCategory === "service" && mongoose.Types.ObjectId.isValid(listingId)) {
            targetDoc = await Service.findById(listingId);
        }

        const report = await Report.create({
            targetType: "listing",
            listingCategory: resolvedCategory,
            listingId: targetDoc ? targetDoc._id : (mongoose.Types.ObjectId.isValid(listingId) ? listingId : null),
            legacyHomeId: legacyHomeId ? String(legacyHomeId) : targetDoc?.legacyHomeId || null,
            listingTitle: targetDoc?.title || req.body?.listingTitle || "StayNest Listing",
            reportedHost: targetDoc?.host || null,
            reporter: req.user ? req.user._id : null,
            reporterName: req.user?.name || String(reporterName || "StayNest Guest").trim(),
            reporterEmail: req.user?.email || String(reporterEmail || "").trim().toLowerCase(),
            reasonCategory,
            severity: ["LOW", "MEDIUM", "HIGH", "CRITICAL"].includes(severity) ? severity : "MEDIUM",
            description: String(description).trim().slice(0, 2000),
            status: "OPEN",
        });

        await notifyAdmins({
            type: "REPORT_CREATED",
            title: "New listing report submitted",
            message: `Report filed for "${report.listingTitle}" (${report.reasonCategory}).`,
            link: "/admin/reports",
            meta: { reportId: String(report._id) },
        });

        const settings = await getGlobalAdminSettings();
        if (targetDoc) {
            const openCount = await Report.countDocuments({
                listingCategory: resolvedCategory,
                listingId: targetDoc._id,
                status: { $in: ["OPEN", "INVESTIGATING"] },
            });
            if (openCount >= (settings.autoFlagReportsThreshold || 3)) {
                await notifyAdmins({
                    type: "REPORT_CREATED",
                    title: "Auto-escalation: multiple reports on listing",
                    message: `"${report.listingTitle}" has reached ${openCount} open reports.`,
                    link: "/admin/reports",
                    meta: { reportId: String(report._id), escalated: true },
                });
            }
        }

        return res.status(201).json({
            success: true,
            reportId: report._id,
            message: "Thank you. Your report has been submitted to our Trust & Safety team.",
        });
    } catch (err) {
        console.error("Error creating report:", err);
        return res.status(500).json({ success: false, message: "Could not submit report right now." });
    }
};

async function loadPublicTypedListing(listingType, id, currentUser = null) {
    if (!mongoose.Types.ObjectId.isValid(id)) return null;
    const Model = listingType === "experience" ? Experience : Service;
    const doc = await Model.findById(id).populate("host", "name email profilePhoto phone hostProfile").lean();
    if (!doc) return null;

    const status = normalizeListingStatus(doc.status);
    const isAdmin = currentUser?.role === "admin";
    const isOwner = currentUser && doc.host && String(doc.host._id || doc.host) === String(currentUser._id);
    if (status !== LISTING_STATUS.PUBLISHED && !isAdmin && !isOwner) {
        return null;
    }
    return doc;
}

async function buildTypedDetailProps(listingType, doc, user) {
    const id = String(doc._id);
    const reviews = await ReviewStore.getReviewsByPropertyId(id);
    const scores = ReviewStore.calculateCategoryScores(reviews);
    const savedIds = (user?.savedProperties || user?.customerProfile?.savedProperties || []).map(String);
    return {
        reviews,
        reviewStats: {
            reviewCount: reviews.length,
            avgRating: reviews.length > 0 ? scores.overall : 0,
        },
        isSaved: savedIds.includes(id),
    };
}

export const getPublicExperienceDetails = async (req, res) => {
    try {
        const exp = await loadPublicTypedListing("experience", req.params.id, req.user);
        if (!exp) {
            return res.status(404).render("01_404.ejs", {
                message: "Experience not found or currently unavailable.",
                user: req.user,
            });
        }
        const detailMeta = await buildTypedDetailProps("experience", exp, req.user);
        return res.render("store/listing_detail.ejs", {
            listingType: "experience",
            item: {
                id: String(exp._id),
                title: exp.title || exp.category || "StayNest Experience",
                category: exp.subCategory ? `${exp.category} • ${exp.subCategory}` : (exp.category || "Experience"),
                description: exp.description || "Curated local experience hosted by a verified StayNest expert.",
                price: Number(exp.pricePerGuest || 999),
                priceUnit: "per guest",
                city: exp.location?.city || "",
                state: exp.location?.state || "",
                address: exp.location?.address || [exp.location?.city, exp.location?.state].filter(Boolean).join(", ") || "India",
                photos: (exp.photos && exp.photos.length > 0) ? exp.photos : ["https://images.unsplash.com/photo-1513519245088-0e12902e5a38?w=900&auto=format&fit=crop&q=80"],
                maxGuests: Number(exp.maxGroupSize || 8),
                durationHours: exp.durationHours || 2,
                agenda: exp.itinerary || [],
                included: exp.itemsProvided || [],
                languages: exp.languages || ["English", "Hindi"],
                hostName: exp.host?.name || "StayNest Host",
                hostPhoto: exp.host?.profilePhoto || "",
                hostId: exp.host ? String(exp.host._id || exp.host) : null,
            },
            ...detailMeta,
            category: "experiences",
            currentPage: "listing-detail",
            user: req.user,
        });
    } catch (err) {
        console.error("[StoreController] getPublicExperienceDetails error:", err);
        return res.status(500).render("01_404.ejs", { message: "Unable to load experience details.", user: req.user });
    }
};

export const getPublicServiceDetails = async (req, res) => {
    try {
        const svc = await loadPublicTypedListing("service", req.params.id, req.user);
        if (!svc) {
            return res.status(404).render("01_404.ejs", {
                message: "Service not found or currently unavailable.",
                user: req.user,
            });
        }
        const detailMeta = await buildTypedDetailProps("service", svc, req.user);
        return res.render("store/listing_detail.ejs", {
            listingType: "service",
            item: {
                id: String(svc._id),
                title: svc.title || svc.category || "StayNest Service",
                category: svc.category || "Service",
                description: svc.description || "Verified hospitality & lifestyle service available across StayNest destinations.",
                price: Number(svc.price || 999),
                priceUnit: "per session",
                city: svc.location?.city || "",
                state: svc.location?.state || "",
                address: svc.location?.address || [svc.location?.city, svc.location?.state].filter(Boolean).join(", ") || "India",
                photos: (svc.photos && svc.photos.length > 0) ? svc.photos : ["https://images.unsplash.com/photo-1540555700478-4be289fbecef?w=900&auto=format&fit=crop&q=80"],
                maxGuests: Number(svc.maxGroupSize || 6),
                durationHours: svc.durationHours || 2,
                agenda: (svc.offerings || svc.agenda || []).map((o) => ({
                    title: o.title || o.name || "Service Offering",
                    description: o.description || "",
                    duration: o.duration || (o.price ? `₹${o.price}` : ""),
                })),
                included: svc.itemsProvided || [],
                languages: svc.languages || ["English", "Hindi"],
                hostName: svc.host?.name || "StayNest Host",
                hostPhoto: svc.host?.profilePhoto || "",
                hostId: svc.host ? String(svc.host._id || svc.host) : null,
            },
            ...detailMeta,
            category: "services",
            currentPage: "listing-detail",
            user: req.user,
        });
    } catch (err) {
        console.error("[StoreController] getPublicServiceDetails error:", err);
        return res.status(500).render("01_404.ejs", { message: "Unable to load service details.", user: req.user });
    }
};

export const postBookExperienceOrService = async (req, res) => {
    try {
        const listingType = String(req.params.type || "").toLowerCase();
        const id = req.params.id;
        if (!["experience", "service"].includes(listingType)) {
            return res.status(400).redirect("/");
        }

        const doc = await loadPublicTypedListing(listingType, id, req.user);
        if (!doc) {
            return res.status(404).render("01_404.ejs", {
                message: "Listing not found or unavailable for booking.",
                user: req.user,
            });
        }

        const rawDate = String(req.body?.sessionDate || "").trim() ;
        const checkIn = rawDate ? new Date(`${rawDate}T10:00:00.000Z`) : new Date(Date.now() + 2 * 86400000);
        if (isNaN(checkIn.getTime())) {
            return res.redirect(`/${listingType}s/${id}`);
        }
        const checkOut = new Date(checkIn.getTime() + 86400000);
        const guestCount = Math.max(1, Math.min(Number(doc.maxGroupSize || 10), Number(req.body?.guests || 1) || 1));
        const unitPrice = Number(listingType === "experience" ? doc.pricePerGuest : doc.price) || 999;
        const serviceFee = Math.round(unitPrice * 0.08);
        const totalAmount = unitPrice * (listingType === "experience" ? guestCount : 1) + serviceFee;
        const paymentMethod = ["upi", "card", "netbanking", "pay_on_arrival", "razorpay"].includes(req.body?.paymentMethod)
            ? req.body.paymentMethod
            : "pay_on_arrival";

        const propertyTitle = doc.title || doc.category || `StayNest ${listingType}`;
        const propertyCity = doc.location?.city || doc.location?.state || "India";
        const propertyPhoto = (doc.photos && doc.photos[0]) || "";
        const hostId = doc.host ? (doc.host._id || doc.host) : null;

        const newBooking = await Booking.create({
            property: String(doc._id),
            propertyTitle,
            propertyCity,
            propertyPhoto,
            guest: req.user._id,
            host: hostId,
            checkIn,
            checkOut,
            guests: guestCount,
            totalNights: 1,
            pricePerNight: unitPrice,
            serviceFee,
            totalAmount,
            status: "confirmed",
            paymentMethod,
            paymentStatus: paymentMethod === "pay_on_arrival" ? "pending" : "paid",
            specialRequests: String(req.body?.notes || "").trim().slice(0, 500),
        });

        const guestPhone = await persistUserPhoneIfProvided(req.user, req.body?.guestPhone);
        await dispatchBookingEmails({
            guestUser: req.user,
            guestPhone,
            hostId,
            booking: newBooking,
        });

        if (hostId) {
            try {
                const conv = await findOrCreateListingConversation({
                    guestId: req.user._id,
                    listingType,
                    listingIdOrLegacyId: String(doc._id),
                    bookingId: newBooking._id,
                    fallbackContext: {
                        listingId: doc._id,
                        listingType,
                        legacyListingId: null,
                        listingTitle: propertyTitle,
                        listingThumbnail: propertyPhoto,
                        hostId,
                    },
                });
                if (conv) {
                    const dateStr = checkIn.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
                    await appendMessageToConversation({
                        conversation: conv,
                        senderUser: req.user,
                        senderRole: "guest",
                        text: `Booking Confirmed for ${listingType} (${propertyTitle}) on ${dateStr} for ${guestCount} ${guestCount === 1 ? "guest" : "guests"}.`,
                    });
                }
            } catch (convErr) {
                console.error("[StoreController] Listing booking chat notice error:", convErr.message);
            }
        }

        return res.redirect("/bookings?booked=true");
    } catch (err) {
        console.error("[StoreController] postBookExperienceOrService error:", err);
        return res.redirect("/");
    }
};

async function dispatchBookingEmails({ guestUser, guestPhone = "", hostId = null, booking }) {
    let hostDoc = null;
    if (hostId && mongoose.Types.ObjectId.isValid(String(hostId))) {
        hostDoc = await User.findById(hostId).select("name email").lean().catch(() => null);
    }

    if (guestUser?._id) {
        Notification.create({
            recipient: guestUser._id,
            recipientRole: "guest",
            type: "BOOKING_CONFIRMED",
            title: "Booking confirmed",
            message: `Reservation #STAY-${String(booking._id).slice(-8).toUpperCase()} for ${booking.propertyTitle} is confirmed.`,
            link: "/bookings",
            meta: { bookingId: String(booking._id) },
        }).catch(() => {});
    }

    if (hostDoc?._id) {
        Notification.create({
            recipient: hostDoc._id,
            recipientRole: "host",
            type: "BOOKING_CONFIRMED",
            title: "New booking received",
            message: `${guestUser?.name || "A guest"} booked ${booking.propertyTitle} (#STAY-${String(booking._id).slice(-8).toUpperCase()}).`,
            link: "/host/bookings",
            meta: { bookingId: String(booking._id) },
        }).catch(() => {});
    }

    if (guestUser?.email) {
        sendBookingConfirmationEmail(guestUser.email, booking, guestUser.name || "Valued Guest", {
            guestPhone,
            hostName: hostDoc?.name || "",
            hostEmail: hostDoc?.email || "",
        }).catch((err) => {
            console.error("[StoreController] Failed to send booking confirmation email:", err.message);
        });
    }

    if (hostDoc?.email) {
        sendHostNewBookingAlertEmail({
            toEmail: hostDoc.email,
            hostName: hostDoc.name || "StayNest Host",
            guestName: guestUser?.name || "Guest",
            guestEmail: guestUser?.email || "",
            guestPhone,
            booking,
        }).catch(() => {});
    }
}

async function persistUserPhoneIfProvided(userDoc, rawPhone) {
    const cleanPhone = String(rawPhone || "").trim();
    if (!userDoc || !userDoc._id) return "";
    const existingPhone = String(userDoc.phone || userDoc.customerProfile?.phone || userDoc.hostProfile?.phone || "").trim();
    if (!cleanPhone) return existingPhone;

    if (cleanPhone !== existingPhone) {
        await User.findByIdAndUpdate(userDoc._id, {
            phone: cleanPhone,
            "customerProfile.phone": cleanPhone,
            "hostProfile.phone": cleanPhone,
        }).catch(() => {});
        userDoc.phone = cleanPhone;
    }
    return cleanPhone;
}

export const getProfilePage = async (req, res) => {
    try {
        res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
        const freshUser = await User.findById(req.user._id).select("+password").lean();
        if (!freshUser) {
            return res.redirect("/auth/login");
        }
        const [userBookings, reviewsCount] = await Promise.all([
            Booking.find({ guest: req.user._id }).select("status totalAmount").lean(),
            ReviewModel.countDocuments({ guestId: req.user._id }),
        ]);
        const tripStats = {
            totalBookings: userBookings.length,
            activeOrCompleted: userBookings.filter((b) => b.status !== "cancelled").length,
            totalSpent: userBookings.filter((b) => b.status !== "cancelled").reduce((sum, b) => sum + (Number(b.totalAmount) || 0), 0),
            reviewsWritten: reviewsCount || 0,
        };
        const hasLocalPassword = Boolean(freshUser.password);
        delete freshUser.password;

        return res.render("store/profile.ejs", {
            profileUser: freshUser,
            tripStats,
            hasLocalPassword,
            saved: req.query.saved === "true",
            pwSaved: req.query.pw === "saved",
            errorMessage: req.query.error || "",
            category: "all",
            currentPage: "profile",
            user: freshUser,
        });
    } catch (err) {
        console.error("[StoreController] getProfilePage error:", err);
        return res.redirect("/");
    }
};

export const postUpdateProfile = async (req, res) => {
    try {
        const userDoc = await User.findById(req.user._id);
        if (!userDoc) {
            return res.redirect("/auth/login");
        }

        const cleanName = String(req.body?.name || "").trim();
        const cleanPhone = String(req.body?.phone || "").trim();
        const cleanCurrency = ["INR", "USD", "EUR"].includes(String(req.body?.preferredCurrency || "").toUpperCase())
            ? String(req.body.preferredCurrency).toUpperCase()
            : null;
        const removePhoto = req.body?.removePhoto === "true" || req.body?.removePhoto === "on";

        if (cleanName.length < 2) {
            return res.redirect("/profile?error=" + encodeURIComponent("Name must be at least 2 characters."));
        }

        userDoc.name = cleanName.slice(0, 80);
        userDoc.phone = cleanPhone ? cleanPhone.slice(0, 24) : null;
        const uploadedPhotoUrl = req.file ? (req.file.path || req.file.secure_url || req.file.url || "") : "";
        if (removePhoto) {
            userDoc.profilePhoto = null;
        } else if (uploadedPhotoUrl) {
            userDoc.profilePhoto = uploadedPhotoUrl;
        }

        if (userDoc.hostProfile) {
            userDoc.hostProfile.phone = userDoc.phone;
        }
        if (userDoc.customerProfile) {
            userDoc.customerProfile.phone = userDoc.phone;
            if (cleanCurrency) userDoc.customerProfile.preferredCurrency = cleanCurrency;
        } else if (cleanCurrency) {
            userDoc.customerProfile = { preferredCurrency: cleanCurrency };
        }
        if (cleanCurrency) {
            res.cookie("staynest_currency", cleanCurrency, { maxAge: 365 * 24 * 60 * 60 * 1000, sameSite: "lax" });
        }

        await userDoc.save();
        res.locals.user = userDoc;
        return res.redirect("/profile?saved=true");
    } catch (err) {
        console.error("[StoreController] postUpdateProfile error:", err);
        return res.redirect("/profile?error=" + encodeURIComponent("Could not update profile right now."));
    }
};

export const postChangeProfilePassword = async (req, res) => {
    try {
        const userDoc = await User.findById(req.user._id).select("+password");
        if (!userDoc) {
            return res.redirect("/auth/login");
        }
        const currentPassword = String(req.body?.currentPassword || "");
        const newPassword = String(req.body?.newPassword || "");
        const confirmPassword = String(req.body?.confirmPassword || "");

        if (newPassword.length < 6) {
            return res.redirect("/profile?error=" + encodeURIComponent("New password must be at least 6 characters."));
        }
        if (newPassword !== confirmPassword) {
            return res.redirect("/profile?error=" + encodeURIComponent("New password and confirmation do not match."));
        }
        if (userDoc.password) {
            const valid = await userDoc.comparePassword(currentPassword);
            if (!valid) {
                return res.redirect("/profile?error=" + encodeURIComponent("Current password is incorrect."));
            }
        }

        userDoc.password = newPassword;
        await userDoc.save();
        return res.redirect("/profile?pw=saved");
    } catch (err) {
        console.error("[StoreController] postChangeProfilePassword error:", err);
        return res.redirect("/profile?error=" + encodeURIComponent("Unable to change password right now."));
    }
};

export const postSetCurrencyPreferenceApi = async (req, res) => {
    try {
        const raw = String(req.body?.currency || "INR").toUpperCase().trim();
        const currency = ["INR", "USD", "EUR"].includes(raw) ? raw : "INR";
        res.cookie("staynest_currency", currency, { maxAge: 365 * 24 * 60 * 60 * 1000, sameSite: "lax" });
        if (req.user?._id) {
            await User.updateOne(
                { _id: req.user._id },
                { $set: { "customerProfile.preferredCurrency": currency } }
            ).catch(() => {});
        }
        return res.json({ success: true, currency });
    } catch {
        return res.status(500).json({ success: false, message: "Could not save currency preference." });
    }
};

export const postValidateCouponApi = async (req, res) => {
    try {
        if (!req.user) {
            return res.status(401).json({ success: false, message: "Please sign in to apply promo codes." });
        }
        const code = String(req.body?.code || "").trim();
        const baseAmount = Number(req.body?.baseAmount || 0);
        const result = await resolveAndComputeCoupon(code, baseAmount);
        if (!result.valid) {
            return res.status(400).json({ success: false, ...result });
        }
        return res.json({ success: true, ...result });
    } catch (err) {
        return res.status(500).json({ success: false, message: "Could not validate promo code." });
    }
};

export const getUserNotificationsApi = async (req, res) => {
    try {
        if (!req.user) {
            return res.status(401).json({ success: false, message: "Authentication required" });
        }
        const notifications = await Notification.find({ recipient: req.user._id })
            .sort({ createdAt: -1 })
            .limit(20)
            .lean();
        const unreadCount = notifications.filter((n) => !n.read).length;
        return res.json({ success: true, unreadCount, notifications });
    } catch (err) {
        return res.status(500).json({ success: false, message: "Failed to load notifications." });
    }
};

export const postUserNotificationsReadAllApi = async (req, res) => {
    try {
        if (!req.user) {
            return res.status(401).json({ success: false, message: "Authentication required" });
        }
        await Notification.updateMany(
            { recipient: req.user._id, read: false },
            { $set: { read: true, readAt: new Date() } }
        );
        return res.json({ success: true });
    } catch (err) {
        return res.status(500).json({ success: false, message: "Failed to mark notifications as read." });
    }
};