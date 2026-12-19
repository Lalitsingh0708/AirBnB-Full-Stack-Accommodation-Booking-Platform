function initializeHomeHero() {
    const hero = document.querySelector(".home-photo-hero");
    const searchSlot = document.getElementById("home-search-slot");
    const searchRow = document.getElementById("header-search-bar-row");

    if (!hero || !searchSlot || !searchRow) return;

    searchSlot.appendChild(searchRow);
    searchRow.classList.add("home-page-search-row");
    if (typeof handleHeaderScroll === "function") handleHeaderScroll();

    const compactTrigger = document.getElementById("compact-search-trigger");
    if (compactTrigger) {
        compactTrigger.addEventListener("click", () => {
            const header = document.getElementById("staynest-header");
            if (header && header.classList.contains("header--scrolled")) {
                window.setTimeout(() => {
                    searchRow.scrollIntoView({ behavior: "smooth", block: "center" });
                }, 100);
            }
        });
    }

    const slides = [...hero.querySelectorAll(".home-photo-slide")];
    if (slides.length < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let activeIndex = slides.findIndex((slide) => slide.classList.contains("is-active"));
    if (activeIndex < 0) activeIndex = 0;

    window.setInterval(() => {
        slides[activeIndex].classList.remove("is-active");
        activeIndex = (activeIndex + 1) % slides.length;
        slides[activeIndex].classList.add("is-active");
    }, 4500);
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeHomeHero, { once: true });
} else {
    initializeHomeHero();
}
