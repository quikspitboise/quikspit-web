'use client';

import { CldImage } from 'next-cloudinary';
import { CLOUDINARY_ASSETS } from '@/lib/cloudinary-assets';

/**
 * Client component for rendering the owner image.
 * Separated to allow the About page to remain a server component for metadata.
 */
export function OwnerImage({ alt }: { alt: string }) {
    return (
        <CldImage
            src={CLOUDINARY_ASSETS.static.owner}
            alt={alt}
            fill
            className="object-cover"
            sizes="(min-width: 1024px) 448px, 100vw"
        />
    );
}
