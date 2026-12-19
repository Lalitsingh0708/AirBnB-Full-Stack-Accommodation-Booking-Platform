import express from "express";
import { protect, restrictTo, requireApproved, requireEmailVerified } from "../middleware/auth.js";
import {
    getExperienceCategory,
    postExperienceCategory,
    getExperienceHostAbout,
    postExperienceHostAbout,
    getExperienceHostQualifications,
    postExperienceHostQualifications,
    getExperienceOnlineProfiles,
    postExperienceOnlineProfiles,
    deleteExperienceOnlineProfile,
    getExperienceBusinessType,
    postExperienceBusinessType,
    getExperienceLocation,
    postExperienceLocation,
    getExperiencePhotos,
    postExperiencePhotos,
    uploadExperiencePhotos,
    deleteExperiencePhoto,
    expUpload,
    getExperienceAgenda,
    postExperienceAgenda,
    postExperienceAddActivity,
    deleteExperienceActivity,
    getExperienceGuestCount,
    postExperienceGuestCount,
    getExperiencePrice,
    postExperiencePrice,
    getExperienceWhatsIncluded,
    postExperienceWhatsIncluded,
    getExperienceDiscounts,
    postExperienceDiscounts,
    getExperienceLegalQuestions,
    postExperienceLegalQuestions,
    getExperienceDescriptionIntro,
    postExperienceDescriptionIntro,
    getExperienceDescriptionSuggestions,
    postExperienceDescriptionSuggestions,
    getExperienceReview,
    postExperiencePublish,
    getExperienceCelebration,
    postExperienceSaveExit,
    getExperienceDetails,
    postExperienceDetailsUpdate,
} from "../controller/experienceController.js";

const experienceRouter = express.Router();

// Middlewares: only verified approved hosts can host experiences
const hostAuth = [protect, restrictTo("host"), requireApproved, requireEmailVerified];

// Step 1: Category, Sub-Category & Location Onboarding
experienceRouter.get("/host/add-experience", ...hostAuth, getExperienceCategory);
experienceRouter.get("/host/experience/category", ...hostAuth, getExperienceCategory);
experienceRouter.post("/host/experience/category", ...hostAuth, postExperienceCategory);
experienceRouter.post("/host/experience/location", ...hostAuth, postExperienceCategory);

// Step 2 Wizard: Host Experience Builder (About You - Step 1 of 7)
// Sub-Step 1: Years of Experience
experienceRouter.get("/host/experience/:id/host", ...hostAuth, getExperienceHostAbout);
experienceRouter.post("/host/experience/:id/host", ...hostAuth, postExperienceHostAbout);

// Sub-Step 2: Showcase your expertise (Qualifications & Career Highlights)
experienceRouter.get("/host/experience/:id/qualifications", ...hostAuth, getExperienceHostQualifications);
experienceRouter.post("/host/experience/:id/qualifications", ...hostAuth, postExperienceHostQualifications);

// Sub-Step 3: Online Profiles (Links to reviews, press, and website)
experienceRouter.get("/host/experience/:id/online-profiles", ...hostAuth, getExperienceOnlineProfiles);
experienceRouter.post("/host/experience/:id/online-profiles", ...hostAuth, postExperienceOnlineProfiles);
experienceRouter.delete("/host/experience/:id/online-profiles/:profileIndex", ...hostAuth, deleteExperienceOnlineProfile);

// Sub-Step 4: Business Type & Residential Address (media_1795363914796_cc424e13.png)
experienceRouter.get("/host/experience/:id/business-type", ...hostAuth, getExperienceBusinessType);
experienceRouter.get("/host/experience/:id/business_type", ...hostAuth, getExperienceBusinessType);
experienceRouter.post("/host/experience/:id/business-type", ...hostAuth, postExperienceBusinessType);
experienceRouter.post("/host/experience/:id/business_type", ...hostAuth, postExperienceBusinessType);

// Step 2 Wizard: Location (media_1795364488011_22454d6c.png)
experienceRouter.get("/host/experience/:id/location", ...hostAuth, getExperienceLocation);
experienceRouter.post("/host/experience/:id/location", ...hostAuth, postExperienceLocation);

// Step 3 Wizard: Photos (media_1795367095054_ad008ff2.jpg)
experienceRouter.get("/host/experience/:id/photos", ...hostAuth, getExperiencePhotos);
experienceRouter.post("/host/experience/:id/photos", ...hostAuth, postExperiencePhotos);
experienceRouter.post("/host/experience/:id/photos/upload", ...hostAuth, expUpload.array("photos", 15), uploadExperiencePhotos);
experienceRouter.delete("/host/experience/:id/photos/:photoIndex", ...hostAuth, deleteExperiencePhoto);

// Step 4 Wizard: Agenda / Itinerary (media_1795373491094_731bb7c8.png & media_1795374095710_b1e9afb3.png)
experienceRouter.get("/host/experience/:id/agenda", ...hostAuth, getExperienceAgenda);
experienceRouter.post("/host/experience/:id/agenda", ...hostAuth, postExperienceAgenda);
experienceRouter.post("/host/experience/:id/agenda/activity", ...hostAuth, postExperienceAddActivity);
experienceRouter.delete("/host/experience/:id/agenda/activity/:activityIndex", ...hostAuth, deleteExperienceActivity);

// Step 5 Wizard: Pricing (Guest Count & Pricing Stages - media_1795377621862_493ebf12.png to media_1795377747346_2df72f73.png)
experienceRouter.get("/host/experience/:id/guest_count", ...hostAuth, getExperienceGuestCount);
experienceRouter.post("/host/experience/:id/guest_count", ...hostAuth, postExperienceGuestCount);
experienceRouter.get("/host/experience/:id/price", ...hostAuth, getExperiencePrice);
experienceRouter.post("/host/experience/:id/price", ...hostAuth, postExperiencePrice);
experienceRouter.get("/host/experience/:id/whats_included", ...hostAuth, getExperienceWhatsIncluded);
experienceRouter.post("/host/experience/:id/whats_included", ...hostAuth, postExperienceWhatsIncluded);
experienceRouter.get("/host/experience/:id/discounts", ...hostAuth, getExperienceDiscounts);
experienceRouter.post("/host/experience/:id/discounts", ...hostAuth, postExperienceDiscounts);

// Step 6 Wizard: Details / Legal questions (media_1795420761900_72cee6d6.png)
experienceRouter.get("/host/experience/:id/legal_questions", ...hostAuth, getExperienceLegalQuestions);
experienceRouter.post("/host/experience/:id/legal_questions", ...hostAuth, postExperienceLegalQuestions);

// Step 7 Wizard: Title & Description Intro (Page 1)
experienceRouter.get("/host/experience/:id/description", ...hostAuth, getExperienceDescriptionIntro);
experienceRouter.post("/host/experience/:id/description", ...hostAuth, postExperienceDescriptionIntro);

// Step 7 Wizard: Title & Description Phased Suggestions & Selection (Page 2)
experienceRouter.get("/host/experience/:id/description_suggestions", ...hostAuth, getExperienceDescriptionSuggestions);
experienceRouter.post("/host/experience/:id/description_suggestions", ...hostAuth, postExperienceDescriptionSuggestions);

// Step 8 Final Review: Publish your listing (media_1795447549134_7623f5b5.png)
experienceRouter.get("/host/experience/:id/review", ...hostAuth, getExperienceReview);
experienceRouter.post("/host/experience/:id/publish", ...hostAuth, postExperiencePublish);

// Step 9 Celebration / Thanks for your submission (media_1795447955134_09c37938.png & media_1795447965938_a37281af.jpg)
experienceRouter.get("/host/experience/:id/celebration", ...hostAuth, getExperienceCelebration);

// Common Save and Exit
experienceRouter.post("/host/experience/:id/save-exit", ...hostAuth, postExperienceSaveExit);

// Step 3: Experience Details & Overview (Luxury Listing Editor matching Screenshots)
experienceRouter.get("/host/experience/:id/details", ...hostAuth, getExperienceDetails);
experienceRouter.get("/host/experience/:id/details/:section", ...hostAuth, getExperienceDetails);
experienceRouter.post("/host/experience/:id/details/update", ...hostAuth, postExperienceDetailsUpdate);

export default experienceRouter;
