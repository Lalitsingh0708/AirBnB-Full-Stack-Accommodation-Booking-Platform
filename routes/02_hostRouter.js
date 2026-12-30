import express from "express";
import { protect, restrictTo, requireApproved, requireEmailVerified } from "../middleware/auth.js";
import {
    getHostDashboard,
    getHostToday,
    getHostBookingsPage,
    getHostBookingsExportCsv,
    getHostCheckInPage,
    postHostCheckInLookupApi,
    postHostCheckInActionApi,
    postHostCancelBookingApi,
    postHostBookingCheckInApi,
    postHostBookingCheckOutApi,
    postHostMessageBookingGuestApi,
    getHostCalendar,
    getHostCalendarDataApi,
    postHostCalendarDateUpdate,
    postHostCalendarBasePricing,
    getHostHomesList,
    getHostMessages,
    getHostMessagesInboxApi,
    getHostListingConversationsApi,
    getHostConversationApi,
    postHostConversationReadApi,
    postHostMessageReply,
    getVerifyPhonePage,
    postSendPhoneOtp,
    postVerifyPhoneOtp,
    postVerifyPhone,
    getAddHome,
    getAddExperience,
    getAddService,
    postAddService,
    postAddHome,
    getEditHome,
    postEditHome,
    postDeleteHome,
} from "../controller/02_hostController.js";
import {
    getServiceHostAbout,
    postServiceHostAbout,
    getServiceHostQualifications,
    postServiceHostQualifications,
    getServiceHostOnlineProfiles,
    postServiceHostOnlineProfiles,
    deleteServiceHostOnlineProfile,
    getServiceHostBusinessType,
    postServiceHostBusinessType,
    getServiceHostLocation,
    postServiceHostLocation,
    serviceUpload,
    getServicePhotos,
    postServicePhotos,
    uploadServicePhotos,
    deleteServicePhoto,
    getServiceAgenda,
    postServiceAgenda,
    postServiceAddActivity,
    deleteServiceActivity,
    getServiceGuestCount,
    postServiceGuestCount,
    getServicePrice,
    postServicePrice,
    getServiceWhatsIncluded,
    postServiceWhatsIncluded,
    getServiceDiscounts,
    postServiceDiscounts,
    getServiceLegalQuestions,
    postServiceLegalQuestions,
    getServiceDescriptionIntro,
    postServiceDescriptionIntro,
    getServiceDescriptionSuggestions,
    postServiceDescriptionSuggestions,
    getServiceReview,
    postServicePublish,
    getServiceCelebration,
    getServiceDetails,
    postServiceDetailsUpdate,
    postServiceSaveExit,
} from "../controller/serviceController.js";
import { uploadCloud } from "../config/cloudinary.js";
import { uploadPrivateDoc } from "../utils/privateStorage.js";
import {
    getHostListingDocument,
    getHostNotificationsApi,
    getHostVerificationPage,
    postHostPublishListing,
    postHostResubmitListing,
    postHostUploadListingDocument,
    postHostVerificationSubmit,
    postHostNotificationsReadAllApi,
} from "../controller/hostModerationController.js";
import User from "../models/User.js";

const hostRouter = express.Router();

// Seamless switch to hosting (auto-promotes guest to host, never alters admin accounts)
hostRouter.get("/host/switch", protect, requireEmailVerified, async (req, res) => {
    if (req.user.role === "admin") {
        return res.redirect("/admin");
    }
    try {
        if (req.user.role !== "host" || !req.user.isApproved) {
            await User.findByIdAndUpdate(req.user._id, { role: "host", isApproved: true });
            req.user.role = "host";
            req.user.isApproved = true;
            res.locals.user = req.user;
        }
    } catch (err) {
        console.error("Error in /host/switch:", err);
    }
    return res.redirect("/host/today");
});

// Pending approval page — host logged in but not approved yet
hostRouter.get("/host/pending", protect, restrictTo("host"), requireEmailVerified, (req, res) => {
    if (req.user.isApproved) return res.redirect("/host");
    res.render("host/pending");
});

// All routes below: must be logged in + host role + approved + EMAIL VERIFIED
hostRouter.get("/host", protect, restrictTo("host"), requireApproved, requireEmailVerified, getHostDashboard);
hostRouter.get("/host/today", protect, restrictTo("host"), requireApproved, requireEmailVerified, getHostToday);
hostRouter.get("/host/bookings", protect, restrictTo("host"), requireApproved, requireEmailVerified, getHostBookingsPage);
hostRouter.get("/host/bookings/export.csv", protect, restrictTo("host"), requireApproved, requireEmailVerified, getHostBookingsExportCsv);
hostRouter.get("/host/check-in", protect, restrictTo("host"), requireApproved, requireEmailVerified, getHostCheckInPage);
hostRouter.post("/host/api/check-in/lookup", protect, restrictTo("host"), requireApproved, requireEmailVerified, postHostCheckInLookupApi);
hostRouter.post("/host/api/check-in/:bookingId/action", protect, restrictTo("host"), requireApproved, requireEmailVerified, postHostCheckInActionApi);
hostRouter.post("/host/api/bookings/check-in", protect, restrictTo("host"), requireApproved, requireEmailVerified, postHostBookingCheckInApi);
hostRouter.post("/host/api/bookings/:bookingId/check-out", protect, restrictTo("host"), requireApproved, requireEmailVerified, postHostBookingCheckOutApi);
hostRouter.post("/host/api/bookings/:bookingId/cancel", protect, restrictTo("host"), requireApproved, requireEmailVerified, postHostCancelBookingApi);
hostRouter.post("/host/api/bookings/:bookingId/message", protect, restrictTo("host"), requireApproved, requireEmailVerified, postHostMessageBookingGuestApi);
hostRouter.get("/host/calendar", protect, restrictTo("host"), requireApproved, requireEmailVerified, getHostCalendar);
hostRouter.get("/host/api/calendar/:propertyId", protect, restrictTo("host"), requireApproved, requireEmailVerified, getHostCalendarDataApi);
hostRouter.post("/host/api/calendar/:propertyId/date", protect, restrictTo("host"), requireApproved, requireEmailVerified, postHostCalendarDateUpdate);
hostRouter.post("/host/api/calendar/:propertyId/base-pricing", protect, restrictTo("host"), requireApproved, requireEmailVerified, postHostCalendarBasePricing);
hostRouter.get("/host/listings", protect, restrictTo("host"), requireApproved, requireEmailVerified, getHostHomesList);
hostRouter.get("/host/view-home", protect, restrictTo("host"), requireApproved, requireEmailVerified, getHostHomesList);
hostRouter.get("/host/messages", protect, restrictTo("host"), requireApproved, requireEmailVerified, getHostMessages);
hostRouter.get("/host/api/messages/inbox", protect, restrictTo("host"), requireApproved, requireEmailVerified, getHostMessagesInboxApi);
hostRouter.get("/host/api/messages/listing/:listingType/:listingId", protect, restrictTo("host"), requireApproved, requireEmailVerified, getHostListingConversationsApi);
hostRouter.get("/host/api/messages/conversation/:conversationId", protect, restrictTo("host"), requireApproved, requireEmailVerified, getHostConversationApi);
hostRouter.post("/host/api/messages/conversation/:conversationId/read", protect, restrictTo("host"), requireApproved, requireEmailVerified, postHostConversationReadApi);
hostRouter.post("/host/messages/reply", protect, restrictTo("host"), requireApproved, requireEmailVerified, postHostMessageReply);
hostRouter.get("/host/verify-phone", protect, restrictTo("host"), requireApproved, requireEmailVerified, getVerifyPhonePage);
hostRouter.post("/host/send-phone-otp", protect, restrictTo("host"), requireApproved, requireEmailVerified, postSendPhoneOtp);
hostRouter.post("/host/verify-phone-otp", protect, restrictTo("host"), requireApproved, requireEmailVerified, postVerifyPhoneOtp);
hostRouter.post("/host/verify-phone", protect, restrictTo("host"), requireApproved, requireEmailVerified, postVerifyPhone);

// Cloudinary image upload endpoints
hostRouter.post("/host/upload-photos", protect, restrictTo("host"), requireEmailVerified, uploadCloud.array("photos", 10), (req, res) => {
    if (!req.files || req.files.length === 0) {
        return res.status(400).json({ success: false, message: "No photos uploaded." });
    }
    const urls = req.files.map(f => f.path);
    return res.json({ success: true, urls });
});

hostRouter.post("/host/upload-photo", protect, restrictTo("host"), requireEmailVerified, uploadCloud.single("photo"), (req, res) => {
    if (!req.file || !req.file.path) {
        return res.status(400).json({ success: false, message: "No photo uploaded." });
    }
    return res.json({ success: true, url: req.file.path });
});

// Core Listing Creation & Modification Routes (Strict Email OTP Verification required)
hostRouter.get("/host/add-home", protect, restrictTo("host"), requireApproved, requireEmailVerified, getAddHome);
hostRouter.get("/host/add-experience", protect, restrictTo("host"), requireApproved, requireEmailVerified, getAddExperience);
hostRouter.get("/host/add-service", protect, restrictTo("host"), requireApproved, requireEmailVerified, getAddService);
hostRouter.get("/host/add_service", protect, restrictTo("host"), requireApproved, requireEmailVerified, getAddService);
hostRouter.get("/setup/services/create", protect, restrictTo("host"), requireApproved, requireEmailVerified, getAddService);
hostRouter.get("/host/services/create", protect, restrictTo("host"), requireApproved, requireEmailVerified, getAddService);
hostRouter.post("/host/add-service", protect, restrictTo("host"), requireApproved, requireEmailVerified, postAddService);
hostRouter.post("/host/add_service", protect, restrictTo("host"), requireApproved, requireEmailVerified, postAddService);
hostRouter.post("/host/add-home", protect, restrictTo("host"), requireApproved, requireEmailVerified, postAddHome);

// Edit routes
hostRouter.get("/host/edit/:id", protect, restrictTo("host"), requireApproved, requireEmailVerified, getEditHome);
hostRouter.get("/host/edit-home/:id", protect, restrictTo("host"), requireApproved, requireEmailVerified, getEditHome);
hostRouter.post("/host/edit/:id", protect, restrictTo("host"), requireApproved, requireEmailVerified, postEditHome);
hostRouter.post("/host/edit-home", protect, restrictTo("host"), requireApproved, requireEmailVerified, postEditHome);

// Delete route
hostRouter.post("/host/delete/:id", protect, restrictTo("host"), requireApproved, requireEmailVerified, postDeleteHome);

// Service Multi-step Setup Routes (media_1795525588169_a3c76539.png - Isolated Service Experience Step)
hostRouter.get("/setup/services/:id/host-experience", protect, restrictTo("host"), requireApproved, requireEmailVerified, getServiceHostAbout);
hostRouter.get("/host/service/:id/host-experience", protect, restrictTo("host"), requireApproved, requireEmailVerified, getServiceHostAbout);
hostRouter.get("/host/service/:id/about-you", protect, restrictTo("host"), requireApproved, requireEmailVerified, getServiceHostAbout);
hostRouter.post("/setup/services/:id/host-experience", protect, restrictTo("host"), requireApproved, requireEmailVerified, postServiceHostAbout);
hostRouter.post("/host/service/:id/host-experience", protect, restrictTo("host"), requireApproved, requireEmailVerified, postServiceHostAbout);
hostRouter.post("/host/service/:id/about-you", protect, restrictTo("host"), requireApproved, requireEmailVerified, postServiceHostAbout);

// Service Qualifications Step (media_1795528348202_449d7cdf.png - Share your qualifications)
hostRouter.get("/setup/services/:id/host-qualifications", protect, restrictTo("host"), requireApproved, requireEmailVerified, getServiceHostQualifications);
hostRouter.get("/host/service/:id/qualifications", protect, restrictTo("host"), requireApproved, requireEmailVerified, getServiceHostQualifications);
hostRouter.get("/host/service/:id/host-qualifications", protect, restrictTo("host"), requireApproved, requireEmailVerified, getServiceHostQualifications);
hostRouter.post("/setup/services/:id/host-qualifications", protect, restrictTo("host"), requireApproved, requireEmailVerified, postServiceHostQualifications);
hostRouter.post("/host/service/:id/qualifications", protect, restrictTo("host"), requireApproved, requireEmailVerified, postServiceHostQualifications);
hostRouter.post("/host/service/:id/host-qualifications", protect, restrictTo("host"), requireApproved, requireEmailVerified, postServiceHostQualifications);

// Service Online Profiles Step (media_1795528992760_e38c8985.png - Add your online profiles)
hostRouter.get("/setup/services/:id/online-profiles", protect, restrictTo("host"), requireApproved, requireEmailVerified, getServiceHostOnlineProfiles);
hostRouter.get("/setup/services/:id/online_profiles", protect, restrictTo("host"), requireApproved, requireEmailVerified, getServiceHostOnlineProfiles);
hostRouter.get("/host/service/:id/online-profiles", protect, restrictTo("host"), requireApproved, requireEmailVerified, getServiceHostOnlineProfiles);
hostRouter.post("/setup/services/:id/online-profiles", protect, restrictTo("host"), requireApproved, requireEmailVerified, postServiceHostOnlineProfiles);
hostRouter.post("/setup/services/:id/online_profiles", protect, restrictTo("host"), requireApproved, requireEmailVerified, postServiceHostOnlineProfiles);
hostRouter.post("/host/service/:id/online-profiles", protect, restrictTo("host"), requireApproved, requireEmailVerified, postServiceHostOnlineProfiles);
hostRouter.delete("/setup/services/:id/online-profiles/:profileIndex", protect, restrictTo("host"), requireApproved, requireEmailVerified, deleteServiceHostOnlineProfile);
hostRouter.delete("/host/service/:id/online-profiles/:profileIndex", protect, restrictTo("host"), requireApproved, requireEmailVerified, deleteServiceHostOnlineProfile);

// Service Business Type Step (media_1795533674109_82276a84.png - Let us know a bit more about you)
hostRouter.get("/setup/services/:id/business-type", protect, restrictTo("host"), requireApproved, requireEmailVerified, getServiceHostBusinessType);
hostRouter.get("/setup/services/:id/business_type", protect, restrictTo("host"), requireApproved, requireEmailVerified, getServiceHostBusinessType);
hostRouter.get("/host/service/:id/business-type", protect, restrictTo("host"), requireApproved, requireEmailVerified, getServiceHostBusinessType);
hostRouter.get("/host/service/:id/business_type", protect, restrictTo("host"), requireApproved, requireEmailVerified, getServiceHostBusinessType);
hostRouter.post("/setup/services/:id/business-type", protect, restrictTo("host"), requireApproved, requireEmailVerified, postServiceHostBusinessType);
hostRouter.post("/setup/services/:id/business_type", protect, restrictTo("host"), requireApproved, requireEmailVerified, postServiceHostBusinessType);
hostRouter.post("/host/service/:id/business-type", protect, restrictTo("host"), requireApproved, requireEmailVerified, postServiceHostBusinessType);
hostRouter.post("/host/service/:id/business_type", protect, restrictTo("host"), requireApproved, requireEmailVerified, postServiceHostBusinessType);

// Service Location Step (media_1795534309543_08ad16ce.png - Where do you provide your service?)
hostRouter.get("/setup/services/:id/location", protect, restrictTo("host"), requireApproved, requireEmailVerified, getServiceHostLocation);
hostRouter.get("/host/service/:id/location", protect, restrictTo("host"), requireApproved, requireEmailVerified, getServiceHostLocation);
hostRouter.post("/setup/services/:id/location", protect, restrictTo("host"), requireApproved, requireEmailVerified, postServiceHostLocation);
hostRouter.post("/host/service/:id/location", protect, restrictTo("host"), requireApproved, requireEmailVerified, postServiceHostLocation);

const serviceHostAuth = [protect, restrictTo("host"), requireApproved, requireEmailVerified];
for (const prefix of ["/setup/services/:id", "/host/service/:id"]) {
    // Step 3: Photos
    hostRouter.get(`${prefix}/photos`, ...serviceHostAuth, getServicePhotos);
    hostRouter.post(`${prefix}/photos`, ...serviceHostAuth, postServicePhotos);
    hostRouter.post(`${prefix}/photos/upload`, ...serviceHostAuth, serviceUpload.array("photos", 15), uploadServicePhotos);
    hostRouter.delete(`${prefix}/photos/:photoIndex`, ...serviceHostAuth, deleteServicePhoto);

    // Step 4: Service Offerings (Agenda UI)
    hostRouter.get(`${prefix}/agenda`, ...serviceHostAuth, getServiceAgenda);
    hostRouter.get(`${prefix}/offerings`, ...serviceHostAuth, getServiceAgenda);
    hostRouter.post(`${prefix}/agenda`, ...serviceHostAuth, postServiceAgenda);
    hostRouter.post(`${prefix}/offerings`, ...serviceHostAuth, postServiceAgenda);
    hostRouter.post(`${prefix}/agenda/activity`, ...serviceHostAuth, postServiceAddActivity);
    hostRouter.delete(`${prefix}/agenda/activity/:activityIndex`, ...serviceHostAuth, deleteServiceActivity);

    // Pricing, Capacity, Inclusions & Discounts
    hostRouter.get(`${prefix}/guest_count`, ...serviceHostAuth, getServiceGuestCount);
    hostRouter.post(`${prefix}/guest_count`, ...serviceHostAuth, postServiceGuestCount);
    hostRouter.get(`${prefix}/price`, ...serviceHostAuth, getServicePrice);
    hostRouter.post(`${prefix}/price`, ...serviceHostAuth, postServicePrice);
    hostRouter.get(`${prefix}/whats_included`, ...serviceHostAuth, getServiceWhatsIncluded);
    hostRouter.post(`${prefix}/whats_included`, ...serviceHostAuth, postServiceWhatsIncluded);
    hostRouter.get(`${prefix}/discounts`, ...serviceHostAuth, getServiceDiscounts);
    hostRouter.post(`${prefix}/discounts`, ...serviceHostAuth, postServiceDiscounts);

    // Step 5: Requirements & Compliance
    hostRouter.get(`${prefix}/legal_questions`, ...serviceHostAuth, getServiceLegalQuestions);
    hostRouter.post(`${prefix}/legal_questions`, ...serviceHostAuth, postServiceLegalQuestions);

    // Step 6: Title, Description, Review & Publish
    hostRouter.get(`${prefix}/description`, ...serviceHostAuth, getServiceDescriptionIntro);
    hostRouter.post(`${prefix}/description`, ...serviceHostAuth, postServiceDescriptionIntro);
    hostRouter.get(`${prefix}/description_suggestions`, ...serviceHostAuth, getServiceDescriptionSuggestions);
    hostRouter.post(`${prefix}/description_suggestions`, ...serviceHostAuth, postServiceDescriptionSuggestions);
    hostRouter.get(`${prefix}/review`, ...serviceHostAuth, getServiceReview);
    hostRouter.post(`${prefix}/publish`, ...serviceHostAuth, postServicePublish);
    hostRouter.get(`${prefix}/celebration`, ...serviceHostAuth, getServiceCelebration);

    // Listing Editor
    hostRouter.get(`${prefix}/details`, ...serviceHostAuth, getServiceDetails);
    hostRouter.get(`${prefix}/details/:section`, ...serviceHostAuth, getServiceDetails);
    hostRouter.post(`${prefix}/details/update`, ...serviceHostAuth, postServiceDetailsUpdate);
}

hostRouter.post("/setup/services/:id/save-exit", protect, restrictTo("host"), requireApproved, requireEmailVerified, postServiceSaveExit);
hostRouter.post("/host/service/:id/save-exit", protect, restrictTo("host"), requireApproved, requireEmailVerified, postServiceSaveExit);

// Host Moderation Lifecycle, Private Verification Documents & Notifications
const hostGuard = [protect, restrictTo("host"), requireApproved, requireEmailVerified];
hostRouter.post("/host/listings/:category/:id/publish", ...hostGuard, postHostPublishListing);
hostRouter.post("/host/listings/:category/:id/resubmit", ...hostGuard, postHostResubmitListing);
hostRouter.post("/host/listings/:category/:id/documents", ...hostGuard, uploadPrivateDoc.single("document"), postHostUploadListingDocument);
hostRouter.get("/host/listings/:category/:id/documents/:docId", ...hostGuard, getHostListingDocument);

hostRouter.get("/host/verification", ...hostGuard, getHostVerificationPage);
hostRouter.post("/host/verification/submit", ...hostGuard, uploadPrivateDoc.array("documents", 5), postHostVerificationSubmit);

hostRouter.get("/host/notifications", ...hostGuard, getHostNotificationsApi);
hostRouter.post("/host/notifications/read-all", ...hostGuard, postHostNotificationsReadAllApi);

export default hostRouter;
