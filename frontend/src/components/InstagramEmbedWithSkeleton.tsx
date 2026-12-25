"use client";

import { SocialEmbedCard } from "./social-embed-card";
import { useProviderEmbed } from "./use-provider-embed";

declare global {
  interface Window {
    instgrm?: {
      Embeds: { process: () => void };
    };
  }
}

function processInstagramEmbeds() {
  const processEmbeds = window.instgrm?.Embeds.process;
  if (typeof processEmbeds !== 'function') throw new Error('Instagram embed API unavailable.');
  processEmbeds();
}

/**
 * Loads the Instagram embed script only once the card is close to the
 * viewport, so the third-party JS and iframe stay off the critical path.
 */
export default function InstagramEmbedWithSkeleton() {
  const { embedRef, inView, scriptState } = useProviderEmbed('instagram', processInstagramEmbeds);

  return (
    <SocialEmbedCard
      platform="instagram"
      handle="@quikspitboise"
      loading={!inView || scriptState === 'loading'}
    >
      <div ref={embedRef} className="w-full">
        {/* Instagram only processes blockquotes that already exist, so this renders before the script runs. */}
        {inView && scriptState !== 'error' && (
          // Instagram swaps the blockquote for an iframe, so React needs a parent it can still remove.
          <div>
            <blockquote
              className="instagram-media"
              data-instgrm-permalink="https://www.instagram.com/quikspitboise/?utm_source=ig_embed&amp;utm_campaign=loading"
              data-instgrm-version="14"
              style={{ background: "#FFF", border: 0, borderRadius: "8px", boxShadow: "0 0 1px 0 rgba(0,0,0,0.5),0 1px 10px 0 rgba(0,0,0,0.15)", margin: "0 auto", maxWidth: "100%", minWidth: 0, padding: 0, width: "100%" }}
            />
          </div>
        )}
        {inView && scriptState === 'error' && (
          <div className="flex min-h-[360px] flex-col items-center justify-center gap-3 px-6 text-center" role="status">
            <p className="text-sm text-neutral-300">Instagram is unavailable right now.</p>
            <a
              href="https://www.instagram.com/quikspitboise/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-red-400 underline underline-offset-4 hover:text-red-300"
            >
              Open Instagram
            </a>
          </div>
        )}
      </div>
    </SocialEmbedCard>
  );
}
