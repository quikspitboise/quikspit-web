/**
 * Cloudinary Assets Configuration
 * 
 * These are the public IDs for assets stored in Cloudinary.
 * After running the migration script, these should match your
 * actual Cloudinary asset paths.
 * 
 * Folder structure:
 * - quikspit/gallery/ - Gallery images (before/after comparisons)
 * - quikspit/static/  - Static assets (hero fallback, owner photo)
 * - quikspit/videos/  - Video content
 * - quikspit/uploads/ - User-uploaded content
 * 
 * NOTE: This file is intentionally NOT a client component so it can be
 * imported by both server and client components.
 */
export const CLOUDINARY_ASSETS = {
    // Static assets
    static: {
        heroFallback: 'quikspit/static/hero-fallback',
        owner: 'quikspit/static/owner',
    },
    // Videos
    videos: {
        hero: 'copy_84B200F5-6F45-4C16-B685-5944D3E2B2CC_fgxfbu',
    },
} as const;
