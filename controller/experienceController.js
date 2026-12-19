import Experience from "../models/Experience.js";
import path from "path";
import fs from "fs";
import multer from "multer";
import { LISTING_STATUS, normalizeListingStatus } from "../utils/listingStatus.js";
import { handleSignificantListingEdit, recordHostSubmissionHistory } from "./hostModerationController.js";

const expUploadDir = path.join(process.cwd(), "public", "images", "experiences", "uploads");
if (!fs.existsSync(expUploadDir)) {
    fs.mkdirSync(expUploadDir, { recursive: true });
}

const expDiskStorage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, expUploadDir),
    filename: (req, file, cb) => {
        const unique = Date.now() + "-" + Math.round(Math.random() * 1e9);
        const ext = path.extname(file.originalname) || ".jpg";
        cb(null, "exp-photo-" + unique + ext);
    }
});

export const expUpload = multer({
    storage: expDiskStorage,
    limits: { fileSize: 15 * 1024 * 1024 }
});

// GET /host/add-experience OR /host/experience/category
// Step 1: Category Selection ("What experience will you offer to guests?")
export const getExperienceCategory = async (req, res) => {
    try {
        let draftExperience = null;
        if (req.user) {
            draftExperience = await Experience.findOne({
                host: req.user._id,
                status: { $in: [LISTING_STATUS.DRAFT, "draft"] },
            }).sort({ updatedAt: -1 });
        }

        res.render("host/addExperience.ejs", {
            currentPage: "host",
            user: req.user,
            selectedCategory: draftExperience ? draftExperience.category : "",
            selectedSubCategory: draftExperience ? draftExperience.subCategory : "",
            selectedCity: draftExperience && draftExperience.location ? draftExperience.location.city : "",
            selectedState: draftExperience && draftExperience.location ? draftExperience.location.state : "",
            draftId: draftExperience ? draftExperience._id : null,
        });
    } catch (err) {
        console.error("Error in getExperienceCategory:", err);
        res.render("host/addExperience.ejs", {
            currentPage: "host",
            user: req.user,
            selectedCategory: "",
            selectedSubCategory: "",
            selectedCity: "",
            selectedState: "",
            draftId: null,
        });
    }
};

// POST /host/experience/category OR /host/experience/location
// Save chosen category, subCategory, and location details
export const postExperienceCategory = async (req, res) => {
    try {
        const {
            category,
            subCategory,
            draftId,
            city,
            state,
            country,
            latitude,
            longitude,
            address,
        } = req.body;

        const validCategories = [
            "Art and design",
            "Fitness and wellness",
            "Food and drink",
            "History and culture",
            "Nature and outdoors",
        ];

        if (!category || !validCategories.includes(category)) {
            return res.status(400).json({
                success: false,
                message: "Please select a valid experience category.",
            });
        }

        const updateData = { category };
        if (subCategory) updateData.subCategory = subCategory;

        if (city && city.trim()) {
            updateData.location = {
                city: city.trim(),
                state: state ? state.trim() : "",
                country: country ? country.trim() : "India",
                latitude: latitude ? Number(latitude) : 28.6139,
                longitude: longitude ? Number(longitude) : 77.209,
                address: address ? address.trim() : `${city.trim()}${state ? ', ' + state.trim() : ''}`,
            };
        }

        let experience;
        if (draftId) {
            experience = await Experience.findOneAndUpdate(
                { _id: draftId, host: req.user._id },
                updateData,
                { new: true }
            );
        }

        if (!experience) {
            experience = await Experience.create({
                host: req.user._id,
                ...updateData,
                status: LISTING_STATUS.DRAFT,
            });
        }

        // If AJAX request, send JSON
        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                experienceId: experience._id,
                nextUrl: `/host/experience/${experience._id}/host`,
            });
        }

        // Otherwise redirect to next step: Host Experience Builder
        return res.redirect(`/host/experience/${experience._id}/host`);
    } catch (err) {
        console.error("Error saving experience data:", err);
        return res.status(500).json({
            success: false,
            message: "Failed to save experience details. Please try again.",
        });
    }
};

// GET /host/experience/:id/host (About You - Step 1 of 7: How many years have you worked in [category]?)
export const getExperienceHostAbout = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.redirect("/host/add-experience");
        }

        res.render("host/experienceHostStep1.ejs", {
            currentPage: "host",
            user: req.user,
            experience,
            currentStepNumber: 1,
            totalSteps: 7,
        });
    } catch (err) {
        console.error("Error in getExperienceHostAbout:", err);
        res.redirect("/host/add-experience");
    }
};

// POST /host/experience/:id/host (Save Step 1 - Years of experience)
export const postExperienceHostAbout = async (req, res) => {
    try {
        const { yearsOfExperience } = req.body;
        const years = Number(yearsOfExperience) || 0;

        const experience = await Experience.findOneAndUpdate(
            { _id: req.params.id, host: req.user._id },
            { 
                yearsOfExperience: Math.max(0, Math.min(75, years)),
                currentStep: 2,
            },
            { new: true }
        );

        if (!experience) {
            return res.status(404).json({ success: false, message: "Experience not found" });
        }

        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                experienceId: experience._id,
                yearsOfExperience: experience.yearsOfExperience,
                nextUrl: `/host/experience/${experience._id}/qualifications`,
            });
        }

        return res.redirect(`/host/experience/${experience._id}/qualifications`);
    } catch (err) {
        console.error("Error saving experience host details:", err);
        return res.status(500).json({ success: false, message: "Failed to save details" });
    }
};

// GET /host/experience/:id/qualifications (Showcase your expertise - media_1795329770282_17076dd6.png)
export const getExperienceHostQualifications = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.redirect("/host/add-experience");
        }

        res.render("host/experienceHostQualifications.ejs", {
            currentPage: "host",
            user: req.user,
            experience,
            currentStepNumber: 1,
            totalSteps: 7,
        });
    } catch (err) {
        console.error("Error in getExperienceHostQualifications:", err);
        res.redirect("/host/add-experience");
    }
};

// POST /host/experience/:id/qualifications (Save Intro Title, Qualifications, Recognition)
export const postExperienceHostQualifications = async (req, res) => {
    try {
        const { hostIntroTitle, hostQualifications, hostRecognition } = req.body;

        const updateData = {};
        if (hostIntroTitle !== undefined) updateData.hostIntroTitle = hostIntroTitle.trim();
        if (hostQualifications !== undefined) updateData.hostQualifications = hostQualifications.trim();
        if (hostRecognition !== undefined) updateData.hostRecognition = hostRecognition.trim();
        updateData.currentStep = 2;

        const experience = await Experience.findOneAndUpdate(
            { _id: req.params.id, host: req.user._id },
            updateData,
            { new: true }
        );

        if (!experience) {
            return res.status(404).json({ success: false, message: "Experience not found" });
        }

        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                experienceId: experience._id,
                experience,
                nextUrl: `/host/experience/${experience._id}/online-profiles`,
            });
        }

        return res.redirect(`/host/experience/${experience._id}/online-profiles`);
    } catch (err) {
        console.error("Error saving host qualifications:", err);
        return res.status(500).json({ success: false, message: "Failed to save qualifications" });
    }
};

// GET /host/experience/:id/online-profiles (Step 1 of 7 - Add your online profiles)
export const getExperienceOnlineProfiles = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.redirect("/host/add-experience");
        }

        res.render("host/experienceOnlineProfiles.ejs", {
            currentPage: "host",
            user: req.user,
            experience,
            currentStepNumber: 1,
            totalSteps: 7,
        });
    } catch (err) {
        console.error("Error in getExperienceOnlineProfiles:", err);
        res.redirect("/host/add-experience");
    }
};

// POST /host/experience/:id/online-profiles (Add/Update online profile links)
export const postExperienceOnlineProfiles = async (req, res) => {
    try {
        const { platform, url, profiles } = req.body;

        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.status(404).json({ success: false, message: "Experience not found" });
        }

        // If an array of profiles sent (e.g. from frontend state)
        if (Array.isArray(profiles)) {
            experience.onlineProfiles = profiles.filter(p => p && p.url && p.url.trim());
        } else if (url && url.trim()) {
            experience.onlineProfiles.push({
                platform: platform || "website",
                url: url.trim(),
            });
        }

        experience.currentStep = 2;
        await experience.save();

        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                experienceId: experience._id,
                onlineProfiles: experience.onlineProfiles,
                nextUrl: `/host/experience/${experience._id}/business-type`,
            });
        }

        return res.redirect(`/host/experience/${experience._id}/business-type`);
    } catch (err) {
        console.error("Error saving online profiles:", err);
        return res.status(500).json({ success: false, message: "Failed to save profile link" });
    }
};

// DELETE /host/experience/:id/online-profiles/:profileIndex
export const deleteExperienceOnlineProfile = async (req, res) => {
    try {
        const index = parseInt(req.params.profileIndex, 10);
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.status(404).json({ success: false, message: "Experience not found" });
        }

        if (!isNaN(index) && index >= 0 && index < experience.onlineProfiles.length) {
            experience.onlineProfiles.splice(index, 1);
            await experience.save();
        }

        return res.json({
            success: true,
            onlineProfiles: experience.onlineProfiles,
        });
    } catch (err) {
        console.error("Error deleting online profile:", err);
        return res.status(500).json({ success: false, message: "Failed to remove link" });
    }
};

// GET /host/experience/:id/business-type (Step 1 of 7 - Residential Address & Business Hosting)
export const getExperienceBusinessType = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.redirect("/host/add-experience");
        }

        res.render("host/experienceBusinessType.ejs", {
            currentPage: "host",
            user: req.user,
            experience,
            currentStepNumber: 1,
            totalSteps: 7,
        });
    } catch (err) {
        console.error("Error in getExperienceBusinessType:", err);
        res.redirect("/host/add-experience");
    }
};

// POST /host/experience/:id/business-type (Save Residential Address & Business Hosting)
export const postExperienceBusinessType = async (req, res) => {
    try {
        const {
            country,
            flatHouse,
            streetAddress,
            landmark,
            locality,
            city,
            state,
            pinCode,
            isBusinessHosting,
        } = req.body;

        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.status(404).json({ success: false, message: "Experience not found" });
        }

        experience.hostResidentialAddress = {
            country: country || "India",
            flatHouse: flatHouse ? flatHouse.trim() : "",
            streetAddress: streetAddress ? streetAddress.trim() : "",
            landmark: landmark ? landmark.trim() : "",
            locality: locality ? locality.trim() : "",
            city: city ? city.trim() : "",
            state: state ? state.trim() : "",
            pinCode: pinCode ? pinCode.trim() : "",
        };

        if (isBusinessHosting !== undefined && isBusinessHosting !== null) {
            experience.isBusinessHosting = (isBusinessHosting === true || isBusinessHosting === "true" || isBusinessHosting === "yes");
        }

        experience.currentStep = 2; // Step 1 completed -> Proceed to Step 2
        await experience.save();

        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                experienceId: experience._id,
                nextUrl: `/host/experience/${experience._id}/location`,
            });
        }

        return res.redirect(`/host/experience/${experience._id}/location`);
    } catch (err) {
        console.error("Error saving business type & address:", err);
        return res.status(500).json({ success: false, message: "Failed to save information" });
    }
};

// GET /host/experience/:id/location (Location Step 2 of 7 - media_1795364488011_22454d6c.png)
export const getExperienceLocation = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.redirect("/host/add-experience");
        }

        res.render("host/experienceLocation.ejs", {
            currentPage: "host",
            user: req.user,
            experience,
            currentStepNumber: 2,
            totalSteps: 7,
        });
    } catch (err) {
        console.error("Error in getExperienceLocation:", err);
        res.redirect("/host/add-experience");
    }
};

// POST /host/experience/:id/location (Save Meeting Location & Confirmation)
export const postExperienceLocation = async (req, res) => {
    try {
        const {
            country,
            flatHouse,
            streetAddress,
            landmark,
            locality,
            city,
            state,
            pinCode,
            address,
            latitude,
            longitude,
        } = req.body;

        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.status(404).json({ success: false, message: "Experience not found" });
        }

        const formattedAddress = address && address.trim().length > 0 
            ? address.trim() 
            : [flatHouse, streetAddress, landmark, locality, city, state, pinCode, country].filter(Boolean).join(", ");

        experience.location = {
            address: formattedAddress,
            flatHouse: flatHouse ? flatHouse.trim() : (experience.location?.flatHouse || ""),
            streetAddress: streetAddress ? streetAddress.trim() : (experience.location?.streetAddress || ""),
            landmark: landmark ? landmark.trim() : (experience.location?.landmark || ""),
            locality: locality ? locality.trim() : (experience.location?.locality || ""),
            city: city ? city.trim() : (experience.location?.city || ""),
            state: state ? state.trim() : (experience.location?.state || ""),
            pinCode: pinCode ? pinCode.trim() : (experience.location?.pinCode || ""),
            country: country ? country.trim() : (experience.location?.country || "India"),
            latitude: latitude !== undefined && latitude !== null && !isNaN(Number(latitude))
                ? Number(latitude)
                : (experience.location?.latitude || 28.6139),
            longitude: longitude !== undefined && longitude !== null && !isNaN(Number(longitude))
                ? Number(longitude)
                : (experience.location?.longitude || 77.2090),
        };

        experience.currentStep = 3; // Move to Step 3
        await experience.save();

        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                experienceId: experience._id,
                experience,
                nextUrl: `/host/experience/${experience._id}/photos`,
            });
        }

        return res.redirect(`/host/experience/${experience._id}/photos`);
    } catch (err) {
        console.error("Error saving experience location:", err);
        return res.status(500).json({ success: false, message: "Failed to save location" });
    }
};

// GET /host/experience/:id/photos (Photos Step 3 of 7 - media_1795367095054_ad008ff2.jpg)
export const getExperiencePhotos = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.redirect("/host/add-experience");
        }

        res.render("host/experiencePhotos.ejs", {
            currentPage: "host",
            user: req.user,
            experience,
            currentStepNumber: 3,
            totalSteps: 7,
        });
    } catch (err) {
        console.error("Error in getExperiencePhotos:", err);
        res.redirect("/host/add-experience");
    }
};

// POST /host/experience/:id/photos (Save Photos List)
export const postExperiencePhotos = async (req, res) => {
    try {
        let { photos } = req.body;

        if (typeof photos === "string") {
            try {
                photos = JSON.parse(photos);
            } catch (e) {
                photos = photos ? [photos] : [];
            }
        }

        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.status(404).json({ success: false, message: "Experience not found" });
        }

        if (Array.isArray(photos)) {
            experience.photos = photos.filter(p => p && typeof p === "string" && p.trim().length > 0);
        }

        experience.currentStep = 4; // Move to Step 4
        await experience.save();

        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                experienceId: experience._id,
                experience,
                nextUrl: `/host/experience/${experience._id}/agenda`,
            });
        }

        return res.redirect(`/host/experience/${experience._id}/agenda`);
    } catch (err) {
        console.error("Error saving experience photos:", err);
        return res.status(500).json({ success: false, message: "Failed to save photos" });
    }
};

// GET /host/experience/:id/agenda (Itinerary Intro Step 4 of 7 - media_1795373491094_731bb7c8.png)
export const getExperienceAgenda = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.redirect("/host/add-experience");
        }

        res.render("host/experienceAgenda.ejs", {
            currentPage: "host",
            user: req.user,
            experience,
            currentStepNumber: 4,
            totalSteps: 7,
        });
    } catch (err) {
        console.error("Error in getExperienceAgenda:", err);
        res.redirect("/host/add-experience");
    }
};

// POST /host/experience/:id/agenda (Save Itinerary / Agenda)
export const postExperienceAgenda = async (req, res) => {
    try {
        let { itinerary } = req.body;

        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.status(404).json({ success: false, message: "Experience not found" });
        }

        if (typeof itinerary === "string") {
            try {
                itinerary = JSON.parse(itinerary);
            } catch (e) {
                itinerary = [];
            }
        }

        if (Array.isArray(itinerary)) {
            experience.itinerary = itinerary.filter(item => item && item.title && item.title.trim().length > 0);
        }

        experience.currentStep = 5; // Move to Step 5
        await experience.save();

        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                experienceId: experience._id,
                experience,
                nextUrl: `/host/experience/${experience._id}/guest_count`,
            });
        }

        return res.redirect(`/host/experience/${experience._id}/guest_count`);
    } catch (err) {
        console.error("Error saving agenda:", err);
        return res.status(500).json({ success: false, message: "Failed to save agenda" });
    }
};

// POST /host/experience/:id/agenda/activity (Add a single activity)
export const postExperienceAddActivity = async (req, res) => {
    try {
        const { title, description, duration, photo } = req.body;

        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.status(404).json({ success: false, message: "Experience not found" });
        }

        const newActivity = {
            title: title ? title.trim() : "Activity",
            description: description ? description.trim() : "",
            duration: duration ? String(duration).trim() : "60 mins",
            photo: photo ? photo.trim() : (experience.photos?.[0] || ""),
        };

        experience.itinerary.push(newActivity);
        await experience.save();

        return res.json({
            success: true,
            itinerary: experience.itinerary,
            activity: newActivity,
        });
    } catch (err) {
        console.error("Error adding activity:", err);
        return res.status(500).json({ success: false, message: "Failed to add activity" });
    }
};

// DELETE /host/experience/:id/agenda/activity/:activityIndex
export const deleteExperienceActivity = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.status(404).json({ success: false, message: "Experience not found" });
        }

        const index = parseInt(req.params.activityIndex, 10);
        if (!isNaN(index) && index >= 0 && index < experience.itinerary.length) {
            experience.itinerary.splice(index, 1);
            await experience.save();
        }

        return res.json({
            success: true,
            itinerary: experience.itinerary,
        });
    } catch (err) {
        console.error("Error deleting activity:", err);
        return res.status(500).json({ success: false, message: "Failed to delete activity" });
    }
};

// POST /host/experience/:id/photos/upload (Upload Photo Files or URLs)
export const uploadExperiencePhotos = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.status(404).json({ success: false, message: "Experience not found" });
        }

        const newPhotoUrls = [];

        // Check if files uploaded via multer
        if (req.files && Array.isArray(req.files) && req.files.length > 0) {
            for (const file of req.files) {
                if (file.path && file.path.startsWith("http")) {
                    newPhotoUrls.push(file.path);
                } else if (file.filename) {
                    newPhotoUrls.push(`/images/experiences/uploads/${file.filename}`);
                }
            }
        } else if (req.file) {
            if (req.file.path && req.file.path.startsWith("http")) {
                newPhotoUrls.push(req.file.path);
            } else if (req.file.filename) {
                newPhotoUrls.push(`/images/experiences/uploads/${req.file.filename}`);
            }
        }

        // Also check if URLs were sent in body
        if (req.body.photoUrls) {
            let directUrls = req.body.photoUrls;
            if (typeof directUrls === "string") {
                try {
                    directUrls = JSON.parse(directUrls);
                } catch (e) {
                    directUrls = [directUrls];
                }
            }
            if (Array.isArray(directUrls)) {
                for (const u of directUrls) {
                    if (u && typeof u === "string" && u.trim().length > 0) {
                        newPhotoUrls.push(u.trim());
                    }
                }
            }
        }

        if (newPhotoUrls.length > 0) {
            experience.photos.push(...newPhotoUrls);
            await experience.save();
        }

        return res.json({
            success: true,
            photos: experience.photos,
            addedUrls: newPhotoUrls,
        });
    } catch (err) {
        console.error("Error uploading experience photos:", err);
        return res.status(500).json({ success: false, message: "Failed to upload photos" });
    }
};

// DELETE /host/experience/:id/photos/:photoIndex
export const deleteExperiencePhoto = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.status(404).json({ success: false, message: "Experience not found" });
        }

        const index = parseInt(req.params.photoIndex, 10);
        if (!isNaN(index) && index >= 0 && index < experience.photos.length) {
            experience.photos.splice(index, 1);
            await experience.save();
        }

        return res.json({
            success: true,
            photos: experience.photos,
        });
    } catch (err) {
        console.error("Error deleting experience photo:", err);
        return res.status(500).json({ success: false, message: "Failed to delete photo" });
    }
};

// POST /host/experience/:id/save-exit
export const postExperienceSaveExit = async (req, res) => {
    try {
        const {
            yearsOfExperience,
            hostIntroTitle,
            hostQualifications,
            hostRecognition,
            onlineProfiles,
            address,
            city,
            state,
            country,
            latitude,
            longitude,
            photos,
        } = req.body;
        const updateData = {};
        if (yearsOfExperience !== undefined) {
            updateData.yearsOfExperience = Math.max(0, Math.min(75, Number(yearsOfExperience) || 0));
        }
        if (hostIntroTitle !== undefined) updateData.hostIntroTitle = hostIntroTitle.trim();
        if (hostQualifications !== undefined) updateData.hostQualifications = hostQualifications.trim();
        if (hostRecognition !== undefined) updateData.hostRecognition = hostRecognition.trim();
        if (Array.isArray(onlineProfiles)) {
            updateData.onlineProfiles = onlineProfiles.filter(p => p && p.url && p.url.trim());
        }
        if (Array.isArray(photos)) {
            updateData.photos = photos.filter(p => p && typeof p === "string" && p.trim().length > 0);
        }
        if (address || city || state || latitude || longitude) {
            updateData.location = {
                address: address ? address.trim() : "",
                city: city ? city.trim() : "",
                state: state ? state.trim() : "",
                country: country ? country.trim() : "India",
                latitude: latitude ? Number(latitude) : 28.6139,
                longitude: longitude ? Number(longitude) : 77.2090,
            };
        }

        if (Object.keys(updateData).length > 0) {
            await Experience.findOneAndUpdate(
                { _id: req.params.id, host: req.user._id },
                updateData
            );
        }
        return res.redirect("/host/today");
    } catch (err) {
        console.error("Error in save-exit:", err);
        return res.redirect("/host/today");
    }
};

// GET /host/experience/:id/guest_count (Step 5 of 7 - media_1795377621862_493ebf12.png)
export const getExperienceGuestCount = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.redirect("/host/add-experience");
        }

        res.render("host/experienceGuestCount.ejs", {
            currentPage: "host",
            user: req.user,
            experience,
            currentStepNumber: 5,
            totalSteps: 7,
        });
    } catch (err) {
        console.error("Error in getExperienceGuestCount:", err);
        res.redirect("/host/add-experience");
    }
};

// POST /host/experience/:id/guest_count
export const postExperienceGuestCount = async (req, res) => {
    try {
        const { maxGroupSize } = req.body;

        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.status(404).json({ success: false, message: "Experience not found" });
        }

        const count = Math.max(1, Math.min(50, parseInt(maxGroupSize, 10) || 5));
        experience.maxGroupSize = count;
        await experience.save();

        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                experienceId: experience._id,
                maxGroupSize: count,
                nextUrl: `/host/experience/${experience._id}/price`,
            });
        }

        return res.redirect(`/host/experience/${experience._id}/price`);
    } catch (err) {
        console.error("Error saving guest count:", err);
        return res.status(500).json({ success: false, message: "Failed to save guest count" });
    }
};

// GET /host/experience/:id/price (Pricing Multi-Stage Flow - media_1795377669971_4e0744e0.png to media_1795377747346_2df72f73.png)
export const getExperiencePrice = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.redirect("/host/add-experience");
        }

        res.render("host/experiencePrice.ejs", {
            currentPage: "host",
            user: req.user,
            experience,
            currentStepNumber: 5,
            totalSteps: 7,
        });
    } catch (err) {
        console.error("Error in getExperiencePrice:", err);
        res.redirect("/host/add-experience");
    }
};

// POST /host/experience/:id/price (Save Price per guest & Private group minimum)
export const postExperiencePrice = async (req, res) => {
    try {
        const { pricePerGuest, privateGroupMinimum } = req.body;

        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.status(404).json({ success: false, message: "Experience not found" });
        }

        const price = Math.max(0, parseInt(String(pricePerGuest).replace(/[^\d]/g, ""), 10) || 0);
        const groupMin = Math.max(0, parseInt(String(privateGroupMinimum).replace(/[^\d]/g, ""), 10) || 0);

        experience.pricePerGuest = price;
        experience.privateGroupMinimum = groupMin;
        experience.currentStep = 6;
        await experience.save();

        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                experienceId: experience._id,
                pricePerGuest: price,
                privateGroupMinimum: groupMin,
                nextUrl: `/host/experience/${experience._id}/whats_included`,
            });
        }

        return res.redirect(`/host/experience/${experience._id}/whats_included`);
    } catch (err) {
        console.error("Error saving pricing:", err);
        return res.status(500).json({ success: false, message: "Failed to save pricing" });
    }
};

// GET /host/experience/:id/whats_included (Share what's included - media_1795418094993_3f896047.png)
export const getExperienceWhatsIncluded = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.redirect("/host/add-experience");
        }

        res.render("host/experienceWhatsIncluded.ejs", {
            currentPage: "host",
            user: req.user,
            experience,
            currentStepNumber: 5,
            totalSteps: 7,
        });
    } catch (err) {
        console.error("Error in getExperienceWhatsIncluded:", err);
        res.redirect("/host/add-experience");
    }
};

// POST /host/experience/:id/whats_included (Save itemsProvided)
export const postExperienceWhatsIncluded = async (req, res) => {
    try {
        let { itemsProvided } = req.body;

        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.status(404).json({ success: false, message: "Experience not found" });
        }

        if (typeof itemsProvided === "string") {
            try {
                itemsProvided = JSON.parse(itemsProvided);
            } catch (e) {
                itemsProvided = itemsProvided.split(",").map(s => s.trim()).filter(Boolean);
            }
        }

        if (!Array.isArray(itemsProvided)) {
            itemsProvided = [];
        }

        experience.itemsProvided = itemsProvided;
        experience.currentStep = 6;
        await experience.save();

        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                experienceId: experience._id,
                itemsProvided,
                nextUrl: `/host/experience/${experience._id}/discounts`,
            });
        }

        return res.redirect(`/host/experience/${experience._id}/discounts`);
    } catch (err) {
        console.error("Error saving whats_included:", err);
        return res.status(500).json({ success: false, message: "Failed to save whats included" });
    }
};

// GET /host/experience/:id/discounts (Step 5 of 7 - Add discounts)
export const getExperienceDiscounts = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.redirect("/host/add-experience");
        }

        res.render("host/experienceDiscounts.ejs", {
            currentPage: "host",
            user: req.user,
            experience,
            currentStepNumber: 5,
            totalSteps: 7,
        });
    } catch (err) {
        console.error("Error in getExperienceDiscounts:", err);
        res.redirect("/host/add-experience");
    }
};

// POST /host/experience/:id/discounts (Save discounts)
export const postExperienceDiscounts = async (req, res) => {
    try {
        const {
            limitedTimeEnabled,
            limitedTimePercentage,
            earlyBirdEnabled,
            earlyBirdPercentage,
            largeGroupEnabled,
            largeGroupMinGuests,
            largeGroupPercentage,
        } = req.body;

        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.status(404).json({ success: false, message: "Experience not found" });
        }

        experience.discounts = {
            limitedTime: {
                enabled: limitedTimeEnabled === true || limitedTimeEnabled === "true",
                percentage: Number(limitedTimePercentage) || 20,
            },
            earlyBird: {
                enabled: earlyBirdEnabled === true || earlyBirdEnabled === "true",
                percentage: Number(earlyBirdPercentage) || 20,
            },
            largeGroup: {
                enabled: largeGroupEnabled === true || largeGroupEnabled === "true",
                minGuests: Number(largeGroupMinGuests) || 4,
                percentage: Number(largeGroupPercentage) || 10,
            },
        };

        experience.currentStep = 6;
        await experience.save();

        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                experienceId: experience._id,
                discounts: experience.discounts,
                nextUrl: `/host/experience/${experience._id}/legal_questions`,
            });
        }

        return res.redirect(`/host/experience/${experience._id}/legal_questions`);
    } catch (err) {
        console.error("Error saving discounts:", err);
        return res.status(500).json({ success: false, message: "Failed to save discounts" });
    }
};

// GET /host/experience/:id/legal_questions (Step 6 of 7 - Details / Legal questions)
export const getExperienceLegalQuestions = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.redirect("/host/add-experience");
        }

        res.render("host/experienceLegalQuestions.ejs", {
            currentPage: "host",
            user: req.user,
            experience,
            currentStepNumber: 6,
            totalSteps: 7,
        });
    } catch (err) {
        console.error("Error in getExperienceLegalQuestions:", err);
        res.redirect("/host/add-experience");
    }
};

// POST /host/experience/:id/legal_questions (Save legal questions answers)
export const postExperienceLegalQuestions = async (req, res) => {
    try {
        let { operatesVehicle, vehicleTypes, thirdPartyTransport } = req.body;

        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.status(404).json({ success: false, message: "Experience not found" });
        }

        if (typeof vehicleTypes === "string") {
            try {
                vehicleTypes = JSON.parse(vehicleTypes);
            } catch (e) {
                vehicleTypes = vehicleTypes.split(",").map(s => s.trim()).filter(Boolean);
            }
        }
        if (!Array.isArray(vehicleTypes)) {
            vehicleTypes = [];
        }

        experience.legalQuestions = {
            operatesVehicle: operatesVehicle || "",
            vehicleTypes: operatesVehicle === "yes" ? vehicleTypes : [],
            thirdPartyTransport: thirdPartyTransport || "",
            agreedToTerms: true,
        };

        experience.currentStep = 6;
        await experience.save();

        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                experienceId: experience._id,
                legalQuestions: experience.legalQuestions,
                nextUrl: `/host/experience/${experience._id}/description`,
            });
        }

        return res.redirect(`/host/experience/${experience._id}/description`);
    } catch (err) {
        console.error("Error saving legal questions:", err);
        return res.status(500).json({ success: false, message: "Failed to save legal questions" });
    }
};

// GET /host/experience/:id/description (Step 7 of 7 Intro - Add experience title & description)
export const getExperienceDescriptionIntro = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.redirect("/host/add-experience");
        }

        res.render("host/experienceDescriptionIntro.ejs", {
            currentPage: "host",
            user: req.user,
            experience,
            currentStepNumber: 7,
            totalSteps: 7,
        });
    } catch (err) {
        console.error("Error in getExperienceDescriptionIntro:", err);
        res.redirect("/host/add-experience");
    }
};

// POST /host/experience/:id/description (Page 1 Intro -> Advances to Page 2 Suggestions)
export const postExperienceDescriptionIntro = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.status(404).json({ success: false, message: "Experience not found" });
        }

        experience.currentStep = 7;
        await experience.save();

        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                experienceId: experience._id,
                nextUrl: `/host/experience/${experience._id}/description_suggestions`,
            });
        }

        return res.redirect(`/host/experience/${experience._id}/description_suggestions`);
    } catch (err) {
        console.error("Error in postExperienceDescriptionIntro:", err);
        return res.status(500).json({ success: false, message: "Failed to proceed" });
    }
};

// GET /host/experience/:id/description_suggestions (Step 7 Page 2 - Phased Loading & 3 Options Selection)
export const getExperienceDescriptionSuggestions = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.redirect("/host/add-experience");
        }

        res.render("host/experienceDescriptionSuggestions.ejs", {
            currentPage: "host",
            user: req.user,
            experience,
            currentStepNumber: 7,
            totalSteps: 7,
        });
    } catch (err) {
        console.error("Error in getExperienceDescriptionSuggestions:", err);
        res.redirect("/host/add-experience");
    }
};

// POST /host/experience/:id/description_suggestions (Save Selected/Edited Title & Description)
export const postExperienceDescriptionSuggestions = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.status(404).json({ success: false, message: "Experience not found" });
        }

        const { title, description } = req.body;
        if (title && typeof title === "string") {
            experience.title = title.trim();
        }
        if (description && typeof description === "string") {
            experience.description = description.trim();
        }

        experience.currentStep = 7;
        await experience.save();

        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                experienceId: experience._id,
                nextUrl: `/host/experience/${experience._id}/review`,
            });
        }

        return res.redirect(`/host/experience/${experience._id}/review`);
    } catch (err) {
        console.error("Error in postExperienceDescriptionSuggestions:", err);
        return res.status(500).json({ success: false, message: "Failed to save title and description" });
    }
};

// GET /host/experience/:id/review (Final Step: Publish your listing - Luxury Dark Mode Review)
export const getExperienceReview = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.redirect("/host/add-experience");
        }

        res.render("host/experienceReview.ejs", {
            currentPage: "host",
            user: req.user,
            experience,
            currentStepNumber: 7,
            totalSteps: 7,
        });
    } catch (err) {
        console.error("Error in getExperienceReview:", err);
        res.redirect("/host/add-experience");
    }
};

// POST /host/experience/:id/publish (Submit listing for review & publication)
export const postExperiencePublish = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.status(404).json({ success: false, message: "Experience not found" });
        }

        experience.status = LISTING_STATUS.PENDING;
        experience.submittedAt = new Date();
        experience.currentStep = 7;
        await experience.save();
        await recordHostSubmissionHistory(experience, "experience", req.user);

        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                message: "Experience submitted for review successfully!",
                experienceId: experience._id,
                nextUrl: `/host/experience/${experience._id}/celebration`,
            });
        }

        return res.redirect(`/host/experience/${experience._id}/celebration`);
    } catch (err) {
        console.error("Error in postExperiencePublish:", err);
        return res.status(500).json({ success: false, message: "Failed to publish experience" });
    }
};

// GET /host/experience/:id/celebration (Submission Celebration Page with 2-Phase Animation)
export const getExperienceCelebration = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.redirect("/host/add-experience");
        }

        res.render("host/experienceCelebration.ejs", {
            currentPage: "host",
            user: req.user,
            experience,
        });
    } catch (err) {
        console.error("Error in getExperienceCelebration:", err);
        res.redirect("/host/today");
    }
};

// GET /host/experience/:id/details (Luxury Airbnb Experience Listing Editor matching 8 Screenshots)
export const getExperienceDetails = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.redirect("/host/add-experience");
        }

        // Active section from params (media, title, pricing, itinerary, location, etc.)
        const activeSection = req.params.section || "media";

        // Category-tailored fallback photos if none exist or fewer than 5
        const defaultPhotosByCategory = {
            "Art and design": [
                "https://images.unsplash.com/photo-1579783900882-c0d3dad7b119?auto=format&fit=crop&w=1200&q=80",
                "https://images.unsplash.com/photo-1513364776144-60967b0f800f?auto=format&fit=crop&w=800&q=80",
                "https://images.unsplash.com/photo-1460661419201-fd4cecdf8a8b?auto=format&fit=crop&w=800&q=80",
                "https://images.unsplash.com/photo-1547826039-bfc35e0f1ea8?auto=format&fit=crop&w=800&q=80",
                "https://images.unsplash.com/photo-1582561424760-0321d75e81fa?auto=format&fit=crop&w=800&q=80"
            ],
            "Food and drink": [
                "https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&w=1200&q=80",
                "https://images.unsplash.com/photo-1504674900247-0877df9cc836?auto=format&fit=crop&w=800&q=80",
                "https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=800&q=80",
                "https://images.unsplash.com/photo-1414235077428-338989a2e8c0?auto=format&fit=crop&w=800&q=80",
                "https://images.unsplash.com/photo-1559339352-11d035aa65de?auto=format&fit=crop&w=800&q=80"
            ],
            "Fitness and wellness": [
                "https://images.unsplash.com/photo-1544367567-0f2fcb009e0b?auto=format&fit=crop&w=1200&q=80",
                "https://images.unsplash.com/photo-1506126613408-eca07ce68773?auto=format&fit=crop&w=800&q=80",
                "https://images.unsplash.com/photo-1518611012118-696072aa579a?auto=format&fit=crop&w=800&q=80",
                "https://images.unsplash.com/photo-1540420773420-3366772f4999?auto=format&fit=crop&w=800&q=80",
                "https://images.unsplash.com/photo-1575052814086-f385e2e2ad1b?auto=format&fit=crop&w=800&q=80"
            ],
            "History and culture": [
                "https://images.unsplash.com/photo-1548013146-72479768bada?auto=format&fit=crop&w=1200&q=80",
                "https://images.unsplash.com/photo-1524492412937-b28074a5d7da?auto=format&fit=crop&w=800&q=80",
                "https://images.unsplash.com/photo-1564507592333-c60657eea523?auto=format&fit=crop&w=800&q=80",
                "https://images.unsplash.com/photo-1599839575945-a9e5af0c3fa5?auto=format&fit=crop&w=800&q=80",
                "https://images.unsplash.com/photo-1587474260584-136574528ed5?auto=format&fit=crop&w=800&q=80"
            ],
            "Nature and outdoors": [
                "https://images.unsplash.com/photo-1506744038136-46273834b3fb?auto=format&fit=crop&w=1200&q=80",
                "https://images.unsplash.com/photo-1469474968028-56623f02e42e?auto=format&fit=crop&w=800&q=80",
                "https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?auto=format&fit=crop&w=800&q=80",
                "https://images.unsplash.com/photo-1501785888041-af3ef285b470?auto=format&fit=crop&w=800&q=80",
                "https://images.unsplash.com/photo-1447752875215-b2761acb3c5d?auto=format&fit=crop&w=800&q=80"
            ]
        };

        const categoryFallbacks = defaultPhotosByCategory[experience.category] || defaultPhotosByCategory["Art and design"];
        const photosList = (experience.photos && experience.photos.length > 0) ? experience.photos : categoryFallbacks;

        res.render("host/experienceDetails.ejs", {
            currentPage: "host-listings",
            user: req.user,
            experience,
            photosList,
            activeSection,
        });
    } catch (err) {
        console.error("Error fetching experience details:", err);
        res.redirect("/host/listings");
    }
};

// POST /host/experience/:id/details/update (Unified AJAX/Form Update for Listing Editor)
export const postExperienceDetailsUpdate = async (req, res) => {
    try {
        const experience = await Experience.findOne({
            _id: req.params.id,
            host: req.user._id,
        });

        if (!experience) {
            return res.status(404).json({ success: false, message: "Experience not found" });
        }

        const prevStatus = normalizeListingStatus(experience.status);
        const {
            title,
            description,
            price,
            privateGroupMinimum,
            photos,
            maxGroupSize,
            itemsProvided,
            itinerary,
        } = req.body;

        let significantChange = false;
        if (title !== undefined && String(title).trim() !== String(experience.title || "")) {
            experience.title = String(title).trim();
            significantChange = true;
        }
        if (description !== undefined && String(description).trim() !== String(experience.description || "")) {
            experience.description = String(description).trim();
            significantChange = true;
        }
        if (price !== undefined && Number(price) !== Number(experience.price)) {
            experience.price = Number(price) || 0;
            significantChange = true;
        }
        if (privateGroupMinimum !== undefined) experience.privateGroupMinimum = Number(privateGroupMinimum) || 0;
        if (maxGroupSize !== undefined) experience.maxGroupSize = Number(maxGroupSize) || 5;

        if (photos !== undefined) {
            let photoArray = photos;
            if (typeof photos === "string") {
                try { photoArray = JSON.parse(photos); } catch (e) { photoArray = [photos]; }
            }
            if (Array.isArray(photoArray)) {
                experience.photos = photoArray.filter(p => p && typeof p === "string" && p.trim().length > 0);
                significantChange = true;
            }
        }

        if (itemsProvided !== undefined) {
            let items = itemsProvided;
            if (typeof itemsProvided === "string") {
                try { items = JSON.parse(itemsProvided); } catch (e) { items = itemsProvided.split(",").map(s => s.trim()); }
            }
            if (Array.isArray(items)) {
                experience.itemsProvided = items;
            }
        }

        if (itinerary !== undefined) {
            let itin = itinerary;
            if (typeof itinerary === "string") {
                try { itin = JSON.parse(itinerary); } catch (e) { itin = []; }
            }
            if (Array.isArray(itin)) {
                experience.itinerary = itin;
            }
        }

        // Security: Hosts can never self-approve or directly set status via details/update.
        await experience.save();
        if (significantChange) {
            await handleSignificantListingEdit(experience, "experience", req.user, prevStatus);
        }

        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                message: "Listing updated successfully",
                experience,
            });
        }

        return res.redirect(`/host/experience/${experience._id}/details`);
    } catch (err) {
        console.error("Error in postExperienceDetailsUpdate:", err);
        return res.status(500).json({ success: false, message: "Failed to update listing details" });
    }
};
