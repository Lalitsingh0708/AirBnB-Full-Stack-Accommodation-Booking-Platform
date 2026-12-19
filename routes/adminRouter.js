import express from "express";
import { protect, requireAdmin } from "../middleware/auth.js";
import {
    getAdminAllListingsPage,
    getAdminAuditLogsPage,
    getAdminExperiencesPage,
    getAdminListingDetailPage,
    getAdminNotificationsApi,
    getAdminOverviewPage,
    getAdminPendingPage,
    getAdminPropertiesPage,
    getAdminReportsPage,
    getAdminServicesPage,
    getAdminSettingsPage,
    getAdminSuspendedPage,
    getAdminVerificationsPage,
    getAuditLogsApi,
    getGlobalSearchApi,
    getHostsFilterListApi,
    getListingDetailApi,
    getListingsApi,
    getOverviewApi,
    getReportsApi,
    getSettingsApi,
    getSidebarCountsApi,
    getVerificationsApi,
    patchDocumentStatusApi,
    postInvestigateReportApi,
    postListingApproveApi,
    postListingRejectApi,
    postListingRequestChangesApi,
    postListingRestoreApi,
    postListingSuspendApi,
    postListingUnderReviewApi,
    postMarkAdminNotificationsReadApi,
    postRejectHostVerificationApi,
    postRequestHostVerificationDocsApi,
    postResolveReportApi,
    postVerifyHostApi,
    putSettingsApi,
    servePrivateDocumentApi,
} from "../controller/adminController.js";

const adminRouter = express.Router();

// Protect every Admin page and API endpoint strictly
adminRouter.use("/admin", protect, requireAdmin);

// ── Admin SSR Views ─────────────────────────────────────────────────────────
adminRouter.get("/admin", getAdminOverviewPage);
adminRouter.get("/admin/overview", getAdminOverviewPage);
adminRouter.get("/admin/pending", getAdminPendingPage);
adminRouter.get("/admin/listings", getAdminAllListingsPage);
adminRouter.get("/admin/properties", getAdminPropertiesPage);
adminRouter.get("/admin/experiences", getAdminExperiencesPage);
adminRouter.get("/admin/services", getAdminServicesPage);
adminRouter.get("/admin/suspended", getAdminSuspendedPage);
adminRouter.get("/admin/listings/:category/:id", getAdminListingDetailPage);
adminRouter.get("/admin/verifications", getAdminVerificationsPage);
adminRouter.get("/admin/reports", getAdminReportsPage);
adminRouter.get("/admin/audit-logs", getAdminAuditLogsPage);
adminRouter.get("/admin/settings", getAdminSettingsPage);

// ── Admin Authenticated JSON APIs ───────────────────────────────────────────
adminRouter.get("/admin/api/sidebar-counts", getSidebarCountsApi);
adminRouter.get("/admin/api/overview", getOverviewApi);
adminRouter.get("/admin/api/search", getGlobalSearchApi);
adminRouter.get("/admin/api/notifications", getAdminNotificationsApi);
adminRouter.post("/admin/api/notifications/read-all", postMarkAdminNotificationsReadApi);

adminRouter.get("/admin/api/hosts", getHostsFilterListApi);
adminRouter.get("/admin/api/listings", getListingsApi);
adminRouter.get("/admin/api/listings/:category/:id", getListingDetailApi);
adminRouter.post("/admin/api/listings/:category/:id/under-review", postListingUnderReviewApi);
adminRouter.post("/admin/api/listings/:category/:id/approve", postListingApproveApi);
adminRouter.post("/admin/api/listings/:category/:id/reject", postListingRejectApi);
adminRouter.post("/admin/api/listings/:category/:id/request-changes", postListingRequestChangesApi);
adminRouter.post("/admin/api/listings/:category/:id/suspend", postListingSuspendApi);
adminRouter.post("/admin/api/listings/:category/:id/restore", postListingRestoreApi);

// Secure Document Preview, Download & Verification
adminRouter.get("/admin/api/documents/:targetType/:targetId/:docId/preview", servePrivateDocumentApi("preview"));
adminRouter.get("/admin/api/documents/:targetType/:targetId/:docId/download", servePrivateDocumentApi("download"));
adminRouter.patch("/admin/api/documents/:targetType/:targetId/:docId/status", patchDocumentStatusApi);

// Host Identity Verifications
adminRouter.get("/admin/api/verifications", getVerificationsApi);
adminRouter.post("/admin/api/verifications/:id/verify", postVerifyHostApi);
adminRouter.post("/admin/api/verifications/:id/reject", postRejectHostVerificationApi);
adminRouter.post("/admin/api/verifications/:id/request-docs", postRequestHostVerificationDocsApi);

// Reports & Complaints
adminRouter.get("/admin/api/reports", getReportsApi);
adminRouter.post("/admin/api/reports/:id/investigate", postInvestigateReportApi);
adminRouter.post("/admin/api/reports/:id/resolve", postResolveReportApi);
adminRouter.post("/admin/api/reports/:id/dismiss", (req, res) => {
    req.body = { ...req.body, action: "DISMISSED" };
    return postResolveReportApi(req, res);
});

// Audit Logs & Settings
adminRouter.get("/admin/api/audit-logs", getAuditLogsApi);
adminRouter.get("/admin/api/settings", getSettingsApi);
adminRouter.put("/admin/api/settings", putSettingsApi);

export default adminRouter;
