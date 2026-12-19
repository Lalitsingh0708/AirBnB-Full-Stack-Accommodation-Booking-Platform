import Service from "../models/Service.js";
import path from "path";
import fs from "fs";
import multer from "multer";
import { LISTING_STATUS, normalizeListingStatus } from "../utils/listingStatus.js";
import { handleSignificantListingEdit, recordHostSubmissionHistory } from "./hostModerationController.js";

const serviceUploadDir = path.join(process.cwd(), "public", "images", "services", "uploads");
if (!fs.existsSync(serviceUploadDir)) {
    fs.mkdirSync(serviceUploadDir, { recursive: true });
}

const serviceDiskStorage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, serviceUploadDir),
    filename: (req, file, cb) => {
        const unique = Date.now() + "-" + Math.round(Math.random() * 1e9);
        const ext = path.extname(file.originalname) || ".jpg";
        cb(null, "svc-photo-" + unique + ext);
    }
});

export const serviceUpload = multer({
    storage: serviceDiskStorage,
    limits: { fileSize: 15 * 1024 * 1024 }
});

/**
 * Look up a Service by ID and enforce host ownership.
 * Returns null and sends the appropriate error/redirect response when missing or unauthorized.
 */
async function findOwnedService(req, res, isJson = false) {
    const service = await Service.findById(req.params.id);
    if (!service) {
        if (isJson) {
            res.status(404).json({ success: false, message: "Service not found" });
        } else {
            res.redirect("/host/add-service");
        }
        return null;
    }
    if (service.host.toString() !== req.user._id.toString()) {
        if (isJson) {
            res.status(403).json({ success: false, message: "Unauthorized" });
        } else {
            res.redirect("/host/listings");
        }
        return null;
    }
    return service;
}

function wantsJson(req) {
    return Boolean(req.xhr || req.headers.accept?.includes("json") || req.is("json"));
}

function sendStepResponse(req, res, nextUrl, extra = {}) {
    if (wantsJson(req)) {
        return res.json({ success: true, nextUrl, ...extra });
    }
    return res.redirect(nextUrl);
}

const SERVICE_FALLBACK_PHOTOS = {
    "Catering": [
        "https://images.unsplash.com/photo-1555244162-803834f70033?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1519225421980-715cb0215aed?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1414235077428-338989a2e8c0?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1504674900247-0877df9cc836?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1559339352-11d035aa65de?auto=format&fit=crop&w=800&q=80",
    ],
    "Chef": [
        "https://images.unsplash.com/photo-1556910103-1c02745aae4d?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1504674900247-0877df9cc836?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1414235077428-338989a2e8c0?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1577219491135-ce391730fb2c?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&w=800&q=80",
    ],
    "Hairstyling": [
        "https://images.unsplash.com/photo-1560066984-138dadb4c035?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1522337360788-8b13dee7a37e?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1595476108010-b4d1f102b1b1?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1519699047748-de8e457a634e?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1562322140-8baeececf3df?auto=format&fit=crop&w=800&q=80",
    ],
    "Make-up": [
        "https://images.unsplash.com/photo-1512496015851-a90fb38ba796?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1487412947147-5cebf100ffc2?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1516975080664-ed2fc6a32937?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1596462502278-27bfdc403348?auto=format&fit=crop&w=800&q=80",
    ],
    "Massage": [
        "https://images.unsplash.com/photo-1544161515-4ab6ce6db874?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1519823551278-64ac92734fb1?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1600334089648-b0d9d3028eb2?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1515377905703-c4788e51af15?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1540555700478-4be289fbecef?auto=format&fit=crop&w=800&q=80",
    ],
    "Personal training": [
        "https://images.unsplash.com/photo-1571019614242-c5c5dee9f50b?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1534438327276-14e5300c3a48?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1518611012118-696072aa579a?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1581009146145-b5ef050c2e1e?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1549060279-7e168fcee0c2?auto=format&fit=crop&w=800&q=80",
    ],
    "Photography": [
        "https://images.unsplash.com/photo-1516035069371-29a1b244cc32?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1452587925148-ce544e77e70d?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1542038784456-1ea8e935640e?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1502920917128-1aa500764cbd?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1471341971476-ae15ff5dd4ea?auto=format&fit=crop&w=800&q=80",
    ],
    "Prepared meals": [
        "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1490645935967-10de6ba17061?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1504674900247-0877df9cc836?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1498837167922-ddd27525d352?auto=format&fit=crop&w=800&q=80",
    ],
    "Spa treatments": [
        "https://images.unsplash.com/photo-1540555700478-4be289fbecef?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1570172619644-dfd03ed5d881?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1519823551278-64ac92734fb1?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1515377905703-c4788e51af15?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1600334089648-b0d9d3028eb2?auto=format&fit=crop&w=800&q=80",
    ],
};

function getCategoryQuestion(category) {
    const cat = (category || "").trim().toLowerCase();
    switch (cat) {
        case "chef":
            return "How many years have you been a chef?";
        case "massage":
            return "How many years have you been a massage therapist?";
        case "catering":
            return "How many years have you been a caterer?";
        case "hairstyling":
            return "How many years have you been a hairstylist?";
        case "make-up":
            return "How many years have you been a make-up artist?";
        case "personal training":
            return "How many years have you been a personal trainer?";
        case "photography":
            return "How many years have you been a photographer?";
        case "prepared meals":
            return "How many years have you prepared meals?";
        case "spa treatments":
            return "How many years have you provided spa treatments?";
        default:
            return `How many years have you worked in ${cat || "your service"}?`;
    }
}

// GET /setup/services/:id/host-experience or /host/service/:id/host-experience
export const getServiceHostAbout = async (req, res) => {
    try {
        const { id } = req.params;
        const service = await Service.findById(id);

        if (!service) {
            return res.redirect("/host/add-service");
        }

        // Verify ownership
        if (service.host.toString() !== req.user._id.toString()) {
            return res.redirect("/host/listings");
        }

        const questionHeadline = getCategoryQuestion(service.category);

        return res.render("host/serviceHostStep1.ejs", {
            user: req.user,
            service,
            questionHeadline,
            currentPage: "host-service",
        });
    } catch (err) {
        console.error("Error in getServiceHostAbout:", err);
        return res.redirect("/host/listings");
    }
};

// POST /setup/services/:id/host-experience or /host/service/:id/host-experience
export const postServiceHostAbout = async (req, res) => {
    try {
        const { id } = req.params;
        const service = await Service.findById(id);

        if (!service) {
            return res.status(404).json({ success: false, message: "Service not found" });
        }

        if (service.host.toString() !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: "Unauthorized" });
        }

        const years = parseInt(req.body.yearsOfExperience, 10);
        if (!isNaN(years) && years >= 0) {
            service.yearsOfExperience = years;
        }

        if (service.currentStep <= 1) {
            service.currentStep = 2;
        }

        await service.save();

        const nextUrl = `/setup/services/${service._id}/host-qualifications`;

        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                serviceId: service._id,
                yearsOfExperience: service.yearsOfExperience,
                nextUrl,
            });
        }

        return res.redirect(nextUrl);
    } catch (err) {
        console.error("Error in postServiceHostAbout:", err);
        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.status(500).json({ success: false, message: "Failed to update service" });
        }
        return res.redirect("/host/listings");
    }
};

// GET /setup/services/:id/host-qualifications or /host/service/:id/qualifications
export const getServiceHostQualifications = async (req, res) => {
    try {
        const { id } = req.params;
        const service = await Service.findById(id);

        if (!service) {
            return res.redirect("/host/add-service");
        }

        if (service.host.toString() !== req.user._id.toString()) {
            return res.redirect("/host/listings");
        }

        return res.render("host/serviceHostQualifications.ejs", {
            user: req.user,
            service,
            currentPage: "host-service",
        });
    } catch (err) {
        console.error("Error in getServiceHostQualifications:", err);
        return res.redirect("/host/listings");
    }
};

// POST /setup/services/:id/host-qualifications or /host/service/:id/qualifications
export const postServiceHostQualifications = async (req, res) => {
    try {
        const { id } = req.params;
        const service = await Service.findById(id);

        if (!service) {
            return res.status(404).json({ success: false, message: "Service not found" });
        }

        if (service.host.toString() !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: "Unauthorized" });
        }

        const { hostExperience, hostDegree, hostCareerHighlight } = req.body;
        if (hostExperience !== undefined) service.hostExperience = hostExperience.trim();
        if (hostDegree !== undefined) service.hostDegree = hostDegree.trim();
        if (hostCareerHighlight !== undefined) service.hostCareerHighlight = hostCareerHighlight.trim();

        if (service.currentStep <= 2) {
            service.currentStep = 3;
        }

        await service.save();

        const nextUrl = `/setup/services/${service._id}/online-profiles`;

        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                serviceId: service._id,
                service,
                nextUrl,
            });
        }

        return res.redirect(nextUrl);
    } catch (err) {
        console.error("Error in postServiceHostQualifications:", err);
        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.status(500).json({ success: false, message: "Failed to update service qualifications" });
        }
        return res.redirect("/host/listings");
    }
};

// GET /setup/services/:id/online-profiles
export const getServiceHostOnlineProfiles = async (req, res) => {
    try {
        const { id } = req.params;
        const service = await Service.findById(id);

        if (!service) {
            return res.redirect("/host/add-service");
        }

        if (service.host.toString() !== req.user._id.toString()) {
            return res.redirect("/host/listings");
        }

        return res.render("host/serviceHostOnlineProfiles.ejs", {
            user: req.user,
            service,
            currentPage: "host-service",
        });
    } catch (err) {
        console.error("Error in getServiceHostOnlineProfiles:", err);
        return res.redirect("/host/listings");
    }
};

// POST /setup/services/:id/online-profiles
export const postServiceHostOnlineProfiles = async (req, res) => {
    try {
        const { id } = req.params;
        const { platform, url, profiles } = req.body;

        const service = await Service.findById(id);
        if (!service) {
            return res.status(404).json({ success: false, message: "Service not found" });
        }

        if (service.host.toString() !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: "Unauthorized" });
        }

        if (Array.isArray(profiles)) {
            service.onlineProfiles = profiles.filter(p => p && p.url && p.url.trim());
        } else if (url && url.trim()) {
            service.onlineProfiles.push({
                platform: platform || "website",
                url: url.trim(),
            });
        }

        await service.save();

        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                onlineProfiles: service.onlineProfiles,
            });
        }

        return res.redirect(`/setup/services/${service._id}/online-profiles`);
    } catch (err) {
        console.error("Error in postServiceHostOnlineProfiles:", err);
        return res.status(500).json({ success: false, message: "Failed to update online profiles" });
    }
};

// DELETE /setup/services/:id/online-profiles/:profileIndex
export const deleteServiceHostOnlineProfile = async (req, res) => {
    try {
        const { id, profileIndex } = req.params;
        const index = parseInt(profileIndex, 10);

        const service = await Service.findById(id);
        if (!service) {
            return res.status(404).json({ success: false, message: "Service not found" });
        }

        if (service.host.toString() !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: "Unauthorized" });
        }

        if (!isNaN(index) && index >= 0 && index < service.onlineProfiles.length) {
            service.onlineProfiles.splice(index, 1);
            await service.save();
        }

        return res.json({
            success: true,
            onlineProfiles: service.onlineProfiles,
        });
    } catch (err) {
        console.error("Error in deleteServiceHostOnlineProfile:", err);
        return res.status(500).json({ success: false, message: "Failed to delete profile" });
    }
};

// POST /setup/services/:id/save-exit
export const postServiceSaveExit = async (req, res) => {
    try {
        const { id } = req.params;
        const service = await Service.findById(id);

        if (service && service.host.toString() === req.user._id.toString()) {
            const years = parseInt(req.body.yearsOfExperience, 10);
            if (!isNaN(years) && years >= 0) {
                service.yearsOfExperience = years;
            }
            if (req.body.hostExperience !== undefined) service.hostExperience = String(req.body.hostExperience).trim();
            if (req.body.hostDegree !== undefined) service.hostDegree = String(req.body.hostDegree).trim();
            if (req.body.hostCareerHighlight !== undefined) service.hostCareerHighlight = String(req.body.hostCareerHighlight).trim();
            if (Array.isArray(req.body.photos)) {
                service.photos = req.body.photos.filter(p => p && typeof p === "string" && p.trim().length > 0);
            }
            if (req.body.title !== undefined) service.title = String(req.body.title).trim();
            if (req.body.description !== undefined) service.description = String(req.body.description).trim();
            await service.save();
        }

        if (wantsJson(req)) {
            return res.json({ success: true, redirectUrl: "/host/listings" });
        }

        return res.redirect("/host/listings");
    } catch (err) {
        console.error("Error in postServiceSaveExit:", err);
        return res.redirect("/host/listings");
    }
};

// GET /setup/services/:id/business-type (Step 1 of 6 - Residential Address & Business Hosting)
export const getServiceHostBusinessType = async (req, res) => {
    try {
        const { id } = req.params;
        const service = await Service.findById(id);

        if (!service) {
            return res.redirect("/host/add-service");
        }

        if (service.host.toString() !== req.user._id.toString()) {
            return res.redirect("/host/listings");
        }

        return res.render("host/serviceHostBusinessType.ejs", {
            user: req.user,
            service,
            currentPage: "host-service",
            currentStepNumber: 1,
            totalSteps: 6,
        });
    } catch (err) {
        console.error("Error in getServiceHostBusinessType:", err);
        return res.redirect("/host/listings");
    }
};

// POST /setup/services/:id/business-type (Save Residential Address & Business Hosting)
export const postServiceHostBusinessType = async (req, res) => {
    try {
        const { id } = req.params;
        const service = await Service.findById(id);

        if (!service) {
            return res.status(404).json({ success: false, message: "Service not found" });
        }

        if (service.host.toString() !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: "Unauthorized" });
        }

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

        service.hostResidentialAddress = {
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
            service.isBusinessHosting = (isBusinessHosting === true || isBusinessHosting === "true" || isBusinessHosting === "yes");
        }

        if (service.currentStep <= 3) {
            service.currentStep = 4;
        }

        await service.save();

        const nextUrl = `/setup/services/${service._id}/location`;

        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                serviceId: service._id,
                service,
                nextUrl,
            });
        }

        return res.redirect(nextUrl);
    } catch (err) {
        console.error("Error in postServiceHostBusinessType:", err);
        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.status(500).json({ success: false, message: "Failed to update business type" });
        }
        return res.redirect("/host/listings");
    }
};

// GET /setup/services/:id/location (Step 2 of 6 - Where do you provide your service?)
export const getServiceHostLocation = async (req, res) => {
    try {
        const { id } = req.params;
        const service = await Service.findById(id);

        if (!service) {
            return res.redirect("/host/add-service");
        }

        if (service.host.toString() !== req.user._id.toString()) {
            return res.redirect("/host/listings");
        }

        return res.render("host/serviceHostLocation.ejs", {
            user: req.user,
            service,
            currentPage: "host-service",
            currentStepNumber: 2,
            totalSteps: 6,
        });
    } catch (err) {
        console.error("Error in getServiceHostLocation:", err);
        return res.redirect("/host/listings");
    }
};

// POST /setup/services/:id/location (Save provision type, service area, and meeting place)
export const postServiceHostLocation = async (req, res) => {
    try {
        const { id } = req.params;
        const service = await Service.findById(id);

        if (!service) {
            return res.status(404).json({ success: false, message: "Service not found" });
        }

        if (service.host.toString() !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: "Unauthorized" });
        }

        const {
            travelToGuests,
            guestsComeToYou,
            startingLocation,
            maxDriveTimeMinutes,
            meetingAddress,
        } = req.body;

        if (travelToGuests !== undefined) {
            service.serviceProvisionType.travelToGuests = Boolean(travelToGuests);
        }
        if (guestsComeToYou !== undefined) {
            service.serviceProvisionType.guestsComeToYou = Boolean(guestsComeToYou);
        }

        if (startingLocation !== undefined) {
            service.serviceArea.startingLocation = startingLocation.trim();
        }
        if (maxDriveTimeMinutes !== undefined) {
            const mins = parseInt(maxDriveTimeMinutes, 10);
            if (!isNaN(mins)) service.serviceArea.maxDriveTimeMinutes = mins;
        }

        if (meetingAddress !== undefined) {
            service.meetingPlace.address = meetingAddress.trim();
        }

        const fullAddr = meetingAddress || startingLocation || "";
        if (fullAddr) {
            service.location.address = fullAddr;
            const parts = fullAddr.split(",").map(p => p.trim());
            if (parts.length >= 2) {
                service.location.city = parts[0];
            }
        }

        if (service.currentStep <= 4) {
            service.currentStep = 5;
        }

        await service.save();

        const nextUrl = `/setup/services/${service._id}/photos`;

        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.json({
                success: true,
                serviceId: service._id,
                service,
                nextUrl,
            });
        }

        return res.redirect(nextUrl);
    } catch (err) {
        console.error("Error in postServiceHostLocation:", err);
        if (req.xhr || req.headers.accept?.includes("json") || req.is("json")) {
            return res.status(500).json({ success: false, message: "Failed to update location" });
        }
        return res.redirect("/host/listings");
    }
};

// ── Step 3: Photos ──────────────────────────────────────────────────────────────
export const getServicePhotos = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, false);
        if (!service) return;

        return res.render("host/experiencePhotos.ejs", {
            currentPage: "host-service",
            user: req.user,
            experience: service,
            service,
            isService: true,
            currentStepNumber: 3,
            totalSteps: 6,
        });
    } catch (err) {
        console.error("Error in getServicePhotos:", err);
        return res.redirect("/host/listings");
    }
};

export const postServicePhotos = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, wantsJson(req));
        if (!service) return;

        let { photos } = req.body;
        if (typeof photos === "string") {
            try { photos = JSON.parse(photos); } catch { photos = photos ? [photos] : []; }
        }
        if (Array.isArray(photos)) {
            service.photos = photos.filter(p => p && typeof p === "string" && p.trim().length > 0);
        }

        if (service.currentStep < 4) service.currentStep = 4;
        await service.save();

        return sendStepResponse(req, res, `/setup/services/${service._id}/agenda`, { serviceId: service._id, service });
    } catch (err) {
        console.error("Error in postServicePhotos:", err);
        return res.status(500).json({ success: false, message: "Failed to save photos" });
    }
};

export const uploadServicePhotos = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, true);
        if (!service) return;

        const newPhotoUrls = [];
        if (req.files && Array.isArray(req.files) && req.files.length > 0) {
            for (const file of req.files) {
                if (file.path && file.path.startsWith("http")) {
                    newPhotoUrls.push(file.path);
                } else if (file.filename) {
                    newPhotoUrls.push(`/images/services/uploads/${file.filename}`);
                }
            }
        } else if (req.file) {
            if (req.file.path && req.file.path.startsWith("http")) {
                newPhotoUrls.push(req.file.path);
            } else if (req.file.filename) {
                newPhotoUrls.push(`/images/services/uploads/${req.file.filename}`);
            }
        }

        if (req.body.photoUrls) {
            let directUrls = req.body.photoUrls;
            if (typeof directUrls === "string") {
                try { directUrls = JSON.parse(directUrls); } catch { directUrls = [directUrls]; }
            }
            if (Array.isArray(directUrls)) {
                for (const u of directUrls) {
                    if (u && typeof u === "string" && u.trim().length > 0) newPhotoUrls.push(u.trim());
                }
            }
        }

        if (newPhotoUrls.length > 0) {
            service.photos.push(...newPhotoUrls);
            await service.save();
        }

        return res.json({ success: true, photos: service.photos, addedUrls: newPhotoUrls });
    } catch (err) {
        console.error("Error in uploadServicePhotos:", err);
        return res.status(500).json({ success: false, message: "Failed to upload photos" });
    }
};

export const deleteServicePhoto = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, true);
        if (!service) return;

        const index = parseInt(req.params.photoIndex, 10);
        if (!isNaN(index) && index >= 0 && index < service.photos.length) {
            service.photos.splice(index, 1);
            await service.save();
        }

        return res.json({ success: true, photos: service.photos });
    } catch (err) {
        console.error("Error in deleteServicePhoto:", err);
        return res.status(500).json({ success: false, message: "Failed to delete photo" });
    }
};

// ── Step 4: Service Offerings (reusing Agenda Builder UI, isolated in service.offerings) ──
export const getServiceAgenda = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, false);
        if (!service) return;

        return res.render("host/experienceAgenda.ejs", {
            currentPage: "host-service",
            user: req.user,
            experience: service,
            service,
            isService: true,
            currentStepNumber: 4,
            totalSteps: 6,
        });
    } catch (err) {
        console.error("Error in getServiceAgenda:", err);
        return res.redirect("/host/listings");
    }
};

export const postServiceAgenda = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, wantsJson(req));
        if (!service) return;

        let items = req.body.offerings ?? req.body.itinerary;
        if (typeof items === "string") {
            try { items = JSON.parse(items); } catch { items = []; }
        }
        if (Array.isArray(items)) {
            service.offerings = items.filter(item => item && item.title && item.title.trim().length > 0);
        }

        if (service.currentStep < 4) service.currentStep = 4;
        await service.save();

        return sendStepResponse(req, res, `/setup/services/${service._id}/guest_count`, { serviceId: service._id, service });
    } catch (err) {
        console.error("Error in postServiceAgenda:", err);
        return res.status(500).json({ success: false, message: "Failed to save service offerings" });
    }
};

export const postServiceAddActivity = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, true);
        if (!service) return;

        const { title, description, duration, photo } = req.body;
        const newOffering = {
            title: title ? title.trim() : "Service offering",
            description: description ? description.trim() : "",
            duration: duration ? String(duration).trim() : "60 mins",
            photo: photo ? photo.trim() : (service.photos?.[0] || ""),
        };

        service.offerings.push(newOffering);
        await service.save();

        return res.json({ success: true, itinerary: service.offerings, activity: newOffering });
    } catch (err) {
        console.error("Error in postServiceAddActivity:", err);
        return res.status(500).json({ success: false, message: "Failed to add offering" });
    }
};

export const deleteServiceActivity = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, true);
        if (!service) return;

        const index = parseInt(req.params.activityIndex, 10);
        if (!isNaN(index) && index >= 0 && index < service.offerings.length) {
            service.offerings.splice(index, 1);
            await service.save();
        }

        return res.json({ success: true, itinerary: service.offerings });
    } catch (err) {
        console.error("Error in deleteServiceActivity:", err);
        return res.status(500).json({ success: false, message: "Failed to delete offering" });
    }
};

// ── Step 4 (Pricing & Details): Guest Count, Price, What's Included, Discounts ──
export const getServiceGuestCount = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, false);
        if (!service) return;

        return res.render("host/experienceGuestCount.ejs", {
            currentPage: "host-service",
            user: req.user,
            experience: service,
            service,
            isService: true,
        });
    } catch (err) {
        console.error("Error in getServiceGuestCount:", err);
        return res.redirect("/host/listings");
    }
};

export const postServiceGuestCount = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, wantsJson(req));
        if (!service) return;

        const count = Math.max(1, Math.min(50, parseInt(req.body.maxGroupSize, 10) || 5));
        service.maxGroupSize = count;
        await service.save();

        return sendStepResponse(req, res, `/setup/services/${service._id}/price`, {
            serviceId: service._id,
            maxGroupSize: count,
        });
    } catch (err) {
        console.error("Error in postServiceGuestCount:", err);
        return res.status(500).json({ success: false, message: "Failed to save guest count" });
    }
};

export const getServicePrice = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, false);
        if (!service) return;

        return res.render("host/experiencePrice.ejs", {
            currentPage: "host-service",
            user: req.user,
            experience: service,
            service,
            isService: true,
        });
    } catch (err) {
        console.error("Error in getServicePrice:", err);
        return res.redirect("/host/listings");
    }
};

export const postServicePrice = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, wantsJson(req));
        if (!service) return;

        const price = Math.max(0, parseInt(String(req.body.pricePerGuest).replace(/[^\d]/g, ""), 10) || 0);
        const groupMin = Math.max(0, parseInt(String(req.body.privateGroupMinimum).replace(/[^\d]/g, ""), 10) || 0);

        service.pricePerGuest = price;
        service.price = price;
        service.privateGroupMinimum = groupMin;
        await service.save();

        return sendStepResponse(req, res, `/setup/services/${service._id}/whats_included`, {
            serviceId: service._id,
            pricePerGuest: price,
            privateGroupMinimum: groupMin,
        });
    } catch (err) {
        console.error("Error in postServicePrice:", err);
        return res.status(500).json({ success: false, message: "Failed to save pricing" });
    }
};

export const getServiceWhatsIncluded = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, false);
        if (!service) return;

        return res.render("host/experienceWhatsIncluded.ejs", {
            currentPage: "host-service",
            user: req.user,
            experience: service,
            service,
            isService: true,
        });
    } catch (err) {
        console.error("Error in getServiceWhatsIncluded:", err);
        return res.redirect("/host/listings");
    }
};

export const postServiceWhatsIncluded = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, wantsJson(req));
        if (!service) return;

        let { itemsProvided } = req.body;
        if (typeof itemsProvided === "string") {
            try { itemsProvided = JSON.parse(itemsProvided); } catch { itemsProvided = itemsProvided.split(",").map(s => s.trim()).filter(Boolean); }
        }
        service.itemsProvided = Array.isArray(itemsProvided) ? itemsProvided : [];
        await service.save();

        return sendStepResponse(req, res, `/setup/services/${service._id}/discounts`, {
            serviceId: service._id,
            itemsProvided: service.itemsProvided,
        });
    } catch (err) {
        console.error("Error in postServiceWhatsIncluded:", err);
        return res.status(500).json({ success: false, message: "Failed to save included items" });
    }
};

export const getServiceDiscounts = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, false);
        if (!service) return;

        return res.render("host/experienceDiscounts.ejs", {
            currentPage: "host-service",
            user: req.user,
            experience: service,
            service,
            isService: true,
        });
    } catch (err) {
        console.error("Error in getServiceDiscounts:", err);
        return res.redirect("/host/listings");
    }
};

export const postServiceDiscounts = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, wantsJson(req));
        if (!service) return;

        const {
            limitedTimeEnabled,
            limitedTimePercentage,
            earlyBirdEnabled,
            earlyBirdPercentage,
            largeGroupEnabled,
            largeGroupMinGuests,
            largeGroupPercentage,
        } = req.body;

        service.discounts = {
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
        if (service.currentStep < 5) service.currentStep = 5;
        await service.save();

        return sendStepResponse(req, res, `/setup/services/${service._id}/legal_questions`, {
            serviceId: service._id,
            discounts: service.discounts,
        });
    } catch (err) {
        console.error("Error in postServiceDiscounts:", err);
        return res.status(500).json({ success: false, message: "Failed to save discounts" });
    }
};

// ── Step 5: Service Requirements & Legal Compliance ──
export const getServiceLegalQuestions = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, false);
        if (!service) return;

        return res.render("host/experienceLegalQuestions.ejs", {
            currentPage: "host-service",
            user: req.user,
            experience: service,
            service,
            isService: true,
        });
    } catch (err) {
        console.error("Error in getServiceLegalQuestions:", err);
        return res.redirect("/host/listings");
    }
};

export const postServiceLegalQuestions = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, wantsJson(req));
        if (!service) return;

        let { operatesVehicle, vehicleTypes, thirdPartyTransport } = req.body;
        if (typeof vehicleTypes === "string") {
            try { vehicleTypes = JSON.parse(vehicleTypes); } catch { vehicleTypes = vehicleTypes.split(",").map(s => s.trim()).filter(Boolean); }
        }
        if (!Array.isArray(vehicleTypes)) vehicleTypes = [];

        service.legalQuestions = {
            hasLicenseOrPermit: operatesVehicle || "",
            certificationTypes: operatesVehicle === "yes" ? vehicleTypes : [],
            bringsEquipmentOrConsumables: thirdPartyTransport || "",
            agreedToTerms: true,
        };
        if (service.currentStep < 6) service.currentStep = 6;
        await service.save();

        return sendStepResponse(req, res, `/setup/services/${service._id}/description`, {
            serviceId: service._id,
            legalQuestions: service.legalQuestions,
        });
    } catch (err) {
        console.error("Error in postServiceLegalQuestions:", err);
        return res.status(500).json({ success: false, message: "Failed to save service requirements" });
    }
};

// ── Step 6: Title, Description, Review, Publish & Celebration ──
export const getServiceDescriptionIntro = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, false);
        if (!service) return;

        return res.render("host/experienceDescriptionIntro.ejs", {
            currentPage: "host-service",
            user: req.user,
            experience: service,
            service,
            isService: true,
        });
    } catch (err) {
        console.error("Error in getServiceDescriptionIntro:", err);
        return res.redirect("/host/listings");
    }
};

export const postServiceDescriptionIntro = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, wantsJson(req));
        if (!service) return;

        service.currentStep = 6;
        await service.save();

        return sendStepResponse(req, res, `/setup/services/${service._id}/description_suggestions`, { serviceId: service._id });
    } catch (err) {
        console.error("Error in postServiceDescriptionIntro:", err);
        return res.status(500).json({ success: false, message: "Failed to proceed" });
    }
};

export const getServiceDescriptionSuggestions = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, false);
        if (!service) return;

        return res.render("host/experienceDescriptionSuggestions.ejs", {
            currentPage: "host-service",
            user: req.user,
            experience: service,
            service,
            isService: true,
        });
    } catch (err) {
        console.error("Error in getServiceDescriptionSuggestions:", err);
        return res.redirect("/host/listings");
    }
};

export const postServiceDescriptionSuggestions = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, wantsJson(req));
        if (!service) return;

        const { title, description } = req.body;
        if (title && typeof title === "string") service.title = title.trim();
        if (description && typeof description === "string") service.description = description.trim();
        service.currentStep = 6;
        await service.save();

        return sendStepResponse(req, res, `/setup/services/${service._id}/review`, { serviceId: service._id });
    } catch (err) {
        console.error("Error in postServiceDescriptionSuggestions:", err);
        return res.status(500).json({ success: false, message: "Failed to save title and description" });
    }
};

export const getServiceReview = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, false);
        if (!service) return;

        return res.render("host/experienceReview.ejs", {
            currentPage: "host-service",
            user: req.user,
            experience: service,
            service,
            isService: true,
        });
    } catch (err) {
        console.error("Error in getServiceReview:", err);
        return res.redirect("/host/listings");
    }
};

export const postServicePublish = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, wantsJson(req));
        if (!service) return;

        service.status = LISTING_STATUS.PENDING;
        service.submittedAt = new Date();
        service.currentStep = 6;
        await service.save();
        await recordHostSubmissionHistory(service, "service", req.user);

        return sendStepResponse(req, res, `/setup/services/${service._id}/celebration`, {
            message: "Service submitted for review successfully!",
            serviceId: service._id,
        });
    } catch (err) {
        console.error("Error in postServicePublish:", err);
        return res.status(500).json({ success: false, message: "Failed to publish service" });
    }
};

export const getServiceCelebration = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, false);
        if (!service) return;

        return res.render("host/experienceCelebration.ejs", {
            currentPage: "host-service",
            user: req.user,
            experience: service,
            service,
            isService: true,
        });
    } catch (err) {
        console.error("Error in getServiceCelebration:", err);
        return res.redirect("/host/listings");
    }
};

// ── Service Listing Editor (/setup/services/:id/details) ──
export const getServiceDetails = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, false);
        if (!service) return;

        const activeSection = req.params.section || "media";
        const categoryFallbacks = SERVICE_FALLBACK_PHOTOS[service.category] || SERVICE_FALLBACK_PHOTOS["Chef"];
        const photosList = (service.photos && service.photos.length > 0) ? service.photos : categoryFallbacks;

        return res.render("host/experienceDetails.ejs", {
            currentPage: "host-listings",
            user: req.user,
            experience: service,
            service,
            isService: true,
            photosList,
            activeSection,
        });
    } catch (err) {
        console.error("Error in getServiceDetails:", err);
        return res.redirect("/host/listings");
    }
};

export const postServiceDetailsUpdate = async (req, res) => {
    try {
        const service = await findOwnedService(req, res, true);
        if (!service) return;

        const prevStatus = normalizeListingStatus(service.status);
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
        if (title !== undefined && String(title).trim() !== String(service.title || "")) {
            service.title = String(title).trim();
            significantChange = true;
        }
        if (description !== undefined && String(description).trim() !== String(service.description || "")) {
            service.description = String(description).trim();
            significantChange = true;
        }
        if (price !== undefined) {
            const parsedPrice = Number(price) || 0;
            if (parsedPrice !== Number(service.price)) significantChange = true;
            service.price = parsedPrice;
            service.pricePerGuest = parsedPrice;
        }
        if (privateGroupMinimum !== undefined) service.privateGroupMinimum = Number(privateGroupMinimum) || 0;
        if (maxGroupSize !== undefined) service.maxGroupSize = Number(maxGroupSize) || 5;

        if (photos !== undefined) {
            let photoArray = photos;
            if (typeof photos === "string") {
                try { photoArray = JSON.parse(photos); } catch { photoArray = [photos]; }
            }
            if (Array.isArray(photoArray)) {
                service.photos = photoArray.filter(p => p && typeof p === "string" && p.trim().length > 0);
                significantChange = true;
            }
        }

        if (itemsProvided !== undefined) {
            let items = itemsProvided;
            if (typeof itemsProvided === "string") {
                try { items = JSON.parse(itemsProvided); } catch { items = itemsProvided.split(",").map(s => s.trim()); }
            }
            if (Array.isArray(items)) service.itemsProvided = items;
        }

        if (itinerary !== undefined) {
            let itin = itinerary;
            if (typeof itinerary === "string") {
                try { itin = JSON.parse(itinerary); } catch { itin = []; }
            }
            if (Array.isArray(itin)) service.offerings = itin;
        }

        // Security: Hosts cannot self-approve or directly modify status
        await service.save();
        if (significantChange) {
            await handleSignificantListingEdit(service, "service", req.user, prevStatus);
        }

        return sendStepResponse(req, res, `/setup/services/${service._id}/details`, {
            message: "Service updated successfully",
            service,
        });
    } catch (err) {
        console.error("Error in postServiceDetailsUpdate:", err);
        return res.status(500).json({ success: false, message: "Failed to update service details" });
    }
};
