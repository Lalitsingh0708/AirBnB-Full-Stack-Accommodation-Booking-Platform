export const LISTING_STATUS = Object.freeze({
    DRAFT: "DRAFT",
    PENDING: "PENDING",
    UNDER_REVIEW: "UNDER_REVIEW",
    CHANGES_REQUIRED: "CHANGES_REQUIRED",
    APPROVED: "APPROVED",
    REJECTED: "REJECTED",
    PUBLISHED: "PUBLISHED",
    SUSPENDED: "SUSPENDED",
});

export const ALL_CANONICAL_STATUSES = Object.freeze(Object.values(LISTING_STATUS));

export const LEGACY_AND_CANONICAL_STATUSES = Object.freeze([
    ...ALL_CANONICAL_STATUSES,
    "draft",
    "pending",
    "under_review",
    "changes_required",
    "approved",
    "rejected",
    "published",
    "suspended",
    "paused",
]);

export const PENDING_QUEUE_STATUSES = Object.freeze([
    LISTING_STATUS.PENDING,
    LISTING_STATUS.UNDER_REVIEW,
]);

export const PUBLIC_VISIBLE_STATUSES = Object.freeze([
    LISTING_STATUS.PUBLISHED,
]);

export function normalizeListingStatus(rawStatus) {
    if (!rawStatus) return LISTING_STATUS.DRAFT;
    const upper = String(rawStatus).trim().toUpperCase();
    if (upper === "PAUSED") return LISTING_STATUS.SUSPENDED;
    if (ALL_CANONICAL_STATUSES.includes(upper)) return upper;
    return LISTING_STATUS.DRAFT;
}

/**
 * Backend-enforced status transition matrix partitioned by actor role.
 */
const ADMIN_TRANSITIONS = Object.freeze({
    [LISTING_STATUS.DRAFT]: [LISTING_STATUS.UNDER_REVIEW, LISTING_STATUS.SUSPENDED],
    [LISTING_STATUS.PENDING]: [
        LISTING_STATUS.UNDER_REVIEW,
        LISTING_STATUS.APPROVED,
        LISTING_STATUS.REJECTED,
        LISTING_STATUS.CHANGES_REQUIRED,
        LISTING_STATUS.SUSPENDED,
    ],
    [LISTING_STATUS.UNDER_REVIEW]: [
        LISTING_STATUS.APPROVED,
        LISTING_STATUS.REJECTED,
        LISTING_STATUS.CHANGES_REQUIRED,
        LISTING_STATUS.SUSPENDED,
    ],
    [LISTING_STATUS.CHANGES_REQUIRED]: [
        LISTING_STATUS.UNDER_REVIEW,
        LISTING_STATUS.APPROVED,
        LISTING_STATUS.REJECTED,
        LISTING_STATUS.SUSPENDED,
    ],
    [LISTING_STATUS.APPROVED]: [
        LISTING_STATUS.SUSPENDED,
        LISTING_STATUS.CHANGES_REQUIRED,
        LISTING_STATUS.REJECTED,
    ],
    [LISTING_STATUS.REJECTED]: [
        LISTING_STATUS.UNDER_REVIEW,
        LISTING_STATUS.APPROVED,
        LISTING_STATUS.SUSPENDED,
    ],
    [LISTING_STATUS.PUBLISHED]: [
        LISTING_STATUS.SUSPENDED,
        LISTING_STATUS.CHANGES_REQUIRED,
    ],
    [LISTING_STATUS.SUSPENDED]: [
        LISTING_STATUS.APPROVED,
        LISTING_STATUS.PUBLISHED,
        LISTING_STATUS.UNDER_REVIEW,
        LISTING_STATUS.REJECTED,
    ],
});

const HOST_TRANSITIONS = Object.freeze({
    [LISTING_STATUS.DRAFT]: [LISTING_STATUS.PENDING],
    [LISTING_STATUS.CHANGES_REQUIRED]: [LISTING_STATUS.PENDING],
    [LISTING_STATUS.REJECTED]: [LISTING_STATUS.PENDING],
    [LISTING_STATUS.APPROVED]: [LISTING_STATUS.PUBLISHED],
    // Significant edits on approved/published listings trigger re-review
    [LISTING_STATUS.PUBLISHED]: [LISTING_STATUS.PENDING],
});

export function canTransitionStatus(currentRaw, nextRaw, actorRole = "host") {
    const current = normalizeListingStatus(currentRaw);
    const next = normalizeListingStatus(nextRaw);

    if (current === next) {
        return { allowed: true, from: current, to: next };
    }

    const matrix = actorRole === "admin" ? ADMIN_TRANSITIONS : HOST_TRANSITIONS;
    const allowedTargets = matrix[current] || [];
    if (!allowedTargets.includes(next)) {
        return {
            allowed: false,
            from: current,
            to: next,
            reason: `Transition from ${current} to ${next} is not permitted for role '${actorRole}'.`,
        };
    }

    return { allowed: true, from: current, to: next };
}
