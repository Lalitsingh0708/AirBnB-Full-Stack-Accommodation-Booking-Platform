import mongoose from "mongoose";
import Property from "../models/Property.js";
import ApprovalHistory from "../models/ApprovalHistory.js";
import Notification from "../models/Notification.js";
import User from "../models/User.js";
import { getGlobalAdminSettings } from "../models/AdminSettings.js";
import { LISTING_STATUS, normalizeListingStatus } from "../utils/listingStatus.js";

const VALID_PROPERTY_TYPES = new Set([
    "House", "Flat/apartment", "Barn", "Bed & breakfast", "Boat", "Cabin",
    "Campervan/motorhome", "Casa particular", "Castle", "Cave", "Container",
    "Cycladic home", "Dammuso", "Dome", "Earth home", "Farm", "Guest house",
    "Hotel", "Houseboat", "Minsu", "Riad", "Ryokan", "Shepherd’s hut",
    "Tent", "Tiny home", "Tower", "Tree house", "Trullo", "Windmill", "Yurt",
    "Apartment", "Villa", "Farmhouse", "Studio", "Cottage", "Bungalow",
]);

export function normalizePropertyType(raw) {
    if (raw && VALID_PROPERTY_TYPES.has(raw)) return raw;
    return "House";
}

export function amenitiesArrayToSchema(arr = []) {
    const tokens = (Array.isArray(arr) ? arr : []).map((a) => String(a).toLowerCase());
    return {
        wifi: tokens.some((t) => t.includes("wifi")),
        ac: tokens.some((t) => t === "ac" || t.includes("air conditioning") || t.includes("cooling")),
        parking: tokens.some((t) => t.includes("parking")),
        pool: tokens.some((t) => t.includes("pool")),
        petFriendly: tokens.some((t) => t.includes("pet")),
        hotWater: tokens.some((t) => t.includes("hot") || t.includes("water") || t.includes("geyser")),
        tv: tokens.some((t) => t === "tv" || t.includes("television")),
        washingMachine: tokens.some((t) => t.includes("wash")),
    };
}

export function amenitiesSchemaToArray(amenitiesObj) {
    if (Array.isArray(amenitiesObj)) return amenitiesObj;
    if (!amenitiesObj || typeof amenitiesObj !== "object") return ["wifi", "ac"];
    const mapping = {
        wifi: "wifi",
        ac: "ac",
        parking: "parking",
        pool: "pool",
        petFriendly: "pet friendly",
        hotWater: "hot water",
        tv: "tv",
        washingMachine: "washing machine",
    };
    const out = [];
    for (const [k, label] of Object.entries(mapping)) {
        if (amenitiesObj[k]) out.push(label);
    }
    return out.length > 0 ? out : ["wifi", "ac"];
}

export function mapPropertyToHomeView(prop) {
    const photos = Array.isArray(prop.photos) && prop.photos.length > 0
        ? prop.photos
        : ["https://images.unsplash.com/photo-1580587771525-78b9dba3b914?w=1200&auto=format&fit=crop&q=80"];
    const basePriceNum = Math.round(Number(prop.pricePerNight || 2321));
    const wkAdjNum = Number(prop.weekendAdjustment ?? 6);
    const computedWkPrice = Math.round(basePriceNum * (1 + wkAdjNum / 100));
    const resolvedWeekendPrice = (!prop.weekendPrice || (Number(prop.weekendPrice) === 2460 && basePriceNum !== 2321))
        ? computedWkPrice
        : Number(prop.weekendPrice);

    return {
        id: prop.legacyHomeId || String(prop._id),
        _id: String(prop._id),
        houseName: prop.title,
        housePrice: prop.pricePerNight,
        housePhoto: photos[0],
        houseAddress: prop.address,
        city: prop.city || "",
        state: prop.state || "",
        hostId: prop.host ? String(prop.host._id || prop.host) : null,
        propertyType: prop.propertyType || "House",
        placeType: prop.placeType || "An entire place",
        description: prop.description || "",
        maxGuests: prop.maxGuests || 4,
        bedrooms: prop.bedrooms ?? 2,
        beds: prop.beds || prop.bedrooms || 2,
        bathrooms: prop.bathrooms || 2,
        amenities: amenitiesSchemaToArray(prop.amenities),
        latitude: prop.latitude ?? 28.6139,
        longitude: prop.longitude ?? 77.2090,
        showPreciseLocation: prop.showPreciseLocation !== false,
        highlights: prop.highlights || [],
        photos,
        bookingSettings: prop.bookingSettings || "approve_first_5",
        weekendAdjustment: wkAdjNum,
        weekendPrice: resolvedWeekendPrice,
        discounts: prop.discounts || { newListingPromotion: true, lastMinuteDiscount: 7, weeklyDiscount: 10, monthlyDiscount: 20 },
        safetyDetails: prop.safetyDetails || { securityCameras: false, noiseMonitors: false, weapons: false },
        residentialAddress: prop.residentialAddress || {},
        houseRules: prop.houseRules || "",
        blockedDates: Array.isArray(prop.blockedDates) ? prop.blockedDates : [],
        customPrices: prop.customPrices instanceof Map
            ? Object.fromEntries(prop.customPrices)
            : (prop.customPrices && typeof prop.customPrices === "object" ? prop.customPrices : {}),
        status: normalizeListingStatus(prop.status),
        rejectionReason: prop.rejectionReason || null,
        requestedChanges: prop.requestedChanges || [],
        suspensionReason: prop.suspensionReason || null,
        approvedAt: prop.approvedAt || null,
        publishedAt: prop.publishedAt || null,
        submittedAt: prop.submittedAt || null,
        createdAt: prop.createdAt,
        updatedAt: prop.updatedAt,
    };
}

export async function findPropertyByAnyId(idOrLegacyId) {
    const clean = String(idOrLegacyId || "").trim();
    if (!clean) return null;
    let prop = await Property.findOne({ legacyHomeId: clean });
    if (!prop && mongoose.Types.ObjectId.isValid(clean)) {
        prop = await Property.findById(clean);
    }
    return prop;
}

export async function fetchPublishedPropertiesAsHomes() {
    const props = await Property.find({
        status: { $in: [LISTING_STATUS.PUBLISHED, "published"] },
        isAvailable: { $ne: false },
    })
        .sort({ createdAt: -1 })
        .lean();
    return props.map(mapPropertyToHomeView);
}

export async function fetchHostPropertiesAsHomes(hostId) {
    if (!hostId || !mongoose.Types.ObjectId.isValid(hostId)) return [];
    const props = await Property.find({ host: hostId }).sort({ updatedAt: -1 }).lean();
    return props.map(mapPropertyToHomeView);
}

export async function notifyAdmins({ type, title, message, link = "/admin/pending", meta = {} }) {
    try {
        const admins = await User.find({ role: "admin", isActive: { $ne: false } }).select("_id").lean();
        if (!admins.length) return;
        await Notification.insertMany(
            admins.map((a) => ({
                recipient: a._id,
                recipientRole: "admin",
                type,
                title,
                message,
                link,
                meta,
            }))
        );
    } catch (err) {
        console.error("[ListingSync] Failed to notify admins:", err.message);
    }
}

export async function createPropertyFromSubmission(homeData, hostUser) {
    const safeTitle = String(homeData.houseName || "StayNest Luxury Stay").trim();
    const paddedTitle = safeTitle.length >= 5 ? safeTitle.slice(0, 100) : `${safeTitle} Stay`.slice(0, 100);
    const rawDesc = String(homeData.description || "").trim();
    const safeDesc = rawDesc.length >= 20
        ? rawDesc.slice(0, 2000)
        : "An exquisite architectural retreat offering serene views, bespoke amenities, and comfort.";

    const initialStatus = homeData.saveAsDraft ? LISTING_STATUS.DRAFT : LISTING_STATUS.PENDING;

    const property = await Property.create({
        legacyHomeId: String(homeData.id),
        title: paddedTitle,
        description: safeDesc,
        propertyType: normalizePropertyType(homeData.propertyType),
        placeType: homeData.placeType || "An entire place",
        address: String(homeData.houseAddress || homeData.city || "India").trim(),
        city: String(homeData.city || "New Delhi").trim() || "New Delhi",
        state: String(homeData.state || "India").trim() || "India",
        pricePerNight: Math.max(1, Number(homeData.housePrice) || 2321),
        maxGuests: Math.min(20, Math.max(1, Number(homeData.maxGuests) || 4)),
        bedrooms: Math.min(20, Math.max(0, Number(homeData.bedrooms ?? 2))),
        beds: Math.max(1, Number(homeData.beds) || 2),
        bathrooms: Math.min(20, Math.max(1, Number(homeData.bathrooms) || 2)),
        amenities: amenitiesArrayToSchema(homeData.amenities),
        photos: Array.isArray(homeData.photos) && homeData.photos.length
            ? homeData.photos
            : (homeData.housePhoto ? [homeData.housePhoto] : []),
        highlights: Array.isArray(homeData.highlights) ? homeData.highlights : [],
        bookingSettings: homeData.bookingSettings === "instant_book" ? "instant_book" : "approve_first_5",
        weekendPrice: Number(homeData.weekendPrice) || 2460,
        weekendAdjustment: Number(homeData.weekendAdjustment) || 6,
        discounts: homeData.discounts,
        safetyDetails: homeData.safetyDetails,
        residentialAddress: homeData.residentialAddress,
        houseRules: homeData.houseRules || "",
        latitude: Number(homeData.latitude) || 28.6139,
        longitude: Number(homeData.longitude) || 77.2090,
        showPreciseLocation: homeData.showPreciseLocation !== false,
        host: hostUser._id,
        status: initialStatus,
        submittedAt: initialStatus === LISTING_STATUS.PENDING ? new Date() : null,
        reviewVersion: 1,
    });

    if (initialStatus === LISTING_STATUS.PENDING) {
        await ApprovalHistory.create({
            listingId: property._id,
            listingCategory: "property",
            listingTitle: property.title,
            host: hostUser._id,
            actor: hostUser._id,
            actorRole: "host",
            action: "SUBMITTED",
            fromStatus: null,
            toStatus: LISTING_STATUS.PENDING,
            reason: "Host submitted new property listing for review.",
            reviewVersion: 1,
        });

        await notifyAdmins({
            type: "LISTING_SUBMITTED",
            title: "New property pending review",
            message: `${hostUser.name} submitted "${property.title}" for approval.`,
            link: `/admin/listings/property/${property._id}`,
            meta: { listingCategory: "property", listingId: String(property._id) },
        });
    }

    return property;
}

export async function updatePropertyWithModeration(idOrLegacyId, updates, hostUser) {
    const prop = await findPropertyByAnyId(idOrLegacyId);
    if (!prop) return null;

    const prevStatus = normalizeListingStatus(prop.status);
    let significantChange = false;

    const applyField = (propKey, val, transform = (v) => v) => {
        if (val === undefined) return;
        const nextVal = transform(val);
        if (String(prop[propKey] ?? "") !== String(nextVal ?? "")) {
            significantChange = true;
        }
        prop[propKey] = nextVal;
    };

    applyField("title", updates.houseName, (v) => String(v).trim().slice(0, 100));
    applyField("description", updates.description, (v) => {
        const s = String(v).trim();
        return s.length >= 20 ? s.slice(0, 2000) : prop.description;
    });
    applyField("pricePerNight", updates.housePrice, (v) => Math.max(1, Number(v) || prop.pricePerNight));
    applyField("address", updates.houseAddress, (v) => String(v).trim() || prop.address);
    applyField("city", updates.city, (v) => String(v).trim() || prop.city);
    applyField("state", updates.state, (v) => String(v).trim() || prop.state);
    applyField("propertyType", updates.propertyType, normalizePropertyType);
    if (updates.placeType !== undefined) prop.placeType = updates.placeType;
    applyField("maxGuests", updates.maxGuests, (v) => Math.min(20, Math.max(1, Number(v) || 4)));
    if (updates.bedrooms !== undefined) prop.bedrooms = Math.min(20, Math.max(0, Number(updates.bedrooms)));
    if (updates.beds !== undefined) prop.beds = Math.max(1, Number(updates.beds));
    if (updates.bathrooms !== undefined) prop.bathrooms = Math.min(20, Math.max(1, Number(updates.bathrooms) || prop.bathrooms));
    if (updates.latitude !== undefined && !isNaN(Number(updates.latitude))) prop.latitude = Number(updates.latitude);
    if (updates.longitude !== undefined && !isNaN(Number(updates.longitude))) prop.longitude = Number(updates.longitude);
    if (updates.showPreciseLocation !== undefined) prop.showPreciseLocation = Boolean(updates.showPreciseLocation);
    if (updates.amenities !== undefined) prop.amenities = amenitiesArrayToSchema(updates.amenities);
    if (updates.housePhoto && (!prop.photos || !prop.photos.includes(updates.housePhoto))) {
        prop.photos = [updates.housePhoto, ...(prop.photos || [])];
        significantChange = true;
    }

    const settings = await getGlobalAdminSettings();

    if (
        significantChange &&
        settings.reReviewOnSignificantPropertyEdit &&
        [LISTING_STATUS.APPROVED, LISTING_STATUS.PUBLISHED].includes(prevStatus)
    ) {
        prop.status = LISTING_STATUS.PENDING;
        prop.submittedAt = new Date();
        prop.reviewVersion = (prop.reviewVersion || 1) + 1;

        await prop.save();

        await ApprovalHistory.create({
            listingId: prop._id,
            listingCategory: "property",
            listingTitle: prop.title,
            host: prop.host,
            actor: hostUser._id,
            actorRole: "host",
            action: "RE_REVIEW_TRIGGERED",
            fromStatus: prevStatus,
            toStatus: LISTING_STATUS.PENDING,
            reason: "Significant property edits triggered mandatory admin re-review.",
            reviewVersion: prop.reviewVersion,
        });

        await notifyAdmins({
            type: "LISTING_SUBMITTED",
            title: "Edited listing requires re-review",
            message: `${hostUser.name} modified "${prop.title}". Re-approval required.`,
            link: `/admin/listings/property/${prop._id}`,
            meta: { listingCategory: "property", listingId: String(prop._id) },
        });
        return prop;
    }

    await prop.save();
    return prop;
}
