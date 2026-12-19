import express from "express" ;
import path from "path" ;
import paths from "../utils/pathUtil.js" ;
import {
    postAddToFavourite,
    postAddHome,
    getSearchResults,
    getHomeDetails,
    getPublicExperienceDetails,
    getPublicServiceDetails,
    postBookExperienceOrService,
    getHomesList,
    getBookings,
    getBookingVoucher,
    getFavroutelist,
    getIndex,
    postSendMessageToHost,
    getPropertyMessages,
    getGuestMessagesPage,
    getGuestConversationApi,
    postStartListingConversation,
    postGuestSendInConversation,
    postGuestMarkConversationRead,
    getCheckout,
    postCreateBooking,
    postCancelBooking,
    postAddReview,
    postDeleteReview,
    postAddListingReview,
    postDeleteListingReview,
    postCreateRazorpayOrder,
    postVerifyRazorpayPayment,
    postValidateCouponApi,
    postCreateReport,
    getProfilePage,
    postUpdateProfile,
    postChangeProfilePassword,
    postSetCurrencyPreferenceApi,
    getUserNotificationsApi,
    postUserNotificationsReadAllApi,
} from "../controller/01_storeController.js";
import { protect } from "../middleware/auth.js";
import { uploadCloud } from "../config/cloudinary.js";

const UserRouter = express.Router();

UserRouter.use(express.static(path.join(paths, "public")));
// mai / -> index dunga jisme homelist show hongi store se 
// mai /host -> host-dashboard wala page dunga mai ab change krunga isko specialially host k liye or 
// homelist ko store k liye 
UserRouter.get("/", postAddHome);  // postAddHome gives me the list of the all homes which are listed on the portal 
UserRouter.get("/search", getSearchResults);
UserRouter.get("/bookings", protect, getBookings);
UserRouter.get("/bookings/:id/voucher", protect, getBookingVoucher);
UserRouter.post("/bookings/cancel/:id", protect, postCancelBooking);
UserRouter.get("/book/:id", protect, getCheckout);
UserRouter.post("/book/:id", protect, postCreateBooking);
UserRouter.post("/api/payment/create-order", protect, postCreateRazorpayOrder);
UserRouter.post("/api/payment/verify-payment", protect, postVerifyRazorpayPayment);
UserRouter.post("/api/coupons/validate", protect, postValidateCouponApi);
UserRouter.get("/favourite-list", protect, getFavroutelist);
UserRouter.get("/index", postAddHome);
UserRouter.get("/homes/:id", getHomeDetails);
UserRouter.get("/experiences/:id", getPublicExperienceDetails);
UserRouter.get("/services/:id", getPublicServiceDetails);
UserRouter.post("/listings/:type/:id/book", protect, postBookExperienceOrService);
UserRouter.post("/listings/:type/:id/review", protect, postAddListingReview);
UserRouter.post("/listings/:type/:id/review/:reviewId/delete", protect, postDeleteListingReview);
UserRouter.post("/homes/:id/review", protect, postAddReview);
UserRouter.post("/homes/:id/review/:reviewId/delete", protect, postDeleteReview);
UserRouter.get("/homes/:id/messages", getPropertyMessages);
UserRouter.post("/homes/:id/message", postSendMessageToHost);
UserRouter.get("/messages", protect, getGuestMessagesPage);
UserRouter.get("/api/messages/conversation/:conversationId", protect, getGuestConversationApi);
UserRouter.post("/api/messages/start", protect, postStartListingConversation);
UserRouter.post("/api/messages/:conversationId/send", protect, postGuestSendInConversation);
UserRouter.post("/api/messages/:conversationId/read", protect, postGuestMarkConversationRead);
UserRouter.post("/favourite", protect, postAddToFavourite);
UserRouter.post("/api/reports", postCreateReport);
UserRouter.get("/api/notifications", protect, getUserNotificationsApi);
UserRouter.post("/api/notifications/read-all", protect, postUserNotificationsReadAllApi);
UserRouter.get("/profile", protect, getProfilePage);
UserRouter.post("/profile/change-password", protect, postChangeProfilePassword);
UserRouter.post("/api/preferences/currency", postSetCurrencyPreferenceApi);
UserRouter.post(
    "/profile",
    protect,
    (req, res, next) => {
        uploadCloud.single("profilePhoto")(req, res, (err) => {
            if (err) {
                console.error("[ProfileUpload] Multer/Cloudinary error:", err.message);
                return res.redirect("/profile?error=" + encodeURIComponent(err.message || "Could not upload image. Please use JPG, PNG, or WEBP under 10MB."));
            }
            next();
        });
    },
    postUpdateProfile
);

export default UserRouter;