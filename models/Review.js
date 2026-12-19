import mongoose from "mongoose";

const reviewSchema = new mongoose.Schema(
    {
        propertyId: {
            type: String,
            required: true,
            index: true,
        },
        listingType: {
            type: String,
            enum: ["property", "experience", "service"],
            default: "property",
            index: true,
        },
        guestId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        guestName: {
            type: String,
            required: true,
        },
        guestAvatar: {
            type: String,
            default: "",
        },
        guestTenure: {
            type: String,
            default: "Guest on StayNest",
        },
        rating: {
            type: Number,
            required: true,
            min: 1,
            max: 5,
            default: 5,
        },
        cleanliness: {
            type: Number,
            min: 1,
            max: 5,
            default: 5,
        },
        accuracy: {
            type: Number,
            min: 1,
            max: 5,
            default: 5,
        },
        checkIn: {
            type: Number,
            min: 1,
            max: 5,
            default: 5,
        },
        communication: {
            type: Number,
            min: 1,
            max: 5,
            default: 5,
        },
        location: {
            type: Number,
            min: 1,
            max: 5,
            default: 5,
        },
        value: {
            type: Number,
            min: 1,
            max: 5,
            default: 5,
        },
        comment: {
            type: String,
            required: true,
        },
        tag: {
            type: String,
            default: "Hospitality",
        },
        isVerifiedStay: {
            type: Boolean,
            default: true,
        },
        createdAt: {
            type: Date,
            default: Date.now,
        },
    },
    { timestamps: true }
);

const ReviewModel = mongoose.models.Review || mongoose.model("Review", reviewSchema);

export class ReviewStore {
    /**
     * Fetches only real reviews written by registered Users who still exist in MongoDB.
     */
    static async getReviewsByPropertyId(propertyIdOrIds) {
        if (mongoose.connection.readyState !== 1) return [];
        const keys = (Array.isArray(propertyIdOrIds) ? propertyIdOrIds : [propertyIdOrIds])
            .map((k) => String(k || "").trim())
            .filter(Boolean);
        if (keys.length === 0) return [];

        try {
            const dbReviews = await ReviewModel.find({
                propertyId: { $in: keys },
                guestId: { $ne: null },
            })
                .populate("guestId", "_id name profilePhoto")
                .sort({ createdAt: -1 })
                .lean();

            // Strictly exclude any review whose author no longer exists in User collection
            return dbReviews
                .filter((r) => r.guestId && r.guestId._id)
                .map((r) => ({
                    ...r,
                    guestId: String(r.guestId._id),
                    guestName: r.guestId.name || r.guestName,
                    guestAvatar: r.guestId.profilePhoto || r.guestAvatar || "",
                }));
        } catch (e) {
            console.error("Error fetching real property reviews:", e.message);
            return [];
        }
    }

    /**
     * Computes real per-property review count & average rating for card grids and checkout.
     */
    static async getStatsForProperties(propertyIdOrIds = []) {
        const stats = new Map();
        if (mongoose.connection.readyState !== 1) return stats;
        const keys = [...new Set((propertyIdOrIds || []).map((k) => String(k || "").trim()).filter(Boolean))];
        if (keys.length === 0) return stats;

        try {
            const docs = await ReviewModel.find({
                propertyId: { $in: keys },
                guestId: { $ne: null },
            })
                .populate("guestId", "_id")
                .select("propertyId guestId rating")
                .lean();

            const acc = new Map();
            for (const d of docs) {
                if (!d.guestId || !d.guestId._id) continue;
                const k = String(d.propertyId);
                const cur = acc.get(k) || { sum: 0, count: 0 };
                cur.sum += Number(d.rating) || 5;
                cur.count += 1;
                acc.set(k, cur);
            }

            for (const [k, v] of acc.entries()) {
                stats.set(k, {
                    reviewCount: v.count,
                    avgRating: Number((v.sum / v.count).toFixed(2)),
                });
            }
        } catch (e) {
            console.error("Error computing property review stats:", e.message);
        }
        return stats;
    }

    static calculateCategoryScores(reviews) {
        if (!reviews || reviews.length === 0) {
            return {
                cleanliness: 0,
                accuracy: 0,
                checkIn: 0,
                communication: 0,
                location: 0,
                value: 0,
                overall: 0,
            };
        }

        let cSum = 0, aSum = 0, chSum = 0, comSum = 0, locSum = 0, valSum = 0, totalRating = 0;
        reviews.forEach((r) => {
            const rOverall = Number(r.rating) || 5;
            totalRating += rOverall;
            cSum += Number(r.cleanliness) || rOverall;
            aSum += Number(r.accuracy) || rOverall;
            chSum += Number(r.checkIn) || rOverall;
            comSum += Number(r.communication) || rOverall;
            locSum += Number(r.location) || rOverall;
            valSum += Number(r.value) || rOverall;
        });

        const count = reviews.length;
        return {
            cleanliness: Number((cSum / count).toFixed(1)),
            accuracy: Number((aSum / count).toFixed(1)),
            checkIn: Number((chSum / count).toFixed(1)),
            communication: Number((comSum / count).toFixed(1)),
            location: Number((locSum / count).toFixed(1)),
            value: Number((valSum / count).toFixed(1)),
            overall: Number((totalRating / count).toFixed(2)),
        };
    }

    static async deleteReview(reviewId, userId) {
        if (!mongoose.Types.ObjectId.isValid(reviewId)) return false;
        try {
            await ReviewModel.deleteOne({
                _id: reviewId,
                ...(userId ? { guestId: userId } : {}),
            });
            return true;
        } catch (e) {
            console.error("Error deleting review from Mongo:", e.message);
            return false;
        }
    }

    static async addReview(reviewData) {
        if (!reviewData?.guestId || !mongoose.Types.ObjectId.isValid(reviewData.guestId)) {
            throw new Error("Only registered logged-in users can post reviews.");
        }
        const cleanliness = Number(reviewData.cleanliness) || Number(reviewData.rating) || 5;
        const accuracy = Number(reviewData.accuracy) || Number(reviewData.rating) || 5;
        const checkIn = Number(reviewData.checkIn) || Number(reviewData.rating) || 5;
        const communication = Number(reviewData.communication) || Number(reviewData.rating) || 5;
        const location = Number(reviewData.location) || Number(reviewData.rating) || 5;
        const value = Number(reviewData.value) || Number(reviewData.rating) || 5;
        const rating = Number(reviewData.rating) || Number(((cleanliness + accuracy + checkIn + communication + location + value) / 6).toFixed(1)) || 5;

        const dbRev = new ReviewModel({
            propertyId: String(reviewData.propertyId),
            listingType: ["property", "experience", "service"].includes(reviewData.listingType)
                ? reviewData.listingType
                : "property",
            guestId: reviewData.guestId,
            guestName: reviewData.guestName || "StayNest Guest",
            guestAvatar: reviewData.guestAvatar || "",
            guestTenure: reviewData.guestTenure || "Guest on StayNest",
            isVerifiedStay: reviewData.isVerifiedStay !== undefined ? Boolean(reviewData.isVerifiedStay) : true,
            rating,
            cleanliness,
            accuracy,
            checkIn,
            communication,
            location,
            value,
            comment: reviewData.comment || "",
            tag: reviewData.tag || "Hospitality",
            createdAt: new Date(),
        });
        await dbRev.save();
        return dbRev.toObject();
    }
}

export default ReviewModel;
