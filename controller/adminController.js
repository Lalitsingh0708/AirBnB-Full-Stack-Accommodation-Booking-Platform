import fs from "fs";
import mongoose from "mongoose";
import User from "../models/User.js";
import Property from "../models/Property.js";
import Experience from "../models/Experience.js";
import Service from "../models/Service.js";
import ApprovalHistory from "../models/ApprovalHistory.js";
import HostVerification from "../models/HostVerification.js";
import Report from "../models/Report.js";
import AuditLog from "../models/AuditLog.js";
import Notification from "../models/Notification.js";
import { getGlobalAdminSettings } from "../models/AdminSettings.js";
import { resolvePrivateDocPath } from "../utils/privateStorage.js";
import { LISTING_STATUS } from "../utils/listingStatus.js";
import {
    CATEGORY_REGISTRY,
    executeModerationTransition,
    getCategoryMeta,
    getFullListingReviewDetail,
    getOverviewAnalytics,
    getSidebarBadgeCounts,
    notifyUser,
    queryUnifiedListings,
    writeAuditLog,
} from "../services/adminService.js";

function handleAdminError(res, err, fallbackMsg = "Server error processing admin request.") {
    const code = err.statusCode || 500;
    if (code >= 500) console.error("[AdminController]", err);
    return res.status(code).json({ success: false, message: err.message || fallbackMsg });
}

async function renderAdminPage(req, res, view, { activeNav, pageTitle, extra = {} }) {
    try {
        const badgeCounts = await getSidebarBadgeCounts();
        res.render("admin/layout.ejs", {
            view,
            activeNav,
            pageTitle,
            user: req.user,
            badgeCounts,
            ...extra,
        });
    } catch (err) {
        console.error("[AdminController] Render error:", err);
        res.status(500).render("01_404.ejs", { message: "Unable to load admin workspace." });
    }
}

// ── Admin SSR Page Routes ───────────────────────────────────────────────────
export const getAdminOverviewPage = (req, res) =>
    renderAdminPage(req, res, "overview", { activeNav: "overview", pageTitle: "Executive Overview" });

export const getAdminPendingPage = (req, res) =>
    renderAdminPage(req, res, "pending", {
        activeNav: "pending",
        pageTitle: "Pending Approvals",
        extra: { presetCategory: "all" },
    });

export const getAdminAllListingsPage = (req, res) =>
    renderAdminPage(req, res, "listings", {
        activeNav: "listings",
        pageTitle: "All Listings",
        extra: { presetCategory: "all", presetStatus: "all" },
    });

export const getAdminPropertiesPage = (req, res) =>
    renderAdminPage(req, res, "listings", {
        activeNav: "properties",
        pageTitle: "Properties",
        extra: { presetCategory: "property", presetStatus: "all" },
    });

export const getAdminExperiencesPage = (req, res) =>
    renderAdminPage(req, res, "listings", {
        activeNav: "experiences",
        pageTitle: "Experiences",
        extra: { presetCategory: "experience", presetStatus: "all" },
    });

export const getAdminServicesPage = (req, res) =>
    renderAdminPage(req, res, "listings", {
        activeNav: "services",
        pageTitle: "Services",
        extra: { presetCategory: "service", presetStatus: "all" },
    });

export const getAdminSuspendedPage = (req, res) =>
    renderAdminPage(req, res, "listings", {
        activeNav: "suspended",
        pageTitle: "Suspended Listings",
        extra: { presetCategory: "all", presetStatus: LISTING_STATUS.SUSPENDED },
    });

export const getAdminListingDetailPage = async (req, res) => {
    const { category, id } = req.params;
    const detail = await getFullListingReviewDetail(category, id);
    if (!detail) {
        return res.status(404).render("01_404.ejs", { message: "Listing not found for moderation review." });
    }
    return renderAdminPage(req, res, "listing-detail", {
        activeNav: category === "property" ? "properties" : category === "experience" ? "experiences" : "services",
        pageTitle: "Listing Moderation Review",
        extra: { listingCategory: category, listingId: id, initialDetail: detail },
    });
};

export const getAdminVerificationsPage = (req, res) =>
    renderAdminPage(req, res, "verifications", { activeNav: "verifications", pageTitle: "Host Verification" });

export const getAdminReportsPage = (req, res) =>
    renderAdminPage(req, res, "reports", { activeNav: "reports", pageTitle: "Reports & Complaints" });

export const getAdminAuditLogsPage = (req, res) =>
    renderAdminPage(req, res, "audit-logs", { activeNav: "audit-logs", pageTitle: "Audit Logs" });

export const getAdminSettingsPage = (req, res) =>
    renderAdminPage(req, res, "settings", { activeNav: "settings", pageTitle: "Moderation Settings" });

// ── Admin JSON API Endpoints ────────────────────────────────────────────────
export const getSidebarCountsApi = async (_req, res) => {
    try {
        const counts = await getSidebarBadgeCounts();
        return res.json({ success: true, counts });
    } catch (err) {
        return handleAdminError(res, err);
    }
};

export const getOverviewApi = async (_req, res) => {
    try {
        const data = await getOverviewAnalytics();
        return res.json({ success: true, ...data });
    } catch (err) {
        return handleAdminError(res, err);
    }
};

export const getGlobalSearchApi = async (req, res) => {
    try {
        const q = String(req.query.q || "").trim();
        if (!q) return res.json({ success: true, listings: [], hosts: [], reports: [] });

        const regex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
        const [listingsRes, hosts, reports] = await Promise.all([
            queryUnifiedListings({ q, limit: 6, page: 1 }),
            User.find({ role: "host", $or: [{ name: regex }, { email: regex }] })
                .select("name email hostProfile.identityVerificationStatus")
                .limit(5)
                .lean(),
            Report.find({ $or: [{ listingTitle: regex }, { description: regex }] })
                .select("listingTitle reasonCategory status severity createdAt")
                .limit(5)
                .lean(),
        ]);

        return res.json({ success: true, listings: listingsRes.items, hosts, reports });
    } catch (err) {
        return handleAdminError(res, err);
    }
};

export const getAdminNotificationsApi = async (req, res) => {
    try {
        const notifications = await Notification.find({ recipient: req.user._id })
            .sort({ createdAt: -1 })
            .limit(20)
            .lean();
        const unreadCount = notifications.filter((n) => !n.read).length;
        return res.json({ success: true, unreadCount, notifications });
    } catch (err) {
        return handleAdminError(res, err);
    }
};

export const postMarkAdminNotificationsReadApi = async (req, res) => {
    try {
        await Notification.updateMany(
            { recipient: req.user._id, read: false },
            { $set: { read: true, readAt: new Date() } }
        );
        return res.json({ success: true });
    } catch (err) {
        return handleAdminError(res, err);
    }
};

export const getListingsApi = async (req, res) => {
    try {
        const result = await queryUnifiedListings({
            category: req.query.category || "all",
            status: req.query.status || "all",
            hostId: req.query.hostId || "",
            q: req.query.q || "",
            dateFrom: req.query.dateFrom || "",
            dateTo: req.query.dateTo || "",
            sortBy: req.query.sortBy || "submittedAt",
            sortDir: req.query.sortDir || "desc",
            page: req.query.page || 1,
            limit: req.query.limit || 15,
        });
        return res.json({ success: true, ...result });
    } catch (err) {
        return handleAdminError(res, err);
    }
};

export const getHostsFilterListApi = async (_req, res) => {
    try {
        const hosts = await User.find({ role: "host" }).select("name email").sort({ name: 1 }).lean();
        return res.json({ success: true, hosts });
    } catch (err) {
        return handleAdminError(res, err);
    }
};

export const getListingDetailApi = async (req, res) => {
    try {
        const detail = await getFullListingReviewDetail(req.params.category, req.params.id);
        if (!detail) return res.status(404).json({ success: false, message: "Listing not found." });
        return res.json({ success: true, detail });
    } catch (err) {
        return handleAdminError(res, err);
    }
};

export const postListingUnderReviewApi = async (req, res) => {
    try {
        const updated = await executeModerationTransition({
            category: req.params.category,
            id: req.params.id,
            targetStatus: LISTING_STATUS.UNDER_REVIEW,
            adminUser: req.user,
            req,
            adminNotes: req.body?.adminNotes || "",
        });
        return res.json({ success: true, status: updated.status });
    } catch (err) {
        return handleAdminError(res, err);
    }
};

export const postListingApproveApi = async (req, res) => {
    try {
        const updated = await executeModerationTransition({
            category: req.params.category,
            id: req.params.id,
            targetStatus: LISTING_STATUS.APPROVED,
            adminUser: req.user,
            req,
            reason: req.body?.notes || "Passed StayNest moderation checks.",
            adminNotes: req.body?.adminNotes || "",
        });
        return res.json({ success: true, status: updated.status, message: "Listing approved successfully." });
    } catch (err) {
        return handleAdminError(res, err);
    }
};

export const postListingRejectApi = async (req, res) => {
    try {
        const updated = await executeModerationTransition({
            category: req.params.category,
            id: req.params.id,
            targetStatus: LISTING_STATUS.REJECTED,
            adminUser: req.user,
            req,
            reason: req.body?.reason,
            adminNotes: req.body?.adminNotes || "",
        });
        return res.json({ success: true, status: updated.status, message: "Listing rejected and host notified." });
    } catch (err) {
        return handleAdminError(res, err);
    }
};

export const postListingRequestChangesApi = async (req, res) => {
    try {
        const updated = await executeModerationTransition({
            category: req.params.category,
            id: req.params.id,
            targetStatus: LISTING_STATUS.CHANGES_REQUIRED,
            adminUser: req.user,
            req,
            reason: req.body?.summary || "",
            adminNotes: req.body?.adminNotes || "",
            requestedChanges: req.body?.changes || [],
        });
        return res.json({ success: true, status: updated.status, message: "Requested changes sent to host." });
    } catch (err) {
        return handleAdminError(res, err);
    }
};

export const postListingSuspendApi = async (req, res) => {
    try {
        const updated = await executeModerationTransition({
            category: req.params.category,
            id: req.params.id,
            targetStatus: LISTING_STATUS.SUSPENDED,
            adminUser: req.user,
            req,
            reason: req.body?.reason,
            adminNotes: req.body?.adminNotes || "",
        });
        return res.json({ success: true, status: updated.status, message: "Listing suspended immediately." });
    } catch (err) {
        return handleAdminError(res, err);
    }
};

export const postListingRestoreApi = async (req, res) => {
    try {
        const updated = await executeModerationTransition({
            category: req.params.category,
            id: req.params.id,
            targetStatus: LISTING_STATUS.APPROVED,
            adminUser: req.user,
            req,
            reason: req.body?.reason || "Suspension lifted by administrator.",
            adminNotes: req.body?.adminNotes || "",
            restoreTarget: true,
        });
        return res.json({ success: true, status: updated.status, message: "Listing restored successfully." });
    } catch (err) {
        return handleAdminError(res, err);
    }
};

// ── Secure Document Preview, Download & Status Verification ─────────────────
async function locateVerificationDocument(targetType, targetId, docId) {
    if (!mongoose.Types.ObjectId.isValid(targetId)) return null;

    if (targetType === "host_verification") {
        const hv = await HostVerification.findById(targetId);
        if (!hv) return null;
        const docItem = hv.documents.find((d) => d.docId === docId);
        return docItem ? { container: hv, docItem, isListing: false } : null;
    }

    const meta = getCategoryMeta(targetType);
    if (!meta) return null;
    const listing = await meta.model.findById(targetId);
    if (!listing) return null;
    const docItem = listing.verificationDocs.find((d) => d.docId === docId);
    return docItem ? { container: listing, docItem, isListing: true, meta } : null;
}

export const servePrivateDocumentApi = (mode = "preview") => async (req, res) => {
    try {
        const { targetType, targetId, docId } = req.params;
        const found = await locateVerificationDocument(targetType, targetId, docId);
        if (!found) return res.status(404).json({ success: false, message: "Document not found." });

        const storageKey = found.docItem.storageKey;
        if (storageKey && storageKey.startsWith("http")) {
            return res.redirect(storageKey);
        }

        const absPath = resolvePrivateDocPath(storageKey);
        if (!absPath || !fs.existsSync(absPath)) {
            return res.status(404).json({ success: false, message: "Document file missing from private storage." });
        }

        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "private, no-store");
        res.setHeader("Content-Type", found.docItem.mimeType || "application/octet-stream");

        const safeName = String(found.docItem.originalName || "document").replace(/["\r\n]/g, "");
        if (mode === "download") {
            res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
        } else {
            res.setHeader("Content-Disposition", `inline; filename="${safeName}"`);
        }

        return fs.createReadStream(absPath).pipe(res);
    } catch (err) {
        return handleAdminError(res, err);
    }
};

export const patchDocumentStatusApi = async (req, res) => {
    try {
        const { targetType, targetId, docId } = req.params;
        const { status, adminNote = "" } = req.body || {};
        if (!["PENDING", "VERIFIED", "REQUIRES_ATTENTION"].includes(status)) {
            return res.status(400).json({ success: false, message: "Invalid document verification status." });
        }

        const found = await locateVerificationDocument(targetType, targetId, docId);
        if (!found) return res.status(404).json({ success: false, message: "Document not found." });

        found.docItem.status = status;
        found.docItem.adminNote = String(adminNote || "").trim();
        found.docItem.verifiedBy = req.user._id;
        found.docItem.verifiedAt = new Date();
        await found.container.save();

        if (found.isListing) {
            await ApprovalHistory.create({
                listingId: found.container._id,
                listingCategory: found.meta.key,
                listingTitle: found.container.title || found.meta.label,
                host: found.container.host,
                admin: req.user._id,
                actor: req.user._id,
                actorRole: "admin",
                action: status === "VERIFIED" ? "DOC_VERIFIED" : "DOC_FLAGGED",
                fromStatus: found.container.status,
                toStatus: found.container.status,
                reason: `Document "${found.docItem.label}" marked ${status}`,
                adminNotes: found.docItem.adminNote,
                reviewVersion: found.container.reviewVersion || 1,
            });
        }

        await writeAuditLog({
            req,
            actorUser: req.user,
            action: "DOCUMENT_STATUS_UPDATED",
            targetType: "document",
            targetId: docId,
            targetLabel: found.docItem.label,
            summary: `Marked document "${found.docItem.label}" as ${status}`,
            details: { targetType, targetId, status, adminNote: found.docItem.adminNote },
        });

        return res.json({ success: true, doc: found.docItem });
    } catch (err) {
        return handleAdminError(res, err);
    }
};

// ── Host Verification Management APIs ───────────────────────────────────────
export const getVerificationsApi = async (req, res) => {
    try {
        const { status = "all", q = "" } = req.query;
        const filter = {};
        if (status && status !== "all") filter.status = status;

        let items = await HostVerification.find(filter)
            .populate("host", "name email profilePhoto phone createdAt hostProfile")
            .populate("reviewedBy", "name email")
            .sort({ updatedAt: -1 })
            .lean();

        if (q && q.trim()) {
            const term = q.trim().toLowerCase();
            items = items.filter(
                (item) =>
                    (item.fullLegalName || "").toLowerCase().includes(term) ||
                    (item.host?.name || "").toLowerCase().includes(term) ||
                    (item.host?.email || "").toLowerCase().includes(term)
            );
        }

        return res.json({ success: true, items });
    } catch (err) {
        return handleAdminError(res, err);
    }
};

async function updateHostVerificationDecision(req, res, { nextStatus, userStatus, notifType, notifTitle, notifMsg, auditAction }) {
    const hv = await HostVerification.findById(req.params.id).populate("host", "name email");
    if (!hv) return res.status(404).json({ success: false, message: "Verification request not found." });

    const reason = String(req.body?.reason || "").trim();
    const notes = String(req.body?.adminNotes || "").trim();
    const requestedDocsNote = String(req.body?.requestedDocumentsNote || "").trim();

    if (nextStatus === "REJECTED" && !reason) {
        return res.status(400).json({ success: false, message: "Rejection reason is required." });
    }
    if (nextStatus === "ADDITIONAL_DOCS_REQUIRED" && !requestedDocsNote && !reason) {
        return res.status(400).json({ success: false, message: "Please specify what additional documents are needed." });
    }

    hv.previousAttempts.push({
        attemptNumber: hv.attemptNumber || 1,
        submittedAt: hv.submittedAt,
        reviewedAt: new Date(),
        reviewedBy: req.user._id,
        status: nextStatus,
        reason: reason || requestedDocsNote,
        notes,
    });

    hv.status = nextStatus;
    hv.reviewedBy = req.user._id;
    hv.reviewedAt = new Date();
    hv.adminNotes = notes;
    if (nextStatus === "REJECTED") hv.rejectionReason = reason;
    if (nextStatus === "ADDITIONAL_DOCS_REQUIRED") hv.requestedDocumentsNote = requestedDocsNote || reason;
    await hv.save();

    if (hv.host) {
        await User.findByIdAndUpdate(hv.host._id, {
            $set: {
                "hostProfile.identityVerificationStatus": userStatus,
                "hostProfile.identityVerifiedAt": nextStatus === "VERIFIED" ? new Date() : null,
                "hostProfile.identityRejectionReason": nextStatus === "REJECTED" ? reason : null,
            },
        });

        await notifyUser({
            recipientId: hv.host._id,
            recipientRole: "host",
            type: notifType,
            title: notifTitle,
            message: notifMsg(reason || requestedDocsNote),
            link: "/host/verification",
            emailPayload: hv.host.email
                ? {
                      toEmail: hv.host.email,
                      userName: hv.host.name,
                      subject: `StayNest Host Verification: ${notifTitle}`,
                      headline: notifTitle,
                      bodyText: notifMsg(reason || requestedDocsNote),
                      reason: reason || requestedDocsNote,
                  }
                : null,
        });
    }

    await writeAuditLog({
        req,
        actorUser: req.user,
        action: auditAction,
        targetType: "host_verification",
        targetId: hv._id,
        targetLabel: hv.host?.email || hv.fullLegalName,
        summary: `${auditAction} for host ${hv.host?.name || hv.fullLegalName}`,
        details: { status: nextStatus, reason, requestedDocsNote },
    });

    return res.json({ success: true, verification: hv });
}

export const postVerifyHostApi = (req, res) =>
    updateHostVerificationDecision(req, res, {
        nextStatus: "VERIFIED",
        userStatus: "verified",
        notifType: "VERIFICATION_APPROVED",
        notifTitle: "Host identity verified",
        notifMsg: () => "Your identity verification has been approved by our Trust & Safety team.",
        auditAction: "HOST_IDENTITY_VERIFIED",
    }).catch((err) => handleAdminError(res, err));

export const postRejectHostVerificationApi = (req, res) =>
    updateHostVerificationDecision(req, res, {
        nextStatus: "REJECTED",
        userStatus: "rejected",
        notifType: "VERIFICATION_REJECTED",
        notifTitle: "Host identity verification rejected",
        notifMsg: (r) => `Your identity verification could not be approved. Reason: ${r}`,
        auditAction: "HOST_IDENTITY_REJECTED",
    }).catch((err) => handleAdminError(res, err));

export const postRequestHostVerificationDocsApi = (req, res) =>
    updateHostVerificationDecision(req, res, {
        nextStatus: "ADDITIONAL_DOCS_REQUIRED",
        userStatus: "additional_docs_required",
        notifType: "VERIFICATION_DOCS_REQUIRED",
        notifTitle: "Additional verification documents requested",
        notifMsg: (r) => `Please upload additional verification documents: ${r}`,
        auditAction: "HOST_VERIFICATION_DOCS_REQUESTED",
    }).catch((err) => handleAdminError(res, err));

// ── Reports & Complaints APIs ───────────────────────────────────────────────
export const getReportsApi = async (req, res) => {
    try {
        const { status = "all", severity = "all", q = "" } = req.query;
        const filter = {};
        if (status && status !== "all") filter.status = status;
        if (severity && severity !== "all") filter.severity = severity;

        let items = await Report.find(filter)
            .populate("reporter", "name email")
            .populate("reportedHost", "name email")
            .populate("handledBy", "name email")
            .sort({ createdAt: -1 })
            .lean();

        if (q && q.trim()) {
            const term = q.trim().toLowerCase();
            items = items.filter(
                (r) =>
                    (r.listingTitle || "").toLowerCase().includes(term) ||
                    (r.description || "").toLowerCase().includes(term) ||
                    (r.reporterName || "").toLowerCase().includes(term)
            );
        }

        return res.json({ success: true, items });
    } catch (err) {
        return handleAdminError(res, err);
    }
};

export const postInvestigateReportApi = async (req, res) => {
    try {
        const report = await Report.findByIdAndUpdate(
            req.params.id,
            { $set: { status: "INVESTIGATING", handledBy: req.user._id } },
            { new: true }
        );
        if (!report) return res.status(404).json({ success: false, message: "Report not found." });
        return res.json({ success: true, report });
    } catch (err) {
        return handleAdminError(res, err);
    }
};

export const postResolveReportApi = async (req, res) => {
    try {
        const report = await Report.findById(req.params.id);
        if (!report) return res.status(404).json({ success: false, message: "Report not found." });

        const { action = "RESOLVED", resolutionAction = "WARNING_ISSUED", resolutionNotes = "", suspendListing = false } = req.body || {};

        if (suspendListing && report.listingCategory && report.listingId) {
            await executeModerationTransition({
                category: report.listingCategory,
                id: String(report.listingId),
                targetStatus: LISTING_STATUS.SUSPENDED,
                adminUser: req.user,
                req,
                reason: resolutionNotes || `Suspended due to report (${report.reasonCategory}).`,
                adminNotes: `Report ID: ${report._id}`,
            });
            report.resolutionAction = "LISTING_SUSPENDED";
        } else {
            report.resolutionAction = action === "DISMISSED" ? "DISMISSED" : resolutionAction;
        }

        report.status = action === "DISMISSED" ? "DISMISSED" : "RESOLVED";
        report.resolutionNotes = String(resolutionNotes || "").trim();
        report.handledBy = req.user._id;
        report.handledAt = new Date();
        await report.save();

        await writeAuditLog({
            req,
            actorUser: req.user,
            action: `REPORT_${report.status}`,
            targetType: "report",
            targetId: report._id,
            targetLabel: report.listingTitle || report.reasonCategory,
            summary: `${report.status} report (${report.resolutionAction})`,
            details: { suspendListing: Boolean(suspendListing), resolutionNotes: report.resolutionNotes },
        });

        return res.json({ success: true, report });
    } catch (err) {
        return handleAdminError(res, err);
    }
};

// ── Audit Logs & Settings APIs ──────────────────────────────────────────────
export const getAuditLogsApi = async (req, res) => {
    try {
        const { action = "all", targetType = "all", page = 1, limit = 25 } = req.query;
        const filter = {};
        if (action && action !== "all") filter.action = action;
        if (targetType && targetType !== "all") filter.targetType = targetType;

        const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
        const total = await AuditLog.countDocuments(filter);
        const totalPages = Math.max(1, Math.ceil(total / safeLimit));
        const safePage = Math.min(totalPages, Math.max(1, Number(page) || 1));

        const items = await AuditLog.find(filter)
            .populate("actor", "name email")
            .sort({ createdAt: -1 })
            .skip((safePage - 1) * safeLimit)
            .limit(safeLimit)
            .lean();

        return res.json({
            success: true,
            items,
            pagination: { total, page: safePage, limit: safeLimit, totalPages },
        });
    } catch (err) {
        return handleAdminError(res, err);
    }
};

export const getSettingsApi = async (_req, res) => {
    try {
        const settings = await getGlobalAdminSettings();
        return res.json({ success: true, settings });
    } catch (err) {
        return handleAdminError(res, err);
    }
};

export const putSettingsApi = async (req, res) => {
    try {
        const settings = await getGlobalAdminSettings();
        const body = req.body || {};

        if (body.requireDocumentVerificationBeforeApproval !== undefined) {
            settings.requireDocumentVerificationBeforeApproval = Boolean(body.requireDocumentVerificationBeforeApproval);
        }
        if (body.reReviewOnSignificantPropertyEdit !== undefined) {
            settings.reReviewOnSignificantPropertyEdit = Boolean(body.reReviewOnSignificantPropertyEdit);
        }
        if (body.reReviewOnSignificantExperienceEdit !== undefined) {
            settings.reReviewOnSignificantExperienceEdit = Boolean(body.reReviewOnSignificantExperienceEdit);
        }
        if (body.reReviewOnSignificantServiceEdit !== undefined) {
            settings.reReviewOnSignificantServiceEdit = Boolean(body.reReviewOnSignificantServiceEdit);
        }
        if (body.autoFlagReportsThreshold !== undefined) {
            settings.autoFlagReportsThreshold = Math.min(50, Math.max(1, Number(body.autoFlagReportsThreshold) || 3));
        }
        if (body.emailNotificationsEnabled !== undefined) {
            settings.emailNotificationsEnabled = Boolean(body.emailNotificationsEnabled);
        }
        if (body.moderationGuidelinesNote !== undefined) {
            settings.moderationGuidelinesNote = String(body.moderationGuidelinesNote || "").trim().slice(0, 1000);
        }
        settings.updatedBy = req.user._id;
        await settings.save();

        await writeAuditLog({
            req,
            actorUser: req.user,
            action: "SETTINGS_UPDATED",
            targetType: "settings",
            targetId: settings._id,
            targetLabel: "Global Moderation Settings",
            summary: "Updated platform moderation settings",
            details: body,
        });

        return res.json({ success: true, settings, message: "Moderation settings saved." });
    } catch (err) {
        return handleAdminError(res, err);
    }
};
