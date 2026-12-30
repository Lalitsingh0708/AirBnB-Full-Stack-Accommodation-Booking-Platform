import fs from "fs";
import mongoose from "mongoose";
import Property from "../models/Property.js";
import Experience from "../models/Experience.js";
import Service from "../models/Service.js";
import User from "../models/User.js";
import ApprovalHistory from "../models/ApprovalHistory.js";
import HostVerification from "../models/HostVerification.js";
import Notification from "../models/Notification.js";
import { getGlobalAdminSettings } from "../models/AdminSettings.js";
import { LISTING_STATUS, canTransitionStatus, normalizeListingStatus } from "../utils/listingStatus.js";
import { buildDocMetadata, resolvePrivateDocPath } from "../utils/privateStorage.js";
import { getCategoryMeta, notifyUser } from "../services/adminService.js";
import { notifyAdmins } from "../services/listingSyncService.js";

async function findOwnedListingByAnyId(category, id, hostUserId) {
    const meta = getCategoryMeta(category);
    if (!meta) return { error: "Invalid listing category", statusCode: 400 };

    let listing = null;
    if (meta.key === "property") {
        listing = await Property.findOne({ legacyHomeId: String(id).trim() });
    }
    if (!listing && mongoose.Types.ObjectId.isValid(id)) {
        listing = await meta.model.findById(id);
    }
    if (!listing) return { error: "Listing not found", statusCode: 404 };
    if (String(listing.host) !== String(hostUserId)) {
        return { error: "Unauthorized: you do not own this listing", statusCode: 403 };
    }
    return { meta, listing };
}

// POST /host/listings/:category/:id/publish — Host publishes an APPROVED listing
export const postHostPublishListing = async (req, res) => {
    try {
        const { category, id } = req.params;
        const found = await findOwnedListingByAnyId(category, id, req.user._id);
        if (found.error) return res.status(found.statusCode).json({ success: false, message: found.error });

        const { meta, listing } = found;
        const current = normalizeListingStatus(listing.status);
        const check = canTransitionStatus(current, LISTING_STATUS.PUBLISHED, "host");
        if (!check.allowed) {
            return res.status(400).json({
                success: false,
                message: "Only administrator-approved listings can be published.",
            });
        }

        listing.status = LISTING_STATUS.PUBLISHED;
        listing.publishedAt = new Date();
        await listing.save();

        await ApprovalHistory.create({
            listingId: listing._id,
            listingCategory: meta.key,
            listingTitle: listing.title || meta.label,
            host: req.user._id,
            actor: req.user._id,
            actorRole: "host",
            action: "PUBLISHED",
            fromStatus: current,
            toStatus: LISTING_STATUS.PUBLISHED,
            reason: "Host published approved listing.",
            reviewVersion: listing.reviewVersion || 1,
        });

        return res.json({
            success: true,
            status: listing.status,
            message: "Your listing is now published and live on StayNest!",
        });
    } catch (err) {
        console.error("Error in postHostPublishListing:", err);
        return res.status(500).json({ success: false, message: "Failed to publish listing." });
    }
};

// POST /host/listings/:category/:id/resubmit — Host resubmits after CHANGES_REQUIRED/REJECTED/DRAFT
export const postHostResubmitListing = async (req, res) => {
    try {
        const { category, id } = req.params;
        const found = await findOwnedListingByAnyId(category, id, req.user._id);
        if (found.error) return res.status(found.statusCode).json({ success: false, message: found.error });

        const { meta, listing } = found;
        const current = normalizeListingStatus(listing.status);
        const check = canTransitionStatus(current, LISTING_STATUS.PENDING, "host");
        if (!check.allowed) {
            return res.status(400).json({ success: false, message: check.reason });
        }

        listing.status = LISTING_STATUS.PENDING;
        listing.submittedAt = new Date();
        listing.reviewVersion = (listing.reviewVersion || 1) + 1;
        if (Array.isArray(listing.requestedChanges)) {
            listing.requestedChanges = listing.requestedChanges.map((c) => ({ ...c.toObject?.() || c, resolved: true }));
        }
        await listing.save();

        await ApprovalHistory.create({
            listingId: listing._id,
            listingCategory: meta.key,
            listingTitle: listing.title || meta.label,
            host: req.user._id,
            actor: req.user._id,
            actorRole: "host",
            action: "RESUBMITTED",
            fromStatus: current,
            toStatus: LISTING_STATUS.PENDING,
            reason: String(req.body?.note || "Host updated listing and resubmitted for approval.").trim(),
            reviewVersion: listing.reviewVersion,
        });

        await notifyAdmins({
            type: "LISTING_SUBMITTED",
            title: "Listing resubmitted for review",
            message: `${req.user.name} resubmitted "${listing.title || meta.label}" (v${listing.reviewVersion}).`,
            link: `/admin/listings/${meta.key}/${listing._id}`,
            meta: { listingCategory: meta.key, listingId: String(listing._id) },
        });

        return res.json({
            success: true,
            status: listing.status,
            message: "Listing resubmitted for administrator review.",
        });
    } catch (err) {
        console.error("Error in postHostResubmitListing:", err);
        return res.status(500).json({ success: false, message: "Failed to resubmit listing." });
    }
};

// POST /host/listings/:category/:id/documents — Upload private supporting verification document
export const postHostUploadListingDocument = async (req, res) => {
    try {
        const { category, id } = req.params;
        const found = await findOwnedListingByAnyId(category, id, req.user._id);
        if (found.error) return res.status(found.statusCode).json({ success: false, message: found.error });
        if (!req.file) return res.status(400).json({ success: false, message: "No document uploaded." });

        const docMeta = buildDocMetadata(
            req.file,
            req.user._id,
            req.body?.docType || "OTHER",
            req.body?.label || req.file.originalname
        );
        found.listing.verificationDocs.push(docMeta);
        await found.listing.save();

        return res.json({ success: true, document: docMeta });
    } catch (err) {
        console.error("Error in postHostUploadListingDocument:", err);
        return res.status(500).json({ success: false, message: "Failed to upload verification document." });
    }
};

// GET /host/listings/:category/:id/documents/:docId — Owner-only view of private doc
export const getHostListingDocument = async (req, res) => {
    try {
        const { category, id, docId } = req.params;
        const found = await findOwnedListingByAnyId(category, id, req.user._id);
        if (found.error) return res.status(found.statusCode).json({ success: false, message: found.error });

        const docItem = found.listing.verificationDocs.find((d) => d.docId === docId);
        if (!docItem) return res.status(404).json({ success: false, message: "Document not found." });

        if (docItem.storageKey && docItem.storageKey.startsWith("http")) {
            return res.redirect(docItem.storageKey);
        }

        const absPath = resolvePrivateDocPath(docItem.storageKey);
        if (!absPath || !fs.existsSync(absPath)) {
            return res.status(404).json({ success: false, message: "Document file not found." });
        }

        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "private, no-store");
        res.setHeader("Content-Type", docItem.mimeType || "application/octet-stream");
        return fs.createReadStream(absPath).pipe(res);
    } catch (err) {
        console.error("Error serving host listing document:", err);
        return res.status(500).json({ success: false, message: "Unable to read document." });
    }
};

// GET /host/verification — Render Host KYC Identity Verification submission page
export const getHostVerificationPage = async (req, res) => {
    try {
        const verification = await HostVerification.findOne({ host: req.user._id }).lean();
        return res.render("host/verifyIdentity.ejs", {
            currentPage: "host-listings",
            isHostNav: true,
            user: req.user,
            verification,
        });
    } catch (err) {
        console.error("Error loading host verification page:", err);
        return res.redirect("/host/listings");
    }
};

// POST /host/verification/submit — Upload host identity KYC documents privately
export const postHostVerificationSubmit = async (req, res) => {
    try {
        const { fullLegalName, documentType = "PASSPORT", documentNumber = "" } = req.body || {};
        if (!fullLegalName || !String(fullLegalName).trim()) {
            return res.status(400).json({ success: false, message: "Full legal name is required." });
        }
        if (!req.files || req.files.length === 0) {
            return res.status(400).json({ success: false, message: "Please upload at least one identity document (PDF/JPG/PNG)." });
        }

        const cleanNum = String(documentNumber || "").replace(/\s+/g, "");
        const masked = cleanNum.length > 4 ? `${"X".repeat(cleanNum.length - 4)}${cleanNum.slice(-4)}` : cleanNum;
        const newDocs = req.files.map((f) => buildDocMetadata(f, req.user._id, "IDENTITY_PROOF", `${documentType} - ${f.originalname}`));

        let hv = await HostVerification.findOne({ host: req.user._id });
        if (hv) {
            hv.attemptNumber = (hv.attemptNumber || 1) + 1;
            hv.status = "PENDING";
            hv.fullLegalName = String(fullLegalName).trim();
            hv.documentType = documentType;
            if (masked) hv.documentNumberMasked = masked;
            hv.documents.push(...newDocs);
            hv.submittedAt = new Date();
            hv.rejectionReason = "";
            hv.requestedDocumentsNote = "";
            await hv.save();
        } else {
            hv = await HostVerification.create({
                host: req.user._id,
                status: "PENDING",
                fullLegalName: String(fullLegalName).trim(),
                documentType,
                documentNumberMasked: masked,
                documents: newDocs,
                attemptNumber: 1,
                submittedAt: new Date(),
            });
        }

        await User.findByIdAndUpdate(req.user._id, {
            $set: { "hostProfile.identityVerificationStatus": "pending" },
        });

        await notifyAdmins({
            type: "VERIFICATION_SUBMITTED",
            title: "Host identity verification submitted",
            message: `${req.user.name} submitted KYC documents for review.`,
            link: "/admin/verifications",
            meta: { hostVerificationId: String(hv._id), hostId: String(req.user._id) },
        });

        return res.json({ success: true, verification: hv, message: "Verification submitted for Trust & Safety review." });
    } catch (err) {
        console.error("Error submitting host verification:", err);
        return res.status(500).json({ success: false, message: err.message || "Failed to submit verification." });
    }
};

// GET /host/notifications & POST /host/notifications/read-all
export const getHostNotificationsApi = async (req, res) => {
    try {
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

export const postHostNotificationsReadAllApi = async (req, res) => {
    try {
        await Notification.updateMany({ recipient: req.user._id, read: false }, { $set: { read: true, readAt: new Date() } });
        return res.json({ success: true });
    } catch (err) {
        return res.status(500).json({ success: false, message: "Failed to mark notifications as read." });
    }
};

export async function handleSignificantListingEdit(listingDoc, category, actorUser, prevStatus) {
    const settings = await getGlobalAdminSettings();
    const flagMap = {
        experience: settings.reReviewOnSignificantExperienceEdit,
        service: settings.reReviewOnSignificantServiceEdit,
    };
    const enabled = flagMap[category];
    if (enabled && [LISTING_STATUS.APPROVED, LISTING_STATUS.PUBLISHED].includes(prevStatus)) {
        listingDoc.status = LISTING_STATUS.PENDING;
        listingDoc.submittedAt = new Date();
        listingDoc.reviewVersion = (listingDoc.reviewVersion || 1) + 1;
        await listingDoc.save();

        await ApprovalHistory.create({
            listingId: listingDoc._id,
            listingCategory: category,
            listingTitle: listingDoc.title || category,
            host: listingDoc.host,
            actor: actorUser._id,
            actorRole: "host",
            action: "RE_REVIEW_TRIGGERED",
            fromStatus: prevStatus,
            toStatus: LISTING_STATUS.PENDING,
            reason: `Significant ${category} changes triggered re-review.`,
            reviewVersion: listingDoc.reviewVersion,
        });

        await notifyAdmins({
            type: "LISTING_SUBMITTED",
            title: `Edited ${category} requires re-review`,
            message: `${actorUser.name} edited "${listingDoc.title || category}". Re-approval required.`,
            link: `/admin/listings/${category}/${listingDoc._id}`,
            meta: { listingCategory: category, listingId: String(listingDoc._id) },
        });
        return true;
    }
    return false;
}

export async function recordHostSubmissionHistory(listingDoc, category, hostUser) {
    await ApprovalHistory.create({
        listingId: listingDoc._id,
        listingCategory: category,
        listingTitle: listingDoc.title || category,
        host: hostUser._id,
        actor: hostUser._id,
        actorRole: "host",
        action: "SUBMITTED",
        fromStatus: LISTING_STATUS.DRAFT,
        toStatus: LISTING_STATUS.PENDING,
        reason: `Host submitted ${category} for approval.`,
        reviewVersion: listingDoc.reviewVersion || 1,
    });

    await notifyAdmins({
        type: "LISTING_SUBMITTED",
        title: `New ${category} pending approval`,
        message: `${hostUser.name} submitted "${listingDoc.title || category}" for moderation review.`,
        link: `/admin/listings/${category}/${listingDoc._id}`,
        meta: { listingCategory: category, listingId: String(listingDoc._id) },
    });
}
