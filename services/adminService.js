import mongoose from "mongoose";
import Property from "../models/Property.js";
import Experience from "../models/Experience.js";
import Service from "../models/Service.js";
import User from "../models/User.js";
import ApprovalHistory from "../models/ApprovalHistory.js";
import HostVerification from "../models/HostVerification.js";
import Report from "../models/Report.js";
import AuditLog from "../models/AuditLog.js";
import Notification from "../models/Notification.js";
import { getGlobalAdminSettings } from "../models/AdminSettings.js";
import {
    LISTING_STATUS,
    PENDING_QUEUE_STATUSES,
    canTransitionStatus,
    normalizeListingStatus,
} from "../utils/listingStatus.js";
import { sendModerationEmail } from "../utils/emailService.js";
import { io } from "../utils/socket.js";
import { amenitiesSchemaToArray } from "./listingSyncService.js";

export const CATEGORY_REGISTRY = Object.freeze({
    property: { key: "property", label: "Property", model: Property },
    experience: { key: "experience", label: "Experience", model: Experience },
    service: { key: "service", label: "Service", model: Service },
});

export function getCategoryMeta(category) {
    const clean = String(category || "").trim().toLowerCase();
    return CATEGORY_REGISTRY[clean] || null;
}

export function normalizeListingSummary(doc, category) {
    const status = normalizeListingStatus(doc.status);
    const photos = Array.isArray(doc.photos) ? doc.photos : [];
    const hostObj = doc.host && typeof doc.host === "object" ? doc.host : null;

    let locationStr = "";
    let city = "";
    let state = "";
    let price = 0;
    let pricingUnit = "night";
    let subCategory = "";

    if (category === "property") {
        city = doc.city || "";
        state = doc.state || "";
        locationStr = [doc.address, city, state].filter(Boolean).join(", ");
        price = Number(doc.pricePerNight) || 0;
        pricingUnit = "night";
        subCategory = doc.propertyType || "Property";
    } else if (category === "experience") {
        city = doc.location?.city || "";
        state = doc.location?.state || "";
        locationStr = [doc.location?.address || doc.location?.meetingPoint, city, state].filter(Boolean).join(", ");
        price = Number(doc.pricePerGuest ?? doc.price) || 0;
        pricingUnit = "guest";
        subCategory = doc.subCategory || doc.category || "Experience";
    } else {
        city = doc.location?.city || "";
        state = doc.location?.state || "";
        locationStr = [doc.meetingPlace?.address, doc.serviceArea?.address, city, state].filter(Boolean).join(", ");
        price = Number(doc.pricePerGuest ?? doc.price) || 0;
        pricingUnit = "guest";
        subCategory = doc.category || "Service";
    }

    return {
        _id: String(doc._id),
        legacyHomeId: doc.legacyHomeId || null,
        category,
        categoryLabel: CATEGORY_REGISTRY[category].label,
        title: doc.title || `${subCategory || category} Listing`,
        subCategory,
        description: doc.description || "",
        location: locationStr || "India",
        city,
        state,
        price,
        pricingUnit,
        thumbnail: photos[0] || "",
        photos,
        status,
        submittedAt: doc.submittedAt || doc.createdAt || null,
        reviewedAt: doc.reviewedAt || null,
        approvedAt: doc.approvedAt || null,
        publishedAt: doc.publishedAt || null,
        suspendedAt: doc.suspendedAt || null,
        rejectionReason: doc.rejectionReason || null,
        requestedChanges: Array.isArray(doc.requestedChanges) ? doc.requestedChanges : [],
        suspensionReason: doc.suspensionReason || null,
        reviewVersion: doc.reviewVersion || 1,
        docsCount: Array.isArray(doc.verificationDocs) ? doc.verificationDocs.length : 0,
        host: hostObj
            ? {
                  _id: String(hostObj._id),
                  name: hostObj.name || "Unknown Host",
                  email: hostObj.email || "",
                  profilePhoto: hostObj.profilePhoto || null,
                  identityVerificationStatus: hostObj.hostProfile?.identityVerificationStatus || "unverified",
                  createdAt: hostObj.createdAt || null,
              }
            : {
                  _id: doc.host ? String(doc.host) : null,
                  name: "Unknown Host",
                  email: "",
                  profilePhoto: null,
                  identityVerificationStatus: "unverified",
                  createdAt: null,
              },
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt,
    };
}

function buildStatusMongoFilter(statusParam) {
    if (!statusParam || statusParam === "all") return null;
    if (statusParam === "pending_queue") {
        return {
            $in: [
                LISTING_STATUS.PENDING,
                LISTING_STATUS.UNDER_REVIEW,
                "pending",
                "under_review",
            ],
        };
    }
    const upper = normalizeListingStatus(statusParam);
    const variants = [upper, upper.toLowerCase()];
    if (upper === LISTING_STATUS.SUSPENDED) variants.push("paused");
    return { $in: [...new Set(variants)] };
}

export async function queryUnifiedListings({
    category = "all",
    status = "all",
    hostId = "",
    q = "",
    dateFrom = "",
    dateTo = "",
    sortBy = "submittedAt",
    sortDir = "desc",
    page = 1,
    limit = 15,
} = {}) {
    const cleanCat = String(category || "all").toLowerCase();
    const targetCategories =
        cleanCat !== "all" && CATEGORY_REGISTRY[cleanCat]
            ? [cleanCat]
            : ["property", "experience", "service"];

    const mongoFilter = {};
    const statusFilter = buildStatusMongoFilter(status);
    if (statusFilter) mongoFilter.status = statusFilter;
    if (hostId && mongoose.Types.ObjectId.isValid(hostId)) {
        mongoFilter.host = new mongoose.Types.ObjectId(hostId);
    }

    if (dateFrom || dateTo) {
        const dateRange = {};
        if (dateFrom) {
            const fromD = new Date(dateFrom);
            if (!isNaN(fromD)) dateRange.$gte = fromD;
        }
        if (dateTo) {
            const toD = new Date(dateTo);
            if (!isNaN(toD)) {
                toD.setHours(23, 59, 59, 999);
                dateRange.$lte = toD;
            }
        }
        if (Object.keys(dateRange).length > 0) {
            mongoFilter.$or = [{ submittedAt: dateRange }, { createdAt: dateRange }];
        }
    }

    const perModelArrays = await Promise.all(
        targetCategories.map(async (catKey) => {
            const { model } = CATEGORY_REGISTRY[catKey];
            const docs = await model
                .find(mongoFilter)
                .populate("host", "name email profilePhoto hostProfile createdAt")
                .lean();
            return docs.map((d) => normalizeListingSummary(d, catKey));
        })
    );

    let items = perModelArrays.flat();

    if (q && q.trim()) {
        const term = q.trim().toLowerCase();
        items = items.filter(
            (item) =>
                item.title.toLowerCase().includes(term) ||
                item.location.toLowerCase().includes(term) ||
                item.subCategory.toLowerCase().includes(term) ||
                item.host.name.toLowerCase().includes(term) ||
                item.host.email.toLowerCase().includes(term)
        );
    }

    const dir = sortDir === "asc" ? 1 : -1;
    items.sort((a, b) => {
        if (sortBy === "title") return a.title.localeCompare(b.title) * dir;
        if (sortBy === "price") return (a.price - b.price) * dir;
        if (sortBy === "status") return a.status.localeCompare(b.status) * dir;
        const field = sortBy === "createdAt" ? "createdAt" : sortBy === "updatedAt" ? "updatedAt" : "submittedAt";
        const ta = new Date(a[field] || a.createdAt || 0).getTime();
        const tb = new Date(b[field] || b.createdAt || 0).getTime();
        return (ta - tb) * dir;
    });

    const total = items.length;
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 15));
    const totalPages = Math.max(1, Math.ceil(total / safeLimit));
    const safePage = Math.min(totalPages, Math.max(1, Number(page) || 1));
    const start = (safePage - 1) * safeLimit;
    const paginated = items.slice(start, start + safeLimit);

    return {
        items: paginated,
        pagination: {
            total,
            page: safePage,
            limit: safeLimit,
            totalPages,
        },
    };
}

export async function getSidebarBadgeCounts() {
    const pendingFilter = { status: buildStatusMongoFilter("pending_queue") };
    const suspendedFilter = { status: buildStatusMongoFilter(LISTING_STATUS.SUSPENDED) };

    const [
        pPending,
        ePending,
        sPending,
        pSuspended,
        eSuspended,
        sSuspended,
        pendingVerifications,
        openReports,
    ] = await Promise.all([
        Property.countDocuments(pendingFilter),
        Experience.countDocuments(pendingFilter),
        Service.countDocuments(pendingFilter),
        Property.countDocuments(suspendedFilter),
        Experience.countDocuments(suspendedFilter),
        Service.countDocuments(suspendedFilter),
        HostVerification.countDocuments({ status: { $in: ["PENDING", "UNDER_REVIEW", "ADDITIONAL_DOCS_REQUIRED"] } }),
        Report.countDocuments({ status: { $in: ["OPEN", "INVESTIGATING"] } }),
    ]);

    return {
        pendingApprovals: pPending + ePending + sPending,
        suspendedListings: pSuspended + eSuspended + sSuspended,
        pendingVerifications,
        openReports,
    };
}

export async function getOverviewAnalytics() {
    const [properties, experiences, services, totalHosts, pendingVerifications, openReports, recentAudits, recentHistory] =
        await Promise.all([
            Property.find({}).populate("host", "name email profilePhoto").lean(),
            Experience.find({}).populate("host", "name email profilePhoto").lean(),
            Service.find({}).populate("host", "name email profilePhoto").lean(),
            User.countDocuments({ role: "host", isActive: { $ne: false } }),
            HostVerification.countDocuments({ status: { $in: ["PENDING", "UNDER_REVIEW", "ADDITIONAL_DOCS_REQUIRED"] } }),
            Report.countDocuments({ status: { $in: ["OPEN", "INVESTIGATING"] } }),
            AuditLog.find({}).sort({ createdAt: -1 }).limit(10).populate("actor", "name email").lean(),
            ApprovalHistory.find({}).sort({ createdAt: -1 }).limit(60).lean(),
        ]);

    const allNormalized = [
        ...properties.map((d) => normalizeListingSummary(d, "property")),
        ...experiences.map((d) => normalizeListingSummary(d, "experience")),
        ...services.map((d) => normalizeListingSummary(d, "service")),
    ];

    const stats = {
        totalListings: allNormalized.length,
        pendingApprovals: 0,
        approvedListings: 0,
        rejectedListings: 0,
        publishedListings: 0,
        suspendedListings: 0,
        changesRequiredListings: 0,
        draftListings: 0,
        pendingHostVerifications: pendingVerifications,
        totalHosts,
        openReports,
    };

    const byCategory = {
        property: { total: properties.length, pending: 0, published: 0, approved: 0, suspended: 0 },
        experience: { total: experiences.length, pending: 0, published: 0, approved: 0, suspended: 0 },
        service: { total: services.length, pending: 0, published: 0, approved: 0, suspended: 0 },
    };

    for (const item of allNormalized) {
        const catStats = byCategory[item.category];
        if (PENDING_QUEUE_STATUSES.includes(item.status)) {
            stats.pendingApprovals++;
            catStats.pending++;
        } else if (item.status === LISTING_STATUS.APPROVED) {
            stats.approvedListings++;
            catStats.approved++;
        } else if (item.status === LISTING_STATUS.REJECTED) {
            stats.rejectedListings++;
        } else if (item.status === LISTING_STATUS.PUBLISHED) {
            stats.publishedListings++;
            catStats.published++;
        } else if (item.status === LISTING_STATUS.SUSPENDED) {
            stats.suspendedListings++;
            catStats.suspended++;
        } else if (item.status === LISTING_STATUS.CHANGES_REQUIRED) {
            stats.changesRequiredListings++;
        } else if (item.status === LISTING_STATUS.DRAFT) {
            stats.draftListings++;
        }
    }

    // 7-day approval & submission trend buckets from real DB dates
    const trends = [];
    const now = new Date();
    for (let i = 6; i >= 0; i--) {
        const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        const dayEnd = new Date(dayStart.getTime() + 86400000 - 1);
        const label = dayStart.toLocaleDateString("en-IN", { month: "short", day: "numeric" });

        const submitted = allNormalized.filter((item) => {
            const t = new Date(item.submittedAt || item.createdAt).getTime();
            return t >= dayStart.getTime() && t <= dayEnd.getTime();
        }).length;

        const approved = recentHistory.filter((h) => {
            const t = new Date(h.createdAt).getTime();
            return h.action === "APPROVED" && t >= dayStart.getTime() && t <= dayEnd.getTime();
        }).length;

        const rejected = recentHistory.filter((h) => {
            const t = new Date(h.createdAt).getTime();
            return (h.action === "REJECTED" || h.action === "CHANGES_REQUIRED") && t >= dayStart.getTime() && t <= dayEnd.getTime();
        }).length;

        trends.push({ label, submitted, approved, rejected });
    }

    const recentlySubmitted = [...allNormalized]
        .filter((i) => i.status !== LISTING_STATUS.DRAFT)
        .sort((a, b) => new Date(b.submittedAt || b.createdAt) - new Date(a.submittedAt || a.createdAt))
        .slice(0, 6);

    const latestPending = [...allNormalized]
        .filter((i) => PENDING_QUEUE_STATUSES.includes(i.status))
        .sort((a, b) => new Date(b.submittedAt || b.createdAt) - new Date(a.submittedAt || a.createdAt))
        .slice(0, 8);

    return {
        stats,
        byCategory,
        trends,
        recentActivities: recentAudits,
        recentlySubmitted,
        latestPending,
    };
}

export async function getFullListingReviewDetail(category, id) {
    const meta = getCategoryMeta(category);
    if (!meta || !mongoose.Types.ObjectId.isValid(id)) return null;

    const listing = await meta.model
        .findById(id)
        .populate("host", "name email phone profilePhoto role isApproved isEmailVerified isPhoneVerified hostProfile createdAt")
        .lean();

    if (!listing) return null;

    const hostId = listing.host?._id || listing.host;
    const [history, reports, hostVerification, otherProperties, otherExperiences, otherServices] = await Promise.all([
        ApprovalHistory.find({ listingCategory: meta.key, listingId: listing._id })
            .sort({ createdAt: -1 })
            .populate("admin", "name email")
            .populate("actor", "name email")
            .lean(),
        Report.find({ listingCategory: meta.key, listingId: listing._id }).sort({ createdAt: -1 }).lean(),
        hostId ? HostVerification.findOne({ host: hostId }).lean() : null,
        hostId ? Property.find({ host: hostId }).select("title status city pricePerNight photos createdAt").lean() : [],
        hostId ? Experience.find({ host: hostId }).select("title status category location pricePerGuest photos createdAt").lean() : [],
        hostId ? Service.find({ host: hostId }).select("title status category location pricePerGuest photos createdAt").lean() : [],
    ]);

    const hostPreviousListings = [
        ...otherProperties.map((p) => ({ _id: String(p._id), category: "property", title: p.title, status: normalizeListingStatus(p.status), createdAt: p.createdAt })),
        ...otherExperiences.map((e) => ({ _id: String(e._id), category: "experience", title: e.title || e.category, status: normalizeListingStatus(e.status), createdAt: e.createdAt })),
        ...otherServices.map((s) => ({ _id: String(s._id), category: "service", title: s.title || s.category, status: normalizeListingStatus(s.status), createdAt: s.createdAt })),
    ].filter((l) => l._id !== String(listing._id));

    const hostHistory = hostId
        ? await ApprovalHistory.find({ host: hostId, action: { $in: ["APPROVED", "REJECTED", "CHANGES_REQUIRED", "SUSPENDED"] } })
              .sort({ createdAt: -1 })
              .limit(12)
              .lean()
        : [];

    const normalized = normalizeListingSummary(listing, meta.key);
    const enrichedDetail = {
        ...normalized,
        raw:
            meta.key === "property"
                ? {
                      ...listing,
                      amenitiesList: amenitiesSchemaToArray(listing.amenities),
                  }
                : listing,
        verificationDocs: listing.verificationDocs || [],
        adminNotes: listing.adminNotes || "",
        hostDetail: listing.host
            ? {
                  _id: String(listing.host._id),
                  name: listing.host.name,
                  email: listing.host.email,
                  phone: listing.host.phone || listing.host.hostProfile?.phone || "",
                  profilePhoto: listing.host.profilePhoto || null,
                  createdAt: listing.host.createdAt,
                  isEmailVerified: listing.host.isEmailVerified,
                  isPhoneVerified: listing.host.isPhoneVerified,
                  identityVerificationStatus:
                      hostVerification?.status || listing.host.hostProfile?.identityVerificationStatus || "unverified",
                  previousListings: hostPreviousListings,
                  approvalHistory: hostHistory,
              }
            : null,
        approvalHistory: history,
        reports,
        hostVerification,
    };

    return enrichedDetail;
}

export async function writeAuditLog({ req, actorUser, action, targetType, targetId, targetLabel, summary, details = {} }) {
    try {
        await AuditLog.create({
            actor: actorUser._id,
            actorEmail: actorUser.email,
            actorRole: actorUser.role || "admin",
            action,
            targetType,
            targetId: String(targetId),
            targetLabel: targetLabel || "",
            summary,
            details,
            ipAddress: req?.ip || req?.headers?.["x-forwarded-for"] || "",
            userAgent: req?.headers?.["user-agent"] || "",
        });
    } catch (err) {
        console.error("[AuditLog] Write failed:", err.message);
    }
}

export async function notifyUser({ recipientId, recipientRole = "host", type, title, message, link = "", meta = {}, emailPayload = null }) {
    try {
        if (!recipientId) return;
        const notif = await Notification.create({
            recipient: recipientId,
            recipientRole,
            type,
            title,
            message,
            link,
            meta,
        });
        try {
            io?.to(`user_${recipientId}`)?.emit("staynest_notification", {
                _id: String(notif._id),
                type,
                title,
                message,
                link,
                createdAt: notif.createdAt,
            });
        } catch {}

        if (emailPayload) {
            const settings = await getGlobalAdminSettings();
            if (settings.emailNotificationsEnabled) {
                await sendModerationEmail(emailPayload);
            }
        }
    } catch (err) {
        console.error("[Notification] Failed:", err.message);
    }
}

export async function executeModerationTransition({
    category,
    id,
    targetStatus,
    adminUser,
    req,
    reason = "",
    adminNotes = "",
    requestedChanges = [],
    restoreTarget = null,
}) {
    const meta = getCategoryMeta(category);
    if (!meta || !mongoose.Types.ObjectId.isValid(id)) {
        const err = new Error("Invalid listing category or ID.");
        err.statusCode = 400;
        throw err;
    }

    const doc = await meta.model.findById(id).populate("host", "name email");
    if (!doc) {
        const err = new Error("Listing not found.");
        err.statusCode = 404;
        throw err;
    }

    const fromStatus = normalizeListingStatus(doc.status);
    let resolvedTarget = normalizeListingStatus(targetStatus);

    if (restoreTarget && fromStatus === LISTING_STATUS.SUSPENDED) {
        const pre = doc.preSuspensionStatus ? normalizeListingStatus(doc.preSuspensionStatus) : LISTING_STATUS.APPROVED;
        resolvedTarget = pre === LISTING_STATUS.PUBLISHED ? LISTING_STATUS.PUBLISHED : LISTING_STATUS.APPROVED;
    }

    const check = canTransitionStatus(fromStatus, resolvedTarget, "admin");
    if (!check.allowed) {
        const err = new Error(check.reason);
        err.statusCode = 400;
        throw err;
    }

    const settings = await getGlobalAdminSettings();
    if (
        resolvedTarget === LISTING_STATUS.APPROVED &&
        settings.requireDocumentVerificationBeforeApproval &&
        Array.isArray(doc.verificationDocs) &&
        doc.verificationDocs.length > 0 &&
        doc.verificationDocs.some((d) => d.status !== "VERIFIED")
    ) {
        const err = new Error("All attached verification documents must be marked VERIFIED before approving.");
        err.statusCode = 400;
        throw err;
    }

    if (resolvedTarget === LISTING_STATUS.REJECTED && !String(reason || "").trim()) {
        const err = new Error("A rejection reason is required.");
        err.statusCode = 400;
        throw err;
    }

    if (resolvedTarget === LISTING_STATUS.SUSPENDED && !String(reason || "").trim()) {
        const err = new Error("A suspension reason is required.");
        err.statusCode = 400;
        throw err;
    }

    const normalizedChanges = Array.isArray(requestedChanges)
        ? requestedChanges
              .map((c) =>
                  typeof c === "string"
                      ? { field: "General", message: c.trim(), resolved: false }
                      : { field: (c.field || "General").trim(), message: String(c.message || "").trim(), resolved: false }
              )
              .filter((c) => c.message.length > 0)
        : [];

    if (resolvedTarget === LISTING_STATUS.CHANGES_REQUIRED && normalizedChanges.length === 0) {
        const err = new Error("Please specify at least one requested change.");
        err.statusCode = 400;
        throw err;
    }

    const now = new Date();
    doc.status = resolvedTarget;
    doc.reviewedBy = adminUser._id;
    doc.reviewedAt = now;
    if (adminNotes !== undefined && adminNotes !== null && String(adminNotes).trim()) {
        doc.adminNotes = String(adminNotes).trim();
    }

    let historyAction = "UNDER_REVIEW";
    let notifType = "LISTING_APPROVED";
    let notifTitle = "";
    let notifMsg = "";
    const title = doc.title || `${meta.label} Listing`;

    if (resolvedTarget === LISTING_STATUS.UNDER_REVIEW) {
        historyAction = "UNDER_REVIEW";
    } else if (resolvedTarget === LISTING_STATUS.APPROVED) {
        doc.approvedBy = adminUser._id;
        doc.approvedAt = now;
        doc.rejectionReason = null;
        doc.requestedChanges = [];
        historyAction = fromStatus === LISTING_STATUS.SUSPENDED ? "RESTORED" : "APPROVED";
        notifType = fromStatus === LISTING_STATUS.SUSPENDED ? "LISTING_RESTORED" : "LISTING_APPROVED";
        notifTitle = fromStatus === LISTING_STATUS.SUSPENDED ? "Listing restored" : "Listing approved!";
        notifMsg =
            fromStatus === LISTING_STATUS.SUSPENDED
                ? `Your listing "${title}" has been restored and is eligible for publication.`
                : `Your listing "${title}" passed moderation review. You can now publish it from Host Listings.`;
        if (fromStatus === LISTING_STATUS.SUSPENDED) {
            doc.suspensionReason = null;
            doc.restoredBy = adminUser._id;
            doc.restoredAt = now;
            doc.preSuspensionStatus = null;
        }
    } else if
     (resolvedTarget === LISTING_STATUS.PUBLISHED && fromStatus === LISTING_STATUS.SUSPENDED) {
        doc.suspensionReason = null;
        doc.restoredBy = adminUser._id;
        doc.restoredAt = now;
        doc.preSuspensionStatus = null;
        historyAction = "RESTORED";
        notifType = "LISTING_RESTORED";
        notifTitle = "Listing restored & live";
        notifMsg = `Your listing "${title}" has been restored and is visible to guests again.`;
    } else if (resolvedTarget === LISTING_STATUS.REJECTED) {
        doc.rejectionReason = String(reason).trim();
        historyAction = "REJECTED";
        notifType = "LISTING_REJECTED";
        notifTitle = "Listing requires review / rejected";
        notifMsg = `Your listing "${title}" was not approved. Reason: ${doc.rejectionReason}`;
    } else if (resolvedTarget === LISTING_STATUS.CHANGES_REQUIRED) {
        doc.requestedChanges = normalizedChanges;
        doc.rejectionReason = String(reason || "").trim() || null;
        historyAction = "CHANGES_REQUIRED";
        notifType = "CHANGES_REQUIRED";
        notifTitle = "Changes requested on your listing";
        notifMsg = `Admin requested ${normalizedChanges.length} update(s) for "${title}" before approval.`;
    } else if (resolvedTarget === LISTING_STATUS.SUSPENDED) {
        doc.preSuspensionStatus = fromStatus;
        doc.suspensionReason = String(reason).trim();
        doc.suspendedBy = adminUser._id;
        doc.suspendedAt = now;
        historyAction = "SUSPENDED";
        notifType = "LISTING_SUSPENDED";
        notifTitle = "Listing suspended";
        notifMsg = `Your listing "${title}" has been suspended. Reason: ${doc.suspensionReason}`;
    }

    await doc.save();

    await ApprovalHistory.create({
        listingId: doc._id,
        listingCategory: meta.key,
        listingTitle: title,
        host: doc.host?._id || doc.host,
        admin: adminUser._id,
        actor: adminUser._id,
        actorRole: "admin",
        action: historyAction,
        fromStatus,
        toStatus: resolvedTarget,
        reason: String(reason || "").trim(),
        adminNotes: String(adminNotes || "").trim(),
        requestedChanges: normalizedChanges,
        reviewVersion: doc.reviewVersion || 1,
    });

    await writeAuditLog({
        req,
        actorUser: adminUser,
        action: `LISTING_${historyAction}`,
        targetType: meta.key,
        targetId: doc._id,
        targetLabel: title,
        summary: `Changed ${meta.label} "${title}" from ${fromStatus} to ${resolvedTarget}`,
        details: { fromStatus, toStatus: resolvedTarget, reason, requestedChanges: normalizedChanges },
    });

    if (notifTitle && doc.host) {
        const hostId = doc.host._id || doc.host;
        const hostEmail = doc.host.email || "";
        const hostName = doc.host.name || "Host";
        await notifyUser({
            recipientId: hostId,
            recipientRole: "host",
            type: notifType,
            title: notifTitle,
            message: notifMsg,
            link: "/host/listings",
            meta: { listingCategory: meta.key, listingId: String(doc._id), status: resolvedTarget },
            emailPayload: hostEmail
                ? {
                      toEmail: hostEmail,
                      userName: hostName,
                      subject: `StayNest Moderation Update: ${title}`,
                      headline: notifTitle,
                      bodyText: notifMsg,
                      reason: String(reason || "").trim(),
                      requestedChanges: normalizedChanges,
                  }
                : null,
        });
    }

    return doc;
}
